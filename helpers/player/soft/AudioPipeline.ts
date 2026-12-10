import type { DemuxedPacket } from "./demux";

/** 暂停/恢复时的音量淡变时长（秒），避免硬切引起爆音或 CoreAudio 尾音重复。 */
const FADE_DURATION_SECONDS = 0.015;
/** 暂停前等待淡出到达音频输出缓冲区的延迟（毫秒）。 */
const SUSPEND_DELAY_MS = 25;

/** 支持 Web Audio Session API 的 Navigator 扩展。 */
interface NavigatorWithAudioSession extends Navigator {
	audioSession?: {
		type: "auto" | "playback" | "transient" | "transient-solo" | "ambient" | "play-and-record";
	};
}

/** 音频时钟锚点。 */
interface AudioAnchor {
	mediaTime: number;
	contextTime: number;
	rate: number;
}

/** Opus WebCodecs 解码与 AudioContext 播放管线。 */
export class AudioPipeline {
	private context: AudioContext | undefined;
	private gain: GainNode | undefined;
	private decoder: AudioDecoder | undefined;
	private config: AudioDecoderConfig | undefined;
	private scheduled = new Set<AudioBufferSourceNode>();
	private anchor: AudioAnchor = { mediaTime: 0, contextTime: 0, rate: 1 };
	private volumeValue = 1;
	private mutedValue = false;
	private generation = 0;
	private lastScheduledMediaTime = 0;
	private unlockListener: (() => void) | undefined;
	private outputSerial = Promise.resolve();
	private running = false;
	private pausedMediaTime: number | undefined;
	private stateToken = 0;
	private suspendTimeout: ReturnType<typeof setTimeout> | undefined;
	private suspendResolve: (() => void) | undefined;

	/**
	 * 当前媒体时钟（秒）。
	 */
	get currentTime() {
		if (!this.context) return this.anchor.mediaTime;
		if (!this.running) return this.pausedMediaTime ?? this.anchor.mediaTime;
		const latency = this.context.outputLatency || this.context.baseLatency || 0;
		return this.anchor.mediaTime + Math.max(0, this.context.currentTime - latency - this.anchor.contextTime) * this.anchor.rate;
	}

	/**
	 * 最后一个已调度音频包的媒体结束时间（秒）。
	 */
	get scheduledEndTime() {
		return this.lastScheduledMediaTime;
	}

	/**
	 * AudioContext 是否已创建？
	 */
	get created() {
		return !!this.context;
	}

	/**
	 * 将 iOS Safari 的音频会话切换为媒体播放模式，避免被物理静音开关屏蔽。
	 */
	private enablePlaybackAudioSession() {
		const session = (navigator as NavigatorWithAudioSession).audioSession;
		if (!session || session.type === "playback") return;
		try {
			session.type = "playback";
		} catch {
			/* 部分浏览器或受限上下文不支持修改 audioSession，忽略即可。 */
		}
	}

	/**
	 * 计算当前目标增益。
	 * @returns 目标增益值。
	 */
	private targetGain() {
		return this.mutedValue ? 0 : this.volumeValue;
	}

	/**
	 * 取消尚未执行的延迟挂起定时器。
	 */
	private clearSuspendTimeout() {
		clearTimeout(this.suspendTimeout);
		this.suspendTimeout = undefined;
		this.suspendResolve?.();
		this.suspendResolve = undefined;
	}

	/**
	 * 将输出增益从当前值平滑淡入到目标音量。
	 * @param context - 当前 AudioContext。
	 */
	private fadeIn(context: AudioContext) {
		if (!this.gain) return;
		const now = context.currentTime;
		const target = this.targetGain();
		const current = Math.min(target, Math.max(0, this.gain.gain.value));
		this.gain.gain.cancelScheduledValues(now);
		this.gain.gain.setValueAtTime(current, now);
		this.gain.gain.linearRampToValueAtTime(target, now + FADE_DURATION_SECONDS);
	}

	/**
	 * 创建 AudioContext，并注册用户手势解锁监听。
	 * @returns AudioContext。
	 */
	private ensureContext() {
		this.enablePlaybackAudioSession();
		if (this.context) return this.context;
		const context = new AudioContext({ latencyHint: "interactive" });
		this.context = context;
		this.gain = context.createGain();
		this.gain.connect(context.destination);
		this.applyVolume();
		const unlock = () => {
			this.enablePlaybackAudioSession();
			if (this.running && context.state !== "running") void context.resume().catch(() => undefined);
		};
		this.unlockListener = unlock;
		document.addEventListener("pointerdown", unlock, { capture: true, passive: true });
		document.addEventListener("touchend", unlock, { capture: true, passive: true });
		document.addEventListener("keydown", unlock, { capture: true });
		return context;
	}

	/**
	 * 应用音量与静音状态。
	 */
	private applyVolume() {
		if (!this.gain || !this.context) return;
		const now = this.context.currentTime;
		this.gain.gain.cancelScheduledValues(now);
		this.gain.gain.setValueAtTime(this.running ? this.targetGain() : 0, now);
	}

	/**
	 * 设置音量。
	 * @param volume - 音量。
	 */
	setVolume(volume: number) {
		this.volumeValue = volume;
		this.applyVolume();
	}

	/**
	 * 设置静音状态。
	 * @param muted - 是否静音？
	 */
	setMuted(muted: boolean) {
		this.mutedValue = muted;
		this.applyVolume();
	}

	/**
	 * 重置解码器与已调度音频并重新锚定时钟。
	 * @param mediaTime - 媒体时间（秒）。
	 * @param rate - 播放速率。
	 */
	reset(mediaTime: number, rate: number) {
		this.generation++;
		this.stateToken++;
		this.clearSuspendTimeout();
		this.stopScheduled();
		if (this.decoder) {
			try { this.decoder.reset(); } catch { /* 已关闭的解码器忽略。 */ }
			if (this.config) this.decoder.configure(this.config);
		}
		const context = this.ensureContext();
		this.running = false;
		this.pausedMediaTime = mediaTime;
		if (this.gain) {
			const now = context.currentTime;
			this.gain.gain.cancelScheduledValues(now);
			this.gain.gain.setValueAtTime(0, now);
		}
		this.anchor = { mediaTime, contextTime: context.currentTime, rate };
		this.lastScheduledMediaTime = mediaTime;
		void context.suspend();
	}

	/**
	 * 停止全部已调度音频节点。
	 */
	private stopScheduled() {
		for (const source of this.scheduled) {
			try { source.stop(); } catch { /* 已停止的节点忽略。 */ }
			source.disconnect();
		}
		this.scheduled.clear();
	}

	/**
	 * 配置解码器。
	 * @param config - WebCodecs 音频解码配置。
	 */
	configure(config: AudioDecoderConfig) {
		this.ensureContext();
		this.config = config;
		if (!this.decoder)
			this.decoder = new AudioDecoder({
				output: data => this.outputSerial = this.outputSerial.then(() => this.scheduleData(data)).finally(() => data.close()),
				error: error => this.onError?.(error),
			});

		this.decoder.configure(config);
	}

	/** 解码错误回调。 */
	onError: ((error: unknown) => void) | undefined;

	/**
	 * 将解码输出复制到 AudioBuffer 并调度。
	 * @param data - WebCodecs 音频输出。
	 */
	private scheduleData(data: AudioData) {
		const context = this.ensureContext();
		const generation = this.generation;
		const timestamp = data.timestamp / 1_000_000;
		const duration = (data.duration ?? data.numberOfFrames / data.sampleRate * 1_000_000) / 1_000_000;
		if (timestamp + duration <= this.anchor.mediaTime) return;
		const buffer = context.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate);
		for (let channel = 0; channel < data.numberOfChannels; channel++)
			data.copyTo(buffer.getChannelData(channel), { planeIndex: channel, format: "f32-planar" });
		if (generation !== this.generation || !this.gain) return;
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.playbackRate.value = this.anchor.rate;
		source.connect(this.gain);
		const mediaOffset = Math.max(0, this.anchor.mediaTime - timestamp);
		const startMediaTime = Math.max(timestamp, this.anchor.mediaTime);
		const when = Math.max(context.currentTime + 0.01, this.anchor.contextTime + (startMediaTime - this.anchor.mediaTime) / this.anchor.rate);
		source.start(when, mediaOffset);
		this.scheduled.add(source);
		source.onended = () => {
			this.scheduled.delete(source);
			source.disconnect();
		};
		this.lastScheduledMediaTime = Math.max(this.lastScheduledMediaTime, timestamp + duration);
	}

	/**
	 * 解码一组 Opus 包。
	 * @param packets - 编码包。
	 * @throws {Error} 音频解码器尚未配置。
	 */
	enqueuePackets(packets: DemuxedPacket[]) {
		if (!this.decoder) throw new Error("Audio decoder is not configured");
		for (const packet of packets)
			this.decoder.decode(new EncodedAudioChunk({
				type: "key",
				timestamp: Math.round(packet.timestamp * 1_000_000),
				duration: Math.round(packet.duration * 1_000_000),
				data: packet.data,
			}));
	}

	/**
	 * 设置播放速率并重新锚定时钟；调用者负责重灌后续音频。
	 * @param rate - 播放速率。
	 */
	setRate(rate: number) {
		this.reset(this.currentTime, rate);
	}

	/**
	 * 开始播放。
	 * @returns 播放是否成功的 Promise。
	 */
	async play() {
		const context = this.ensureContext();
		const token = ++this.stateToken;
		this.clearSuspendTimeout();
		this.pausedMediaTime = undefined;
		this.running = true;
		this.enablePlaybackAudioSession();
		if (this.gain && context.state !== "running") {
			const now = context.currentTime;
			this.gain.gain.cancelScheduledValues(now);
			this.gain.gain.setValueAtTime(0, now);
		}
		await context.resume();
		if (token !== this.stateToken || this.context !== context) return;
		this.fadeIn(context);
	}

	/**
	 * 从当前锚点恢复音频时钟。
	 */
	async resumeFromAnchor() {
		const context = this.ensureContext();
		const token = ++this.stateToken;
		this.clearSuspendTimeout();
		this.pausedMediaTime = undefined;
		this.anchor = { ...this.anchor, contextTime: context.currentTime };
		this.running = true;
		this.enablePlaybackAudioSession();
		if (this.gain && context.state !== "running") {
			const now = context.currentTime;
			this.gain.gain.cancelScheduledValues(now);
			this.gain.gain.setValueAtTime(0, now);
		}
		await context.resume();
		if (token !== this.stateToken || this.context !== context) return;
		this.fadeIn(context);
	}

	/**
	 * 暂停播放，先淡出音量再冻结 AudioContext 时钟，避免截断或重放尾音。
	 */
	async pause() {
		if (!this.context) return;
		const context = this.context;
		const token = ++this.stateToken;
		this.clearSuspendTimeout();
		this.pausedMediaTime = this.currentTime;
		this.running = false;
		if (this.gain && context.state === "running") {
			const now = context.currentTime;
			this.gain.gain.cancelScheduledValues(now);
			this.gain.gain.setValueAtTime(Math.max(0, this.gain.gain.value), now);
			this.gain.gain.linearRampToValueAtTime(0, now + FADE_DURATION_SECONDS);
			await new Promise<void>(resolve => {
				this.suspendResolve = resolve;
				this.suspendTimeout = setTimeout(() => {
					this.suspendTimeout = undefined;
					this.suspendResolve = undefined;
					resolve();
				}, SUSPEND_DELAY_MS);
			});
			if (token !== this.stateToken || this.context !== context) return;
		}
		if (context.state === "running") await context.suspend();
	}

	/**
	 * 播放中是否音频不足？
	 * @param mediaTime - 当前媒体时间。
	 * @returns 是否音频不足？
	 */
	isStarved(mediaTime: number) {
		return this.lastScheduledMediaTime < mediaTime + 0.15;
	}

	/**
	 * 关闭音频管线。
	 */
	async close() {
		this.generation++;
		this.stateToken++;
		this.clearSuspendTimeout();
		this.stopScheduled();
		if (this.unlockListener) {
			document.removeEventListener("pointerdown", this.unlockListener, { capture: true });
			document.removeEventListener("touchend", this.unlockListener, { capture: true });
			document.removeEventListener("keydown", this.unlockListener, { capture: true });
		}
		if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
		if (this.context && this.context.state !== "closed") await this.context.close().catch(() => undefined);
		this.decoder = undefined;
		this.context = undefined;
		this.gain = undefined;
	}
}
