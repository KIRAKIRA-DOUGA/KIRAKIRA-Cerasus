/** 画质轨道（与具体播放内核无关）。 */
export interface PlaybackTrack {
	id: number;
	active: boolean;
	width?: number;
	height?: number;
	frameRate?: number;
	bandwidth: number;
	videoBandwidth?: number;
	audioBandwidth?: number;
	videoCodec?: string;
	audioCodec?: string;
	videoMimeType?: string;
	audioMimeType?: string;
	audioSamplingRate?: number;
}

/** 时间区间（秒）。 */
export type PlaybackRange = [start: number, end: number];

/** 按轨道分类的缓冲区间。 */
export interface PlaybackBufferedInfo {
	video: PlaybackRange[];
	audio: PlaybackRange[];
	total: PlaybackRange[];
}

/** 播放统计信息。 */
export interface PlaybackStats {
	manifestType: string;
	streamBandwidth: number;
	estimatedBandwidth: number;
	width: number;
	height: number;
	decodedFrames: number;
	droppedFrames: number;
	/** 软解内核的解码线程数。 */
	decoderThreads?: number;
	/** 软解内核最近一秒渲染帧率。 */
	renderedFps?: number;
	/** 软解内核音视频时钟差（秒）。 */
	avDrift?: number;
	/** 软解内核单帧解码耗时中位数（毫秒）。 */
	decodeP50?: number;
	/** 软解内核单帧解码耗时 95 分位（毫秒）。 */
	decodeP95?: number;
	/** 软解内核单帧上传耗时中位数（毫秒）。 */
	uploadP50?: number;
	/** 软解内核单帧上传耗时 95 分位（毫秒）。 */
	uploadP95?: number;
}

/** 播放器 UI 与弹幕库使用的媒体对象，是 HTMLMediaElement 的子集；Shaka 内核直接使用 `<video>`，软解内核使用 SoftMedia 模拟实现。 */
export type PlaybackMedia = Pick<HTMLMediaElement, "currentTime" | "duration" | "paused" | "ended" | "buffered" | "readyState" | "playbackRate" | "volume" | "muted" | "preservesPitch" | "play" | "pause" | "addEventListener" | "removeEventListener">;

/** 播放内核事件及其参数。 */
export type PlaybackEngineEvents = {
	trackschanged: PlaybackTrack[];
	trackchange: PlaybackTrack;
	error: unknown;
};

/** 播放内核选项。 */
export interface PlaybackEngineOptions {
	/** 是否启用自动画质？ */
	autoQuality: boolean;
}

/** 播放内核，屏蔽具体播放器实现的差异。 */
export interface PlaybackEngine {
	/** 播放内核类型。 */
	readonly kind: "shaka" | "soft";
	/** 播放内核名称。 */
	readonly name: string;
	/** 播放内核版本。 */
	readonly version: string;
	/** 媒体对象，用于读写播放状态与监听媒体事件。 */
	readonly media: PlaybackMedia;
	/** 显示画面的元素，用于截图。 */
	readonly surface: HTMLVideoElement | HTMLCanvasElement;
	/**
	 * 加载媒体源。
	 * @param src - 媒体源地址。
	 * @param startTime - 起始播放位置（秒）。
	 * @returns 加载完成的 Promise。
	 */
	load(src: string, startTime?: number): Promise<void>;
	/**
	 * 获取画质轨道列表。
	 * @returns 画质轨道列表。
	 */
	getTracks(): PlaybackTrack[];
	/**
	 * 选择画质轨道。
	 * @param track - 目标画质轨道。
	 * @param clearBuffer - 是否清空缓冲？
	 */
	selectTrack(track: PlaybackTrack, clearBuffer?: boolean): void;
	/**
	 * 设置是否启用自动画质。
	 * @param enabled - 是否启用自动画质？
	 */
	setAutoQuality(enabled: boolean): void;
	/**
	 * 获取缓冲信息。
	 * @returns 缓冲信息。
	 */
	getBufferedInfo(): PlaybackBufferedInfo;
	/**
	 * 获取播放统计信息。
	 * @returns 播放统计信息。
	 */
	getStats(): PlaybackStats;
	/**
	 * 获取清单类型。
	 * @returns 清单类型。
	 */
	getManifestType(): string;
	/**
	 * 截取当前画面。
	 * @returns 可用于绘制截图的当前画面。
	 */
	captureFrame(): Promise<CanvasImageSource>;
	/**
	 * 错误是否为资源返回 HTTP 403？
	 * @param error - 播放内核错误信息。
	 * @returns 资源是否拒绝了请求？
	 */
	isForbiddenError(error: unknown): boolean;
	/**
	 * 监听播放内核事件。
	 * @param type - 事件类型。
	 * @param handler - 事件处理函数。
	 * @returns 取消监听函数。
	 */
	on<K extends keyof PlaybackEngineEvents>(type: K, handler: (event: PlaybackEngineEvents[K]) => void): () => void;
	/**
	 * 销毁播放内核。
	 * @returns 销毁完成的 Promise。
	 */
	destroy(): Promise<void>;
}
