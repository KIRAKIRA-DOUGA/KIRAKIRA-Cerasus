import type { PlaybackEngine, PlaybackEngineOptions } from "./types";

export type * from "./types";
export { getPlaybackErrorReason, isRecoverablePlaybackError } from "./errors";

export type PlaybackSourceFormat = "dash" | "mp4";

/** 播放内核创建所需的媒体元素。 */
export interface PlaybackEngineElements {
	/** Shaka 使用的视频元素。 */
	video: HTMLVideoElement;
	/** 软解内核使用的画布元素。 */
	canvas: HTMLCanvasElement;
}

/**
 * 检查浏览器是否能通过 MSE 播放 10 位 AV1。
 * @returns 是否支持硬解或内置解码播放？
 */
function canPlayAv1WithMse() {
	const mediaSource = window.MediaSource ?? (window as unknown as { ManagedMediaSource?: typeof MediaSource }).ManagedMediaSource;
	return mediaSource?.isTypeSupported('video/mp4; codecs="av01.0.08M.10"');
}

/**
 * 检查软解播放内核所需的平台能力。
 * @returns 是否支持软解播放内核？
 */
async function canUseSoftEngine() {
	if (!window.WebAssembly || typeof OffscreenCanvas === "undefined" || typeof AudioDecoder === "undefined" || !HTMLCanvasElement.prototype.transferControlToOffscreen) return false;
	try {
		if (!new OffscreenCanvas(1, 1).getContext("webgl2")) return false;
		return (await AudioDecoder.isConfigSupported({ codec: "opus", sampleRate: 48000, numberOfChannels: 2 })).supported === true;
	} catch {
		return false;
	}
}

/**
 * 判断地址是否指向 DASH 清单。
 * @param source - 媒体源地址。
 * @param format - 接口声明的媒体格式。
 * @returns 是否为 DASH 清单？
 */
export function isDashPlaybackSource(source: string, format?: PlaybackSourceFormat) {
	const path = source.split(/[?#]/, 1)[0];
	return !/\.mp4$/i.test(path) && (format === "dash" || format === undefined && /(?:\.mpd|\/manifest)$/i.test(path));
}

/**
 * 选择媒体源可用的播放内核。
 * @param source - 媒体源地址。
 * @param format - 接口声明的媒体格式。
 * @returns 播放内核类型。
 */
export async function getPlaybackEngineKind(source: string, format?: PlaybackSourceFormat): Promise<PlaybackEngine["kind"]> {
	if (!isDashPlaybackSource(source, format)) return "shaka";
	const forced = new URLSearchParams(location.search).get("player-engine");
	if (forced === "shaka" || forced !== "soft" && canPlayAv1WithMse()) return "shaka";
	if (await canUseSoftEngine()) return "soft";
	throw new DOMException("This browser cannot play AV1 video.", "NotSupportedError");
}

/**
 * 创建播放内核。
 * @param elements - 视频与画布元素。
 * @param options - 播放内核选项。
 * @param source - 媒体源地址。
 * @param format - 接口声明的媒体格式。
 * @returns 播放内核。
 */
export async function createPlaybackEngine(elements: PlaybackEngineElements, options: PlaybackEngineOptions, source: string, format?: PlaybackSourceFormat): Promise<PlaybackEngine> {
	if (await getPlaybackEngineKind(source, format) === "soft") {
		const { SoftEngine } = await import("./soft/SoftEngine");
		return SoftEngine.create(elements, options);
	}
	const { ShakaEngine } = await import("./ShakaEngine");
	return ShakaEngine.create(elements.video, options);
}
