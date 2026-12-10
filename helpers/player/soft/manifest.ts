import type { PlaybackTrack } from "../types";

/** 清单中表示单个媒体分片的描述。 */
export interface MediaSegmentInfo {
	/** 完整分片地址。 */
	url: string;
	/** 分片开始时间（秒）。 */
	start: number;
	/** 分片时长（秒）。 */
	duration: number;
	/** HTTP Range 字节范围，结束位置包含在内。 */
	range: { start: number; end: number };
}

/** 清单中的单个媒体表示。 */
export interface RepresentationInfo {
	id: string;
	track: PlaybackTrack;
	mimeType: string;
	codecs: string;
	width: number;
	height: number;
	frameRate: number;
	bandwidth: number;
	audioSamplingRate?: number;
	mediaType: "video" | "audio";
	init: { url: string; range: { start: number; end: number } };
	segments: MediaSegmentInfo[];
}

/** 解析后的 DASH 清单。 */
export interface DashManifest {
	duration: number;
	video: RepresentationInfo[];
	audio: RepresentationInfo[];
}

/**
 * 解析 XML 数值属性。
 * @param element - XML 元素。
 * @param name - 属性名。
 * @param fallback - 缺省值。
 * @returns 属性值。
 */
function numberAttribute(element: Element, name: string, fallback = 0) {
	const text = element.getAttribute(name);
	if (!text) return fallback;
	if (text.includes("/")) {
		const [numerator, denominator] = text.split("/").map(Number);
		return denominator ? numerator / denominator : fallback;
	}
	const value = Number(text);
	return Number.isFinite(value) ? value : fallback;
}

/**
 * 解析 ISO 8601 时长，当前清单仅使用时、分、秒字段。
 * @param value - XML 时长字符串。
 * @returns 秒数。
 */
function parseDuration(value: string | null): number {
	if (!value) return 0;
	const match = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value);
	if (!match) return 0;
	return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

/**
 * 拼接清单内的相对地址。
 * @param base - 基础地址。
 * @param value - 相对地址。
 * @returns 完整地址。
 */
function resolveUrl(base: string, value: string): string {
	return new URL(value, base).href;
}

/**
 * 解析字节范围。
 * @param range - `start-end` 形式的字节范围。
 * @param description - 范围所属的清单对象描述。
 * @returns 起止字节。
 * @throws {Error} 范围缺失或格式无效时抛出异常。
 */
function parseRange(range: string | null, description: string): { start: number; end: number } {
	const match = range ? /^(\d+)-(\d+)$/.exec(range.trim()) : null;
	if (!match) throw new Error(`DASH ${description} does not declare a bounded byte range`);
	return { start: Number(match[1]), end: Number(match[2]) };
}

/**
 * 展开 SegmentTimeline 中的重复项。
 * @param timeline - SegmentTimeline 元素。
 * @returns 每项的开始时间与时长，时间单位仍为 timescale。
 */
function expandTimeline(timeline: Element | null): { time: number; duration: number }[] {
	if (!timeline) return [];
	const result: { time: number; duration: number }[] = [];
	let nextTime = 0;
	for (const s of Array.from(timeline.getElementsByTagName("S"))) {
		const duration = numberAttribute(s, "d");
		const time = s.hasAttribute("t") ? numberAttribute(s, "t") : nextTime;
		const repeat = numberAttribute(s, "r");
		if (duration <= 0) continue;
		if (repeat >= 0)
			for (let index = 0; index <= repeat; index++)
				result.push({ time: time + duration * index, duration });
		else
			result.push({ time, duration });
		nextTime = time + duration * Math.max(1, repeat + 1);
	}
	return result;
}

/**
 * 解析一个 Representation。
 * @param representation - Representation 元素。
 * @param adaptation - AdaptationSet 元素。
 * @param baseUrl - 清单基础地址。
 * @param trackId - 播放内核轨道 ID。
 * @throws {Error} Representation 不使用 SegmentList。
 * @returns 媒体表示。
 */
function parseRepresentation(representation: Element, adaptation: Element, baseUrl: string, trackId: number): RepresentationInfo {
	const mimeType = representation.getAttribute("mimeType") ?? adaptation.getAttribute("mimeType") ?? "";
	const codecs = representation.getAttribute("codecs") ?? adaptation.getAttribute("codecs") ?? "";
	const mediaType = (adaptation.getAttribute("contentType") ?? (mimeType.startsWith("audio/") ? "audio" : "video")) as "video" | "audio";
	const bandwidth = numberAttribute(representation, "bandwidth");
	const width = numberAttribute(representation, "width", numberAttribute(adaptation, "width"));
	const height = numberAttribute(representation, "height", numberAttribute(adaptation, "height"));
	const frameRate = numberAttribute(representation, "frameRate", numberAttribute(adaptation, "frameRate"));
	const audioSamplingRate = numberAttribute(representation, "audioSamplingRate", numberAttribute(adaptation, "audioSamplingRate")) || undefined;
	const id = representation.getAttribute("id") ?? `${trackId}`;
	const representationBaseElement = Array.from(representation.children).find(child => child.tagName === "BaseURL");
	const representationBase = representationBaseElement ? resolveUrl(baseUrl, representationBaseElement.textContent?.trim() ?? "") : baseUrl;
	const segmentList = Array.from(representation.children).find(child => child.tagName === "SegmentList") ?? Array.from(adaptation.children).find(child => child.tagName === "SegmentList");
	if (!segmentList) throw new Error(`Representation ${id} does not use SegmentList`);
	const timescale = numberAttribute(segmentList, "timescale", 1);
	const initialization = segmentList.getElementsByTagName("Initialization")[0];
	if (!initialization) throw new Error(`DASH representation ${id} does not declare an initialization segment`);
	const initUrl = resolveUrl(representationBase, initialization.getAttribute("sourceURL") ?? "");
	const timelineEntries = expandTimeline(segmentList.getElementsByTagName("SegmentTimeline")[0]);
	const segmentUrls = Array.from(segmentList.getElementsByTagName("SegmentURL"));
	const segments = segmentUrls.map((element, index) => {
		const timing = timelineEntries[index];
		return {
			url: resolveUrl(representationBase, element.getAttribute("media") ?? ""),
			start: timing ? timing.time / timescale : 0,
			duration: timing ? timing.duration / timescale : 0,
			range: parseRange(element.getAttribute("mediaRange"), `segment ${index + 1} of representation ${id}`),
		};
	});
	const videoBandwidth = mediaType === "video" ? bandwidth : 0;
	const audioBandwidth = mediaType === "audio" ? bandwidth : 0;
	return {
		id,
		mediaType,
		mimeType,
		codecs,
		width,
		height,
		frameRate,
		bandwidth,
		audioSamplingRate,
		init: { url: initUrl, range: parseRange(initialization.getAttribute("range"), `initialization of representation ${id}`) },
		segments,
		track: {
			id: trackId,
			active: false,
			width: width || undefined,
			height: height || undefined,
			frameRate: frameRate || undefined,
			bandwidth,
			videoBandwidth: videoBandwidth || undefined,
			audioBandwidth: audioBandwidth || undefined,
			videoCodec: mediaType === "video" ? codecs : undefined,
			audioCodec: mediaType === "audio" ? codecs : undefined,
			videoMimeType: mediaType === "video" ? mimeType : undefined,
			audioMimeType: mediaType === "audio" ? mimeType : undefined,
			audioSamplingRate,
		},
	};
}

/**
 * 解析 DASH MPD 清单。
 * @param text - MPD XML 文本。
 * @param manifestUrl - 清单地址。
 * @throws {Error} 清单格式不受支持或没有视频表示。
 * @returns 解析结果。
 */
export function parseDashManifest(text: string, manifestUrl: string): DashManifest {
	const documentXml = new DOMParser().parseFromString(text, "application/xml");
	if (documentXml.getElementsByTagName("parsererror").length > 0) throw new Error("Invalid DASH MPD XML");
	const mpd = documentXml.documentElement;
	if (mpd.tagName !== "MPD") throw new Error("Not a DASH MPD");
	if (mpd.getAttribute("type") !== "static") throw new Error("Only static DASH MPD is supported");
	if (mpd.getElementsByTagName("Period").length !== 1) throw new Error("Only single-period DASH MPD is supported");
	if (mpd.getElementsByTagName("SegmentTemplate").length > 0) throw new Error("SegmentTemplate DASH MPD is not supported");
	const manifestBase = new URL(".", manifestUrl).href;
	const baseElement = mpd.getElementsByTagName("BaseURL")[0];
	const baseUrl = baseElement ? resolveUrl(manifestBase, baseElement.textContent?.trim() ?? "") : manifestBase;
	const duration = parseDuration(mpd.getAttribute("mediaPresentationDuration"));
	const representations: RepresentationInfo[] = [];
	let trackId = 0;
	const period = mpd.getElementsByTagName("Period")[0];
	if (!period) throw new Error("DASH MPD contains no Period");
	for (const adaptation of Array.from(period.children).filter(element => element.tagName === "AdaptationSet"))
		for (const representation of Array.from(adaptation.children).filter(element => element.tagName === "Representation")) {
			const parsed = parseRepresentation(representation, adaptation, baseUrl, trackId);
			if (parsed.mediaType === "video" || parsed.mediaType === "audio") {
				representations.push(parsed);
				trackId++;
			}
		}
	const video = representations.filter(representation => representation.mediaType === "video").sort((a, b) => a.bandwidth - b.bandwidth);
	const audio = representations.filter(representation => representation.mediaType === "audio").sort((a, b) => a.bandwidth - b.bandwidth);
	if (video.length === 0) throw new Error("DASH MPD contains no video representation");
	return { duration, video, audio };
}

/**
 * 根据播放位置查找覆盖该位置的分片序号。
 * @param segments - 媒体分片列表。
 * @param time - 播放位置（秒）。
 * @returns 分片序号。
 */
export function findSegmentIndex(segments: MediaSegmentInfo[], time: number): number {
	if (segments.length === 0) return -1;
	for (let index = 0; index < segments.length; index++) {
		const segment = segments[index];
		if (time < segment.start + segment.duration - 0.001 || index === segments.length - 1) return index;
	}
	return segments.length - 1;
}
