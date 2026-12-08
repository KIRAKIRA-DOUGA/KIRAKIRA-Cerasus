import type { PlaybackEngine, PlaybackEngineOptions } from "./types";

export type * from "./types";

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
	if (!window.WebAssembly || typeof OffscreenCanvas === "undefined" || typeof AudioDecoder === "undefined") return false;
	try {
		if (!new OffscreenCanvas(1, 1).getContext("webgl2")) return false;
		return (await AudioDecoder.isConfigSupported({ codec: "opus", sampleRate: 48000, numberOfChannels: 2 })).supported === true;
	} catch {
		return false;
	}
}

/**
 * 创建播放内核。
 * @param elements - 视频与画布元素。
 * @param options - 播放内核选项。
 * @returns 播放内核。
 */
export async function createPlaybackEngine(elements: PlaybackEngineElements, options: PlaybackEngineOptions): Promise<PlaybackEngine> {
	const forced = new URLSearchParams(location.search).get("player-engine");
	if (forced === "soft" || forced !== "shaka" && !canPlayAv1WithMse() && await canUseSoftEngine()) {
		const { SoftEngine } = await import("./soft/SoftEngine");
		return SoftEngine.create(elements, options);
	}
	const { ShakaEngine } = await import("./ShakaEngine");
	return ShakaEngine.create(elements.video, options);
}
