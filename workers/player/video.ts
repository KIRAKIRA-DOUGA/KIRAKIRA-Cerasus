/// <reference lib="webworker" />
import { WebGL2Renderer } from "helpers/player/soft/WebGL2Renderer";
import { Dav1dDecoder, type Dav1dPictureInfo, isDav1dEagain } from "helpers/player/soft/dav1d";
import { demuxSegment } from "helpers/player/soft/demux";
import { type VideoWorkerRequest, type VideoWorkerResponse, wallClock } from "helpers/player/soft/protocol";

interface ClockAnchor {
	mediaTime: number;
	wallTime: number;
	rate: number;
	playing: boolean;
}

interface FrameStats {
	decodeMs: number[];
	uploadMs: number[];
}

const workerScope = self as unknown as Worker;
let decoder: Dav1dDecoder | undefined;
let renderer: WebGL2Renderer | undefined;
let canvas: OffscreenCanvas | undefined;
let frameQueue: Dav1dPictureInfo[] = [];
let anchor: ClockAnchor = { mediaTime: 0, wallTime: wallClock(), rate: 1, playing: false };
let activeGeneration = 0;
let activeRepresentationId: string | undefined;
let destroyed = false;
let decodeChain: Promise<void> = Promise.resolve();
let decodedFrames = 0;
let droppedFrames = 0;
let lastPresentedPts = NaN;
let firstPresentationPending = true;
let videoWaiting = false;
let queueEmptySince = 0;
let queueSpaceResolve: (() => void) | undefined;
let seekTargetUs: number | undefined;
let seekFallback: Dav1dPictureInfo | undefined;
const stats: FrameStats = { decodeMs: [], uploadMs: [] };
let statsStarted = wallClock();
let presentedSinceStats = 0;

/**
 * 向主线程发送消息。
 * @param message - 消息。
 * @param transfer - 需要转移所有权的对象。
 */
function post(message: VideoWorkerResponse, transfer: Transferable[] = []) {
	workerScope.postMessage(message, transfer);
}

/**
 * 计算当前媒体时钟。
 * @returns 媒体时钟（秒）。
 */
function mediaClock() {
	if (!anchor.playing) return anchor.mediaTime;
	return anchor.mediaTime + (wallClock() - anchor.wallTime) * anchor.rate / 1000;
}

/**
 * 汇报错误。
 * @param error - 错误对象。
 */
function reportError(error: unknown) {
	post({ type: "error", error: error instanceof Error ? { message: error.message, name: error.name, stack: error.stack } : { message: String(error), name: "Error" } });
}

/**
 * 记录有界数组中的性能采样。
 * @param values - 采样数组。
 * @param value - 采样值。
 */
function pushSample(values: number[], value: number) {
	values.push(value);
	if (values.length > 512) values.shift();
}

/**
 * 等待解码帧队列低于上限。
 * @param generation - 当前媒体代数。
 * @returns 是否仍可继续解码？
 */
async function waitForQueueSpace(generation: number) {
	while (!destroyed && frameQueue.length >= 8) {
		if (generation !== activeGeneration) return false;
		await new Promise<void>(resolve => queueSpaceResolve = resolve);
	}
	return generation === activeGeneration && !destroyed;
}

/**
 * 唤醒等待解码队列空间的解码循环。
 */
function notifyQueueSpace() {
	queueSpaceResolve?.();
	queueSpaceResolve = undefined;
}

/**
 * 从解码器取出图片，片尾定位时保留目标之前的最后一帧。
 * @param lastSegment - 是否为当前画质的最后一段？
 * @returns 加入显示队列的帧数。
 */
function drainDecoder(lastSegment: boolean) {
	if (!decoder) return 0;
	let produced = 0;
	for (;;) {
		const picture = decoder.getPicture();
		if (!picture) break;
		decodedFrames++;
		if (seekTargetUs !== undefined && picture.ptsUs < seekTargetUs - 8333) {
			if (lastSegment && (!seekFallback || picture.ptsUs >= seekFallback.ptsUs)) {
				if (seekFallback) decoder.releasePicture(seekFallback);
				seekFallback = picture;
			} else decoder.releasePicture(picture);
			continue;
		}
		if (seekFallback) {
			decoder.releasePicture(seekFallback);
			seekFallback = undefined;
		}
		frameQueue.push(picture);
		produced++;
	}
	return produced;
}

/**
 * 解封装并解码一个视频分片。
 * @param message - 分片消息。
 */
async function decodeSegment(message: Extract<VideoWorkerRequest, { type: "segment" }>) {
	if (!decoder || !renderer || message.generation !== activeGeneration) return;
	try {
		const demuxed = await demuxSegment(message.init, message.segment, "video");
		if (message.generation !== activeGeneration || destroyed) return;
		post({ type: "segmentDecoded", generation: message.generation, firstTimestamp: demuxed.firstTimestamp, lastTimestamp: demuxed.lastTimestamp });
		if (activeRepresentationId !== message.representationId) {
			decoder.reopen();
			activeRepresentationId = message.representationId;
		}
		for (const packet of demuxed.packets) {
			if (message.generation !== activeGeneration || destroyed) return;
			if (!await waitForQueueSpace(message.generation)) return;
			const started = performance.now();
			const sendResult = decoder.send(packet.data, packet.timestamp * 1_000_000);
			if (!isDav1dEagain(sendResult) && sendResult < 0) throw new Error(`kk_dav1d_send failed: ${sendResult}`);
			const produced = drainDecoder(message.lastSegment);
			if (produced > 0)
				pushSample(stats.decodeMs, (performance.now() - started) / produced);
		}
		drainDecoder(message.lastSegment);
		if (message.lastSegment && seekFallback) {
			if (seekTargetUs !== undefined && frameQueue.length === 0) frameQueue.push(seekFallback);
			else decoder.releasePicture(seekFallback);
			seekFallback = undefined;
		}
	} catch (error) {
		if (message.generation === activeGeneration) reportError(error);
	}
}

/**
 * 清空解码与显示队列。
 */
function clearFrameQueue() {
	if (!decoder) return;
	for (const picture of frameQueue) decoder.releasePicture(picture);
	if (seekFallback) decoder.releasePicture(seekFallback);
	seekFallback = undefined;
	frameQueue = [];
	firstPresentationPending = true;
	lastPresentedPts = NaN;
	videoWaiting = false;
	queueEmptySince = 0;
	notifyQueueSpace();
}

/**
 * 显示一帧。
 * @param picture - 解码图片。
 */
function present(picture: Dav1dPictureInfo) {
	if (!decoder || !renderer) return;
	const uploadMs = renderer.render(picture, decoder.heap());
	pushSample(stats.uploadMs, uploadMs);
	decoder.releasePicture(picture);
	presentedSinceStats++;
	lastPresentedPts = picture.ptsUs / 1_000_000;
	seekTargetUs = undefined;
	firstPresentationPending = false;
	post({ type: "presented", pts: lastPresentedPts, generation: activeGeneration });
}

/**
 * 显示循环。
 */
function presentationTick() {
	if (destroyed) return;
	try {
		const clock = mediaClock();
		const clockUs = clock * 1_000_000;
		let presentIndex = -1;
		if (seekTargetUs !== undefined && frameQueue.length > 0) presentIndex = 0;
		else for (let index = 0; index < frameQueue.length; index++)
			if (frameQueue[index].ptsUs <= clockUs + 1000) presentIndex = index;
			else break;

		if (presentIndex >= 0 && (anchor.playing || firstPresentationPending || seekTargetUs !== undefined)) {
			for (let index = 0; index < presentIndex; index++) {
				const dropped = frameQueue[index];
				if (dropped.ptsUs > lastPresentedPts * 1_000_000 || Number.isNaN(lastPresentedPts)) droppedFrames++;
				decoder?.releasePicture(dropped);
			}
			const picture = frameQueue[presentIndex];
			frameQueue.splice(0, presentIndex + 1);
			notifyQueueSpace();
			present(picture);
		}

		const nextPts = frameQueue[0]?.ptsUs;
		if (frameQueue.length === 0) {
			if (!queueEmptySince) queueEmptySince = wallClock();
		} else queueEmptySince = 0;
		const emptyTooLong = queueEmptySince > 0 && wallClock() - queueEmptySince > 200;
		const nextTooLate = nextPts !== undefined && nextPts - clockUs > 200_000;
		const waiting = anchor.playing && (emptyTooLong || nextTooLate);
		if (waiting !== videoWaiting) {
			videoWaiting = waiting;
			post({ type: "videoWaiting", waiting, generation: activeGeneration });
		}
	} catch (error) {
		reportError(error);
	}
	schedulePresentationTick();
}

/**
 * 调度下一帧显示检查。
 */
function schedulePresentationTick() {
	const scope = globalThis as typeof globalThis & { requestAnimationFrame?: (callback: () => void) => number };
	if (typeof scope.requestAnimationFrame === "function") scope.requestAnimationFrame(presentationTick);
	else setTimeout(presentationTick, 1000 / 60);
}

/**
 * 定期汇报统计信息。
 */
function reportStats() {
	if (destroyed) return;
	const elapsed = Math.max(1, wallClock() - statsStarted);
	const percentile = (values: number[], p: number) => {
		if (values.length === 0) return 0;
		const sorted = [...values].sort((a, b) => a - b);
		return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p / 100))];
	};
	post({
		type: "stats",
		decodedFrames,
		droppedFrames,
		renderedFps: presentedSinceStats * 1000 / elapsed,
		decodeP50: percentile(stats.decodeMs, 50),
		decodeP95: percentile(stats.decodeMs, 95),
		uploadP50: percentile(stats.uploadMs, 50),
		uploadP95: percentile(stats.uploadMs, 95),
		width: canvas?.width ?? 0,
		height: canvas?.height ?? 0,
		queueLength: frameQueue.length,
		lastPresentedPts,
		drift: Number.isNaN(lastPresentedPts) ? 0 : mediaClock() - lastPresentedPts,
	});
	statsStarted = wallClock();
	presentedSinceStats = 0;
	setTimeout(reportStats, 1000);
}

workerScope.onmessage = event => {
	const message = event.data as VideoWorkerRequest;
	void (async () => {
		try {
			if (message.type === "init") {
				canvas = message.canvas;
				renderer = new WebGL2Renderer(canvas);
				decoder = await Dav1dDecoder.create();
				post({ type: "ready", version: decoder.version, threads: decoder.threads });
				schedulePresentationTick();
				reportStats();
			} else if (message.type === "segment") {
				if (!decoder) throw new Error("Worker decoder is not ready");
				decodeChain = decodeChain.then(() => decodeSegment(message));
			} else if (message.type === "clock")
				anchor = { mediaTime: message.mediaTime, wallTime: message.wallTime, rate: message.rate, playing: message.playing };
			else if (message.type === "reset") {
				activeGeneration = message.generation;
				seekTargetUs = message.time * 1_000_000;
				clearFrameQueue();
				if (message.reinit && decoder) decoder.reopen();
				else decoder?.flush();
				activeRepresentationId = message.representationId;
				anchor.mediaTime = message.time;
				anchor.wallTime = wallClock();
				notifyQueueSpace();
			} else if (message.type === "capture") {
				if (!canvas) throw new Error("Canvas is not ready");
				const blob = await canvas.convertToBlob({ type: "image/png" });
				post({ type: "capture", id: message.id, blob });
			} else if (message.type === "destroy") {
				destroyed = true;
				notifyQueueSpace();
				decoder?.close();
				post({ type: "destroyed" });
			}
		} catch (error) {
			reportError(error);
		}
	})();
};
