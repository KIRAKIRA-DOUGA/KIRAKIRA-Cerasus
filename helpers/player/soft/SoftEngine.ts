import { delay } from "utils/delay";
import VideoWorker from "workers/player/video?worker";
import { PlaybackEngineBase } from "../PlaybackEngineBase";
import { PlaybackError } from "../errors";
import { continuousBufferedEnd, intersectRanges, mergeRanges } from "../ranges";
import type { PlaybackBufferedInfo, PlaybackEngine, PlaybackEngineOptions, PlaybackMedia, PlaybackRange, PlaybackStats, PlaybackTrack } from "../types";
import { AudioPipeline } from "./AudioPipeline";
import { PlaybackHttpError, SegmentLoader } from "./SegmentLoader";
import { SoftMedia } from "./SoftMedia";
import { demuxSegment } from "./demux";
import { type DashManifest, type RepresentationInfo, findSegmentIndex, parseDashManifest } from "./manifest";
import { type VideoWorkerRequest, type VideoWorkerResponse, type VideoWorkerStats, wallClock } from "./protocol";

/** 媒体流拉取状态。 */
interface StreamState {
	representation?: RepresentationInfo;
	nextIndex: number;
	ranges: PlaybackRange[];
	pumping: boolean;
	abort?: AbortController;
}

/**
 * 基于 dav1d、Mediabunny 与 WebCodecs 的软解播放内核。
 */
export class SoftEngine extends PlaybackEngineBase implements PlaybackEngine {
	readonly name = "dav1d (WASM)";
	readonly kind = "soft" as const;
	readonly media: PlaybackMedia;
	readonly surface: HTMLCanvasElement;
	private readonly softMedia = new SoftMedia();
	private readonly worker: Worker;
	private readonly audio = new AudioPipeline();
	private readonly segmentLoader = new SegmentLoader();
	private manifest: DashManifest | undefined;
	private tracks: PlaybackTrack[] = [];
	private activeVideoRepresentation: RepresentationInfo | undefined;
	private audioRepresentation: RepresentationInfo | undefined;
	private generation = 0;
	private loadToken = 0;
	private manifestRequest: AbortController | undefined;
	private videoInit: ArrayBuffer | undefined;
	private audioInit: ArrayBuffer | undefined;
	private videoState: StreamState = { nextIndex: 0, ranges: [], pumping: false };
	private audioState: StreamState = { nextIndex: 0, ranges: [], pumping: false };
	private clockInterval: ReturnType<typeof setInterval>;
	private workerReady = false;
	private workerVersion = "";
	private workerThreads = 1;
	private workerStats: VideoWorkerStats = { decodedFrames: 0, droppedFrames: 0, renderedFps: 0, decodeP50: 0, decodeP95: 0, uploadP50: 0, uploadP95: 0, width: 0, height: 0, queueLength: 0, lastPresentedPts: NaN, drift: 0 };
	private readyPromise!: Promise<void>;
	private readyResolve!: () => void;
	private readyReject!: (error: unknown) => void;
	private captureCallbacks = new Map<number, { resolve: (source: CanvasImageSource) => void; reject: (error: unknown) => void }>();
	private captureId = 0;
	private pendingSeek: { time: number; generation: number; timeout: ReturnType<typeof setTimeout> } | undefined;
	private videoPresented = false;
	private workerVideoWaiting = false;
	private workerRepresentationId: string | undefined;
	private lastKnownClock = 0;
	private clockStartedAt: number | undefined;
	private stalled = false;
	private destroyed = false;
	private autoQuality: boolean;
	private decodeCappedRepresentationId: string | undefined;
	private decodeCapRepresentationId: string | undefined;
	private decodeCapRepresentationSince = 0;
	private lastDroppedWindow: { time: number; dropped: number; decoded: number } | undefined;

	/**
	 * 创建软解播放内核。
	 * @param canvas - 用于显示画面的画布。
	 * @param options - 播放内核选项。
	 */
	private constructor(canvas: HTMLCanvasElement, options: PlaybackEngineOptions) {
		super();
		this.surface = canvas;
		this.media = this.softMedia;
		this.autoQuality = options.autoQuality;
		this.readyPromise = new Promise((resolve, reject) => {
			this.readyResolve = resolve;
			this.readyReject = reject;
		});
		this.worker = new VideoWorker();
		this.worker.onmessage = (event: MessageEvent<VideoWorkerResponse>) => this.handleWorkerMessage(event.data);
		this.worker.onerror = error => {
			const errorObject = error.error ?? new Error(error.message);
			if (this.workerReady) this.emitError(errorObject);
			else this.failReady(errorObject);
		};
		this.audio.onError = error => this.emitError(error);
		this.softMedia.attachController({
			getClock: () => this.getClock(),
			seek: time => this.seek(time),
			play: () => this.play(),
			pause: () => this.pauseClock(),
			setPlaybackRate: (rate, previousRate) => this.setPlaybackRate(rate, previousRate),
			setVolume: volume => this.audio.setVolume(volume),
			setMuted: muted => this.audio.setMuted(muted),
		});
		this.clockInterval = setInterval(() => {
			this.postClock();
			this.updateReadyAndPlaybackState();
		}, 250);
		if (import.meta.dev) (window as unknown as { __softEngine?: SoftEngine }).__softEngine = this;
	}

	/** 解码器版本。 */
	get version() {
		return this.workerVersion.replace(/-\d+-g[0-9a-f]+$/, "");
	}

	/**
	 * 创建并初始化软解播放内核。
	 * @param elements - 视频与画布元素。
	 * @param options - 播放内核选项。
	 * @returns 软解播放内核。
	 */
	static async create(elements: { video: HTMLVideoElement; canvas: HTMLCanvasElement }, options: PlaybackEngineOptions) {
		const engine = new SoftEngine(elements.canvas, options);
		const timeout = setTimeout(() => engine.failReady(new Error("Soft video worker initialization timed out")), 15_000);
		try {
			const offscreen = elements.canvas.transferControlToOffscreen();
			engine.post({ type: "init", canvas: offscreen }, [offscreen]);
			await engine.readyPromise;
			return engine;
		} catch (error) {
			await engine.destroy();
			throw error;
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * 使尚未完成的 Worker 初始化失败。
	 * @param error - 初始化错误。
	 */
	private failReady(error: unknown) {
		this.readyReject(error instanceof Error ? error : new Error(String(error)));
	}

	/**
	 * 向视频 Worker 发送消息。
	 * @param message - 消息。
	 * @param transfer - 需要转移所有权的对象。
	 */
	private post(message: VideoWorkerRequest, transfer: Transferable[] = []) {
		this.worker.postMessage(message, transfer);
	}

	/**
	 * 处理视频 Worker 消息。
	 * @param message - Worker 消息。
	 */
	private handleWorkerMessage(message: VideoWorkerResponse) {
		switch (message.type) {
			case "ready":
				this.workerReady = true;
				this.workerVersion = message.version;
				this.workerThreads = message.threads;
				this.readyResolve();
				break;
			case "segmentDecoded":
				if (message.generation !== this.generation) return;
				this.videoState.ranges = mergeRanges([...this.videoState.ranges, [message.firstTimestamp, message.lastTimestamp]]);
				this.updateBuffered();
				break;
			case "presented":
				if (message.generation !== this.generation || this.videoPresented) return;
				this.videoPresented = true;
				this.updateReadyAndPlaybackState();
				break;
			case "videoWaiting":
				if (message.generation === this.generation) this.workerVideoWaiting = message.waiting;
				break;
			case "stats": {
				const { type: _, ...stats } = message;
				this.workerStats = stats;
				this.updateDecodeCap();
				break;
			}
			case "capture": {
				const callback = this.captureCallbacks.get(message.id);
				if (!callback) return;
				this.captureCallbacks.delete(message.id);
				createImageBitmap(message.blob).then(callback.resolve, callback.reject);
				break;
			}
			case "error": {
				const error = new Error(message.error.message || "Soft video worker error");
				error.name = message.error.name;
				if (this.workerReady) this.emitError(error);
				else this.failReady(error);
				break;
			}
			default:
				break;
		}
	}

	/**
	 * 根据最近解码统计降低自动画质上限。
	 */
	private updateDecodeCap() {
		const now = performance.now();
		const activeRepresentation = this.activeVideoRepresentation;
		if (!activeRepresentation || this.workerStats.height !== activeRepresentation.height) {
			this.decodeCapRepresentationId = undefined;
			this.lastDroppedWindow = undefined;
			return;
		}
		const activeRepresentationId = activeRepresentation.id;
		if (this.decodeCapRepresentationId !== activeRepresentationId) {
			this.decodeCapRepresentationId = activeRepresentationId;
			this.decodeCapRepresentationSince = now;
			this.lastDroppedWindow = undefined;
			return;
		}
		if (now - this.decodeCapRepresentationSince < 1500) return;
		this.lastDroppedWindow ??= { time: now, decoded: this.workerStats.decodedFrames, dropped: this.workerStats.droppedFrames };
		const windowStart = this.lastDroppedWindow;
		const decodedDelta = this.workerStats.decodedFrames - windowStart.decoded;
		const droppedDelta = this.workerStats.droppedFrames - windowStart.dropped;
		if (now - windowStart.time < 3000) return;
		if (decodedDelta > 120 && droppedDelta / decodedDelta > 0.1) {
			const activeIndex = this.manifest?.video.findIndex(representation => representation.id === this.activeVideoRepresentation?.id) ?? -1;
			const lower = activeIndex > 0 ? this.manifest?.video[activeIndex - 1] : undefined;
			if (lower) this.decodeCappedRepresentationId = lower.id;
		}
		this.lastDroppedWindow = { time: now, decoded: this.workerStats.decodedFrames, dropped: this.workerStats.droppedFrames };
	}

	/**
	 * 派发播放内核错误。
	 * @param error - 错误对象。
	 */
	private emitError(error: unknown) {
		if (this.destroyed) return;
		this.clearPendingSeek();
		this.softMedia.cancelSeek();
		this.emit("error", error);
	}

	/**
	 * 当前媒体时钟（秒）。
	 * @param rate - 无音轨播放时钟采用的速率。
	 * @returns 媒体时钟。
	 */
	private getClock(rate = this.softMedia.playbackRate) {
		if (this.pendingSeek) return this.pendingSeek.time;
		if (this.audioRepresentation && this.audio.created) return this.audio.currentTime;
		const elapsed = this.clockStartedAt === undefined ? 0 : (performance.now() - this.clockStartedAt) / 1000;
		return this.lastKnownClock + elapsed * rate;
	}

	private async startClock() {
		if (this.audioRepresentation) await this.audio.play();
		else this.clockStartedAt ??= performance.now();
	}

	private pauseClock() {
		this.lastKnownClock = this.getClock();
		this.clockStartedAt = undefined;
		if (this.audioRepresentation) void this.audio.pause().catch(error => this.emitError(error));
		this.postClock();
	}

	/**
	 * 向视频 Worker 发送时钟锚点。
	 */
	private postClock() {
		if (this.destroyed) return;
		this.post({
			type: "clock",
			mediaTime: this.softMedia.currentTime,
			wallTime: wallClock(),
			rate: this.softMedia.playbackRate,
			playing: !this.pendingSeek && !this.softMedia.paused && !this.stalled,
		});
	}

	/**
	 * 中止媒体流请求。
	 * @param state - 媒体流状态。
	 */
	private abortStream(state: StreamState) {
		state.abort?.abort();
		state.abort = undefined;
		state.pumping = false;
	}

	/**
	 * 加载媒体源。
	 * @param src - 媒体源地址。
	 * @param startTime - 起始播放位置（秒）。
	 * @returns 加载完成的 Promise。
	 * @throws {PlaybackHttpError} 清单请求返回非 2xx 响应。
	 */
	async load(src: string, startTime = 0): Promise<void> {
		const token = ++this.loadToken;
		this.generation++;
		this.pauseClock();
		this.videoInit = undefined;
		this.videoPresented = false;
		this.abortStream(this.videoState);
		this.abortStream(this.audioState);
		this.videoState = { nextIndex: 0, ranges: [], pumping: false };
		this.audioState = { nextIndex: 0, ranges: [], pumping: false };
		this.clearPendingSeek();
		this.softMedia.cancelSeek();
		this.manifestRequest?.abort();
		const request = new AbortController();
		this.manifestRequest = request;
		let response: Response;
		let text: string;
		try {
			response = await fetch(src, { signal: request.signal });
			if (!response.ok) throw new PlaybackHttpError(response.status, src);
			text = await response.text();
		} finally {
			if (this.manifestRequest === request) this.manifestRequest = undefined;
		}
		if (token !== this.loadToken) return;
		let manifest: DashManifest;
		try {
			manifest = parseDashManifest(text, response.url || new URL(src, location.href).href);
		} catch (error) {
			throw new PlaybackError("manifest", error);
		}
		this.segmentLoader.clearInitCache();
		this.manifest = manifest;
		this.audioRepresentation = manifest.audio[0];
		for (const representation of manifest.video) {
			representation.track.active = false;
			if (this.audioRepresentation) {
				representation.track.audioBandwidth = this.audioRepresentation.bandwidth;
				representation.track.audioCodec = this.audioRepresentation.codecs;
				representation.track.audioMimeType = this.audioRepresentation.mimeType;
				representation.track.audioSamplingRate = this.audioRepresentation.audioSamplingRate;
			}
		}
		this.tracks = manifest.video.map(representation => representation.track);
		const previousRepresentationId = this.activeVideoRepresentation?.id;
		const preservedRepresentation = !this.autoQuality && previousRepresentationId ? manifest.video.find(representation => representation.id === previousRepresentationId) : undefined;
		this.activeVideoRepresentation = preservedRepresentation ?? this.chooseInitialRepresentation(manifest.video);
		this.markActiveTrack(this.activeVideoRepresentation);
		this.softMedia.setDuration(manifest.duration);
		this.softMedia.setReadyState(HTMLMediaElement.HAVE_METADATA);
		this.emit("trackschanged", this.getTracks());
		const initialVideo = this.activeVideoRepresentation;
		const initialAudio = this.audioRepresentation;
		const [videoInit, audioInit] = await Promise.all([
			initialVideo ? this.segmentLoader.fetchInit(initialVideo.init.url, initialVideo.init.range) : Promise.resolve(undefined),
			initialAudio ? this.segmentLoader.fetchInit(initialAudio.init.url, initialAudio.init.range) : Promise.resolve(undefined),
		]);
		if (token !== this.loadToken) return;
		this.videoInit = videoInit;
		this.audioInit = audioInit;
		this.performSeek(startTime, this.generation);
	}

	/**
	 * 选择首播画质：自动画质先从不高于 720p 的最高档开始。
	 * @param representations - 视频表示列表。
	 * @returns 首播表示。
	 */
	private chooseInitialRepresentation(representations: RepresentationInfo[]) {
		const fastStart = representations.filter(representation => (representation.height || Infinity) <= 720).at(-1);
		return fastStart ?? representations[0];
	}

	/**
	 * 标记当前画质轨道。
	 * @param representation - 当前视频表示。
	 */
	private markActiveTrack(representation: RepresentationInfo | undefined) {
		for (const track of this.tracks) track.active = representation?.track.id === track.id;
		if (representation) this.emit("trackchange", { ...representation.track, active: true });
	}

	/**
	 * 开始一次媒体位置重置。
	 * @param time - 目标位置（秒）。
	 * @param generation - 使用的媒体代数。
	 */
	private performSeek(time: number, generation = ++this.generation) {
		if (!this.manifest) return;
		this.lastKnownClock = time;
		this.clockStartedAt = undefined;
		this.abortStream(this.videoState);
		this.abortStream(this.audioState);
		this.clearPendingSeek();
		this.videoPresented = false;
		this.workerVideoWaiting = false;
		this.stalled = false;
		const videoRepresentation = this.activeVideoRepresentation;
		const audioRepresentation = this.audioRepresentation;
		this.videoState = {
			representation: videoRepresentation,
			nextIndex: videoRepresentation ? Math.max(0, findSegmentIndex(videoRepresentation.segments, time)) : 0,
			ranges: [],
			pumping: false,
		};
		this.audioState = {
			representation: audioRepresentation,
			nextIndex: audioRepresentation ? Math.max(0, findSegmentIndex(audioRepresentation.segments, time)) : 0,
			ranges: [],
			pumping: false,
		};
		if (audioRepresentation) this.audio.reset(time, this.softMedia.playbackRate);
		const reinitDecoder = this.workerRepresentationId !== undefined && this.workerRepresentationId !== videoRepresentation?.id;
		this.post({ type: "reset", generation, time, representationId: videoRepresentation?.id, reinit: reinitDecoder });
		this.workerRepresentationId = videoRepresentation?.id;
		this.softMedia.setBuffered([]);
		this.softMedia.setReadyState(HTMLMediaElement.HAVE_METADATA);
		if (!this.softMedia.paused) this.softMedia.notifyWaiting();
		this.pendingSeek = {
			time,
			generation,
			timeout: setTimeout(() => {
				if (this.pendingSeek?.generation !== generation) return;
				if (this.videoPresented) this.finishPendingSeek();
				else {
					this.softMedia.pause();
					this.emitError(new DOMException("Seeking timed out.", "TimeoutError"));
				}
			}, 10_000),
		};
		this.postClock();
		this.startPumps(generation);
	}

	/**
	 * 响应媒体对象 seek。
	 * @param time - 目标位置（秒）。
	 */
	private seek(time: number) {
		if (!this.videoInit) {
			this.softMedia.cancelSeek();
			return;
		}
		const current = this.softMedia.currentTime;
		const alreadyBuffered = continuousBufferedEnd(this.getBufferedInfo().total, time) > time;
		if (!this.pendingSeek && Math.abs(time - current) < 0.05 && alreadyBuffered) {
			this.softMedia.finishSeek(time);
			return;
		}
		this.performSeek(time);
	}

	/**
	 * 完成挂起的 seek。
	 */
	private tryFinishPendingSeek() {
		if (!this.pendingSeek || !this.videoPresented || this.pendingSeek.generation !== this.generation) return;
		const audioEnd = this.audioEndTime();
		if (this.audioRepresentation && this.audio.scheduledEndTime + 0.001 < Math.min(this.pendingSeek.time + 0.3, audioEnd)) return;
		this.finishPendingSeek();
	}

	private audioEndTime() {
		const segment = this.audioRepresentation?.segments.at(-1);
		return segment ? Math.min(segment.start + segment.duration, this.manifest?.duration ?? Infinity) : 0;
	}

	/**
	 * 完成挂起的 seek。
	 */
	private finishPendingSeek() {
		if (!this.pendingSeek) return;
		clearTimeout(this.pendingSeek.timeout);
		const time = this.pendingSeek.time;
		this.pendingSeek = undefined;
		this.softMedia.finishSeek(time);
		if (!this.softMedia.paused) {
			const resume = this.audioRepresentation ? this.audio.resumeFromAnchor() : this.startClock();
			void resume.catch(error => this.emitError(error));
			this.softMedia.dispatchEvent(new Event("playing"));
		}
		this.postClock();
	}

	/**
	 * 清除挂起的 seek。
	 */
	private clearPendingSeek() {
		if (!this.pendingSeek) return;
		clearTimeout(this.pendingSeek.timeout);
		this.pendingSeek = undefined;
	}

	/**
	 * 启动音视频拉取循环。
	 * @param generation - 媒体代数。
	 */
	private startPumps(generation: number) {
		void this.audioPump(generation);
		void this.videoPump(generation);
	}

	/**
	 * 当前位置之后连续缓冲时长。
	 * @param ranges - 缓冲区间。
	 * @returns 连续缓冲时长（秒）。
	 */
	private bufferedAhead(ranges: PlaybackRange[]) {
		const time = this.softMedia.currentTime;
		return continuousBufferedEnd(ranges, time) - time;
	}

	/**
	 * 音频拉取循环。
	 * @param generation - 媒体代数。
	 */
	private async audioPump(generation: number) {
		const state = this.audioState;
		if (state.pumping) return;
		state.pumping = true;
		try {
			while (!this.destroyed && generation === this.generation && this.audioState === state) {
				const representation = state.representation;
				if (!representation || !this.audioInit) return;
				if (state.nextIndex >= representation.segments.length) return;
				if (this.bufferedAhead(state.ranges) > 10 && this.audio.scheduledEndTime - this.softMedia.currentTime > 2) {
					await delay(150);
					continue;
				}
				const segment = representation.segments[state.nextIndex];
				const controller = new AbortController();
				state.abort = controller;
				const bytes = await this.segmentLoader.fetchRange(segment.url, segment.range, controller.signal);
				if (generation !== this.generation) return;
				const demuxed = await demuxSegment(this.audioInit, bytes, "audio");
				if (generation !== this.generation) return;
				if (demuxed.decoderConfig) this.audio.configure(demuxed.decoderConfig as AudioDecoderConfig);
				this.audio.enqueuePackets(demuxed.packets);
				state.ranges = mergeRanges([...state.ranges, [segment.start, segment.start + segment.duration]]);
				state.nextIndex++;
				this.updateBuffered();
			}
		} catch (error) {
			if (generation === this.generation && this.audioState === state && (error as Error)?.name !== "AbortError") this.emitError(error);
		} finally {
			if (this.audioState === state) state.pumping = false;
		}
	}

	/**
	 * 查找开始时间不早于指定时间的第一个分片。
	 * @param segments - 分片列表。
	 * @param time - 时间（秒）。
	 * @returns 分片序号。
	 */
	private firstSegmentAtOrAfter(segments: { start: number }[], time: number) {
		const index = segments.findIndex(segment => segment.start >= time - 0.05);
		return index === -1 ? segments.length : index;
	}

	/**
	 * 自动画质候选。
	 * @returns 视频表示。
	 */
	private chooseAutoRepresentation() {
		if (!this.manifest || !this.activeVideoRepresentation) return this.activeVideoRepresentation;
		const estimate = this.segmentLoader.getEstimatedBandwidth();
		if (!estimate) return this.activeVideoRepresentation;
		let candidates = this.manifest.video.filter(representation => representation.bandwidth <= estimate * 0.8);
		if (this.decodeCappedRepresentationId) {
			const capIndex = this.manifest.video.findIndex(representation => representation.id === this.decodeCappedRepresentationId);
			if (capIndex !== -1) candidates = candidates.filter((_, index) => index <= capIndex);
		}
		return candidates.at(-1) ?? this.manifest.video[0];
	}

	/**
	 * 视频拉取循环。
	 * @param generation - 媒体代数。
	 */
	private async videoPump(generation: number) {
		const state = this.videoState;
		if (state.pumping) return;
		state.pumping = true;
		try {
			while (!this.destroyed && generation === this.generation && this.videoState === state) {
				if (!this.videoInit) return;
				if (this.autoQuality) {
					const candidate = this.chooseAutoRepresentation();
					if (candidate && candidate.id !== state.representation?.id) {
						const nextStart = state.representation?.segments[state.nextIndex]?.start ?? this.softMedia.currentTime;
						state.nextIndex = this.firstSegmentAtOrAfter(candidate.segments, nextStart);
						state.representation = candidate;
						this.activeVideoRepresentation = candidate;
						this.markActiveTrack(candidate);
					}
				}
				const representation = state.representation;
				if (!representation || state.nextIndex >= representation.segments.length) return;
				if (this.bufferedAhead(state.ranges) > 12) {
					await delay(150);
					continue;
				}
				const segment = representation.segments[state.nextIndex];
				const controller = new AbortController();
				state.abort = controller;
				const [init, bytes] = await Promise.all([
					this.segmentLoader.fetchInit(representation.init.url, representation.init.range),
					this.segmentLoader.fetchRange(segment.url, segment.range, controller.signal),
				]);
				if (generation !== this.generation) return;
				this.post({ type: "segment", generation, representationId: representation.id, lastSegment: state.nextIndex === representation.segments.length - 1, init: init.slice(0), segment: bytes }, [bytes]);
				state.ranges = mergeRanges([...state.ranges, [segment.start, segment.start + segment.duration]]);
				state.nextIndex++;
				this.updateBuffered();
			}
		} catch (error) {
			if (generation === this.generation && this.videoState === state && (error as Error)?.name !== "AbortError") this.emitError(error);
		} finally {
			if (this.videoState === state) state.pumping = false;
		}
	}

	/**
	 * 更新媒体对象缓冲区间。
	 */
	private updateBuffered() {
		this.softMedia.setBuffered(this.getBufferedInfo().total);
		this.updateReadyAndPlaybackState();
	}

	/**
	 * 更新就绪状态、卡顿状态与结束状态。
	 */
	private updateReadyAndPlaybackState() {
		if (!this.manifest || !this.videoPresented || this.destroyed) return;
		this.tryFinishPendingSeek();
		const time = this.softMedia.currentTime;
		const audioEnd = this.audioEndTime();
		const videoAhead = this.bufferedAhead(this.videoState.ranges);
		const audioAhead = this.audioRepresentation && time < audioEnd - 0.05 ? this.bufferedAhead(this.audioState.ranges) : Infinity;
		const audioThroughEnd = time + audioAhead >= audioEnd - 0.05;
		const ahead = audioThroughEnd ? videoAhead : Math.min(videoAhead, audioAhead);
		if (ahead >= 3 || ahead > 0 && audioThroughEnd && time + videoAhead >= this.manifest.duration - 0.05) this.softMedia.setReadyState(HTMLMediaElement.HAVE_ENOUGH_DATA);
		else if (ahead >= 1) this.softMedia.setReadyState(HTMLMediaElement.HAVE_FUTURE_DATA);
		else this.softMedia.setReadyState(HTMLMediaElement.HAVE_CURRENT_DATA);

		const playing = !this.softMedia.paused && !this.softMedia.ended;
		const streamsDrained = this.videoState.nextIndex >= (this.videoState.representation?.segments.length ?? 0) && this.audioState.nextIndex >= (this.audioState.representation?.segments.length ?? 0);
		const audioStarved = audioAhead !== Infinity && this.audio.isStarved(time) && this.audio.scheduledEndTime + 0.05 < audioEnd;
		const starved = playing && !this.pendingSeek && !streamsDrained && (videoAhead < 0.05 || audioAhead < 0.05 || this.workerVideoWaiting || audioStarved);
		if (starved && !this.stalled) {
			this.stalled = true;
			this.softMedia.notifyWaiting();
			this.pauseClock();
		} else if (this.stalled && (ahead >= 1 || streamsDrained) && !audioStarved) {
			this.stalled = false;
			if (!this.softMedia.paused) void this.startClock().catch(error => this.emitError(error));
			this.softMedia.dispatchEvent(new Event("playing"));
			this.postClock();
		}

		const atEnd = this.softMedia.currentTime >= this.manifest.duration - 0.05;
		if (playing && atEnd && streamsDrained && !this.pendingSeek) {
			this.pauseClock();
			this.softMedia.notifyEnded();
			this.postClock();
		}
	}

	/**
	 * 开始播放。
	 * @returns 播放 Promise。
	 */
	private async play() {
		if (!this.pendingSeek) await this.startClock();
		this.postClock();
	}

	/**
	 * 设置播放速率。音频调度需要重建，因此按当前位置重灌缓冲。
	 * @param rate - 播放速率。
	 * @param previousRate - 原来的播放速率。
	 */
	private setPlaybackRate(rate: number, previousRate: number) {
		if (!this.manifest) return;
		if (!this.audioRepresentation) {
			this.lastKnownClock = this.getClock(previousRate);
			if (this.clockStartedAt !== undefined) this.clockStartedAt = performance.now();
			this.postClock();
			return;
		}
		const time = this.softMedia.currentTime;
		this.abortStream(this.audioState);
		this.audioState = {
			representation: this.audioRepresentation,
			nextIndex: Math.max(0, findSegmentIndex(this.audioRepresentation.segments, time)),
			ranges: [],
			pumping: false,
		};
		this.audio.reset(time, rate);
		this.updateBuffered();
		void this.audioPump(this.generation);
		if (!this.softMedia.paused && !this.pendingSeek && !this.stalled) void this.startClock().catch(error => this.emitError(error));
		this.postClock();
	}

	getTracks(): PlaybackTrack[] {
		return this.tracks.map(track => ({ ...track, active: track.id === this.activeVideoRepresentation?.track.id }));
	}

	selectTrack(track: PlaybackTrack, clearBuffer = false): void {
		const representation = this.manifest?.video.find(candidate => candidate.track.id === track.id);
		if (!representation) return;
		this.activeVideoRepresentation = representation;
		this.markActiveTrack(representation);
		if (clearBuffer) this.performSeek(this.softMedia.currentTime);
		else this.videoState.representation = representation;
	}

	setAutoQuality(enabled: boolean): void {
		this.autoQuality = enabled;
	}

	getBufferedInfo(): PlaybackBufferedInfo {
		const video = mergeRanges(this.videoState.ranges);
		const audio = mergeRanges(this.audioState.ranges);
		if (!this.audioRepresentation) return { video, audio, total: video };
		const audioEnd = this.audioEndTime();
		const videoTail: PlaybackRange[] = video.filter(([, end]) => end > audioEnd).map(([start, end]) => [Math.max(start, audioEnd), end]);
		return { video, audio, total: mergeRanges([...intersectRanges(video, audio), ...videoTail]) };
	}

	getStats(): PlaybackStats {
		return {
			manifestType: this.getManifestType(),
			streamBandwidth: (this.activeVideoRepresentation?.bandwidth ?? 0) + (this.audioRepresentation?.bandwidth ?? 0),
			estimatedBandwidth: this.segmentLoader.getEstimatedBandwidth(),
			width: this.workerStats.width || this.activeVideoRepresentation?.width || 0,
			height: this.workerStats.height || this.activeVideoRepresentation?.height || 0,
			decodedFrames: this.workerStats.decodedFrames,
			droppedFrames: this.workerStats.droppedFrames,
			decoderThreads: this.workerThreads,
			renderedFps: this.workerStats.renderedFps,
			avDrift: this.workerStats.drift,
			decodeP50: this.workerStats.decodeP50,
			decodeP95: this.workerStats.decodeP95,
			uploadP50: this.workerStats.uploadP50,
			uploadP95: this.workerStats.uploadP95,
		};
	}

	getManifestType(): string {
		return "DASH";
	}

	isForbiddenError(error: unknown): boolean {
		return error instanceof PlaybackHttpError && error.status === 403;
	}

	/**
	 * 截取当前画面。
	 * @returns 当前画面。
	 */
	captureFrame(): Promise<CanvasImageSource> {
		const id = ++this.captureId;
		const promise = new Promise<CanvasImageSource>((resolve, reject) => this.captureCallbacks.set(id, { resolve, reject }));
		this.post({ type: "capture", id });
		return promise;
	}

	async destroy(): Promise<void> {
		if (this.destroyed) return;
		this.destroyed = true;
		this.loadToken++;
		this.generation++;
		this.manifestRequest?.abort();
		clearInterval(this.clockInterval);
		this.clearPendingSeek();
		this.abortStream(this.videoState);
		this.abortStream(this.audioState);
		for (const callback of this.captureCallbacks.values()) callback.reject(new Error("Soft engine destroyed"));
		this.captureCallbacks.clear();
		const destroyedPromise = new Promise<void>(resolve => {
			const listener = (event: MessageEvent<VideoWorkerResponse>) => {
				if (event.data.type === "destroyed") {
					this.worker.removeEventListener("message", listener);
					resolve();
				}
			};
			this.worker.addEventListener("message", listener);
			setTimeout(resolve, 500);
		});
		if (this.workerReady) {
			this.post({ type: "destroy" });
			await destroyedPromise;
		}
		this.worker.terminate();
		await this.audio.close();
		this.softMedia.dispose();
		this.clearListeners();
	}
}
