/**
 * 主线程与 Worker 之间一致的 Unix 纪元毫秒时钟，用于交换播放时钟锚点，不受系统时间调整影响。
 * @returns 当前 Unix 纪元毫秒时间。
 */
export function wallClock() {
	return performance.timeOrigin + performance.now();
}

/** 视频 Worker 回传的统计信息。 */
export interface VideoWorkerStats {
	decodedFrames: number;
	droppedFrames: number;
	renderedFps: number;
	decodeP50: number;
	decodeP95: number;
	uploadP50: number;
	uploadP95: number;
	width: number;
	height: number;
	queueLength: number;
	lastPresentedPts: number;
	drift: number;
}

/** 主线程发送到视频 Worker 的消息。 */
export type VideoWorkerRequest =
	| { type: "init"; canvas: OffscreenCanvas }
	| { type: "segment"; generation: number; representationId: string; lastSegment: boolean; init: ArrayBuffer; segment: ArrayBuffer }
	| { type: "clock"; mediaTime: number; wallTime: number; rate: number; playing: boolean }
	| { type: "reset"; generation: number; time: number; representationId?: string; reinit?: boolean }
	| { type: "capture"; id: number }
	| { type: "destroy" };

/** 视频 Worker 发送到主线程的消息。 */
export type VideoWorkerResponse =
	| { type: "ready"; version: string; threads: number }
	| { type: "segmentDecoded"; generation: number; firstTimestamp: number; lastTimestamp: number }
	| { type: "presented"; generation: number; pts: number }
	| { type: "videoWaiting"; generation: number; waiting: boolean }
	| { type: "stats" } & VideoWorkerStats
	| { type: "capture"; id: number; blob: Blob }
	| { type: "error"; error: { message: string; name: string; stack?: string } }
	| { type: "destroyed" };
