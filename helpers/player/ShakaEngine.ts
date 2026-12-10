import type shaka from "shaka-player";
import { PlaybackEngineBase } from "./PlaybackEngineBase";
import { PlaybackError, getPlaybackErrorReason } from "./errors";
import type { PlaybackBufferedInfo, PlaybackEngine, PlaybackEngineOptions, PlaybackMedia, PlaybackStats, PlaybackTrack } from "./types";

type ShakaModule = typeof import("shaka-player").default;

/**
 * 基于 Shaka Player 的播放内核。
 */
export class ShakaEngine extends PlaybackEngineBase implements PlaybackEngine {
	readonly kind = "shaka" as const;
	readonly name = "Shaka Player";
	readonly version: string;
	readonly media: PlaybackMedia;
	readonly surface: HTMLVideoElement;
	private readonly tracksById = new Map<number, shaka.extern.Track>();

	private constructor(
		private readonly shaka: ShakaModule,
		private readonly player: shaka.Player,
		private readonly eventManager: shaka.util.EventManager,
		video: HTMLVideoElement,
	) {
		super();
		this.version = shaka.Player.version;
		this.media = video;
		this.surface = video;
	}

	/**
	 * 创建 Shaka 播放内核。
	 * @param video - 视频元素。
	 * @param options - 播放内核选项。
	 * @returns Shaka 播放内核。
	 */
	static async create(video: HTMLVideoElement, options: PlaybackEngineOptions) {
		const shaka = (await import("shaka-player")).default; // 由于 Shaka Player 无法在服务端下渲染，因此必须动态导入。
		shaka.polyfill.installAll();
		const player = new shaka.Player();
		try {
			await player.attach(video);
		} catch (error) {
			await player.destroy();
			throw error;
		}
		const eventManager = new shaka.util.EventManager();
		const engine = new ShakaEngine(shaka, player, eventManager, video);

		/**
		 * 设置 Shaka Player。
		 */
		player.configure({
			abr: {
				enabled: options.autoQuality,
				defaultBandwidthEstimate: 10_000_000, // 提高初始带宽估计（10 Mbps），避免未支持 Network Information API 的浏览器首播落入低清档。
			},
			manifest: {
				dash: {
					ignoreMinBufferTime: true, // @see https://shaka-player-demo.appspot.com/docs/api/
				},
			},
		});

		/**
		 * 监听轨道变化事件。
		 */
		eventManager.listen(player, "trackschanged", () => {
			engine.tracksById.clear();
			engine.emit("trackschanged", engine.getTracks());
		});

		/**
		 * 监听自动质量变化事件。
		 */
		eventManager.listen(player, "adaptation", event => {
			engine.emit("trackchange", engine.mapTrack((event as unknown as { newTrack: shaka.extern.Track }).newTrack));
		});

		/**
		 * 监听手动质量变化事件。
		 */
		eventManager.listen(player, "variantchanged", event => {
			engine.emit("trackchange", engine.mapTrack((event as unknown as { newTrack: shaka.extern.Track }).newTrack));
		});

		/**
		 * 监听错误事件。
		 */
		eventManager.listen(player, "error", event => {
			engine.emit("error", engine.mapError((event as unknown as { detail: unknown }).detail));
		});

		return engine;
	}

	private mapTrack(track: shaka.extern.Track): PlaybackTrack {
		this.tracksById.set(track.id, track);
		return {
			id: track.id,
			active: track.active,
			width: track.width ?? undefined,
			height: track.height ?? undefined,
			frameRate: track.frameRate ?? undefined,
			bandwidth: track.bandwidth,
			videoBandwidth: track.videoBandwidth ?? undefined,
			audioBandwidth: track.audioBandwidth ?? undefined,
			videoCodec: track.videoCodec ?? undefined,
			audioCodec: track.audioCodec ?? undefined,
			videoMimeType: track.videoMimeType ?? undefined,
			audioMimeType: track.audioMimeType ?? undefined,
			audioSamplingRate: track.audioSamplingRate ?? undefined,
		};
	}

	private mapError(error: unknown) {
		const { Category, Code, Severity } = this.shaka.util.Error;
		const detail = error as { category?: number; code?: number; data?: unknown[]; severity?: number } | null;
		const recoverable = detail?.severity === Severity.RECOVERABLE;
		if (detail?.code === Code.BAD_HTTP_STATUS)
			return new PlaybackError(getPlaybackErrorReason({ status: detail.data?.[1] }), error, recoverable);
		if (detail?.code === Code.CONTENT_UNSUPPORTED_BY_BROWSER || detail?.code === Code.VIDEO_ERROR && detail.data?.[0] === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
			return new PlaybackError("unsupported", error, recoverable);
		if (detail?.category === Category.NETWORK || detail?.code === Code.VIDEO_ERROR && detail.data?.[0] === MediaError.MEDIA_ERR_NETWORK)
			return new PlaybackError("network", error, recoverable);
		if (detail?.category === Category.MANIFEST) return new PlaybackError("manifest", error, recoverable);
		return new PlaybackError(getPlaybackErrorReason(error), error, recoverable);
	}

	async load(src: string, startTime?: number) {
		await this.player.load(src, startTime).catch(error => { throw this.mapError(error); });
	}

	getTracks() {
		return this.player.getVariantTracks().map(track => this.mapTrack(track));
	}

	selectTrack(track: PlaybackTrack, clearBuffer?: boolean) {
		const shakaTrack = this.tracksById.get(track.id);
		if (shakaTrack) this.player.selectVariantTrack(shakaTrack, clearBuffer);
	}

	setAutoQuality(enabled: boolean) {
		this.player.configure({ abr: { enabled } });
	}

	getBufferedInfo(): PlaybackBufferedInfo {
		const bufferedInfo = this.player.getBufferedInfo();
		const mapRanges = (ranges: shaka.extern.BufferedRange[]) => ranges.map(({ start, end }): [number, number] => [start, end]);
		return {
			video: mapRanges(bufferedInfo.video),
			audio: mapRanges(bufferedInfo.audio),
			total: mapRanges(bufferedInfo.total),
		};
	}

	getStats(): PlaybackStats {
		const stats = this.player.getStats();
		return {
			manifestType: this.getManifestType(),
			streamBandwidth: stats.streamBandwidth ?? 0,
			estimatedBandwidth: stats.estimatedBandwidth ?? 0,
			width: stats.width ?? 0,
			height: stats.height ?? 0,
			decodedFrames: stats.decodedFrames ?? 0,
			droppedFrames: stats.droppedFrames ?? 0,
		};
	}

	getManifestType() {
		return this.player.getManifestType() ?? "";
	}

	/**
	 * 截取当前画面。
	 * @returns 视频元素。
	 */
	captureFrame(): Promise<CanvasImageSource> {
		return Promise.resolve(this.surface);
	}

	/**
	 * 判断 Shaka 报告的错误是否为资源返回 HTTP 403。
	 * @param error - Shaka 错误信息。
	 * @returns 资源是否拒绝了请求？
	 */
	isForbiddenError(error: unknown) {
		const detail = error instanceof PlaybackError ? error.cause : error;
		const shakaError = detail as { code?: number; data?: unknown[] } | null;
		return shakaError?.code === this.shaka.util.Error.Code.BAD_HTTP_STATUS && shakaError.data?.[1] === 403;
	}

	async destroy() {
		this.eventManager.release();
		this.clearListeners();
		await this.player.destroy();
	}
}
