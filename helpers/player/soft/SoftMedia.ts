import { clamp } from "utils/math";
import { rangesEqual, toTimeRanges } from "../ranges";
import type { PlaybackMedia, PlaybackRange } from "../types";

/** SoftMedia 与 SoftEngine 的控制接口。 */
export interface SoftMediaController {
	getClock(): number;
	seek(time: number): void;
	play(): Promise<void>;
	pause(): void;
	setPlaybackRate(rate: number, previousRate: number): void;
	setVolume(volume: number): void;
	setMuted(muted: boolean): void;
}

/** 模拟 HTMLMediaElement 的软解媒体对象。 */
export class SoftMedia extends EventTarget implements PlaybackMedia {
	private controller: SoftMediaController | undefined;
	private durationValue = NaN;
	private pausedValue = true;
	private endedValue = false;
	private bufferedValue: PlaybackRange[] = [];
	private readyStateValue = 0;
	private playbackRateValue = 1;
	private volumeValue = 1;
	private mutedValue = false;
	private preservesPitchValue = false;
	private timeupdateInterval: ReturnType<typeof setInterval> | undefined;
	private seeking = false;

	/** 媒体总时长（秒）。 */
	get duration() {
		return this.durationValue;
	}

	/** 是否暂停？ */
	get paused() {
		return this.pausedValue;
	}

	/** 是否播放结束？ */
	get ended() {
		return this.endedValue;
	}

	/** 当前缓冲区间。 */
	get buffered() {
		return toTimeRanges(this.bufferedValue);
	}

	/** 当前就绪状态。 */
	get readyState() {
		return this.readyStateValue;
	}

	/** 播放速率。 */
	get playbackRate() {
		return this.playbackRateValue;
	}

	set playbackRate(value: number) {
		if (value === this.playbackRateValue) return;
		const previousRate = this.playbackRateValue;
		this.playbackRateValue = value;
		this.controller?.setPlaybackRate(value, previousRate);
		this.dispatchEvent(new Event("ratechange"));
	}

	/** 音量。 */
	get volume() {
		return this.volumeValue;
	}

	set volume(value: number) {
		if (value === this.volumeValue) return;
		this.volumeValue = value;
		this.controller?.setVolume(value);
		this.dispatchEvent(new Event("volumechange"));
	}

	/** 是否静音？ */
	get muted() {
		return this.mutedValue;
	}

	set muted(value: boolean) {
		if (value === this.mutedValue) return;
		this.mutedValue = value;
		this.controller?.setMuted(value);
		this.dispatchEvent(new Event("volumechange"));
	}

	/** 是否保持音调？ */
	get preservesPitch() {
		return this.preservesPitchValue;
	}

	set preservesPitch(value: boolean) {
		this.preservesPitchValue = value;
	}

	/** 当前播放位置（秒）。 */
	get currentTime() {
		const time = this.controller?.getClock() ?? 0;
		if (!Number.isFinite(this.durationValue)) return time;
		return clamp(time, 0, this.durationValue);
	}

	set currentTime(value: number) {
		if (!Number.isFinite(value) || !Number.isFinite(this.durationValue) || !this.controller) return;
		this.seeking = true;
		this.endedValue = false;
		const target = clamp(value, 0, this.durationValue);
		this.dispatchEvent(new Event("seeking"));
		this.controller.seek(target);
	}

	/**
	 * 连接播放内核控制器。
	 * @param controller - 播放内核控制器。
	 */
	attachController(controller: SoftMediaController) {
		this.controller = controller;
	}

	/**
	 * 设置总时长并派发标准事件。
	 * @param duration - 总时长（秒）。
	 */
	setDuration(duration: number) {
		if (duration === this.durationValue) return;
		this.durationValue = duration;
		this.dispatchEvent(new Event("durationchange"));
		this.dispatchEvent(new Event("loadedmetadata"));
	}

	/**
	 * 设置就绪状态并按状态变化派发事件。
	 * @param readyState - 就绪状态。
	 */
	setReadyState(readyState: number) {
		if (readyState === this.readyStateValue) return;
		const previous = this.readyStateValue;
		this.readyStateValue = readyState;
		if (readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && previous < HTMLMediaElement.HAVE_FUTURE_DATA) this.dispatchEvent(new Event("canplay"));
		if (readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA && previous < HTMLMediaElement.HAVE_ENOUGH_DATA) this.dispatchEvent(new Event("canplaythrough"));
	}

	/**
	 * 更新缓冲区间，变化时派发 progress。
	 * @param ranges - 缓冲区间。
	 */
	setBuffered(ranges: PlaybackRange[]) {
		if (rangesEqual(ranges, this.bufferedValue)) return;
		this.bufferedValue = ranges;
		this.dispatchEvent(new Event("progress"));
	}

	/**
	 * 完成一次 seek。
	 * @param _time - seek 后的播放位置（秒）。
	 */
	finishSeek(_time: number) {
		this.seeking = false;
		this.dispatchEvent(new Event("seeked"));
		this.dispatchEvent(new Event("timeupdate"));
	}

	/** 取消当前定位。 */
	cancelSeek() {
		if (this.seeking) this.finishSeek(this.currentTime);
	}

	/**
	 * 派发 waiting。
	 */
	notifyWaiting() {
		this.dispatchEvent(new Event("waiting"));
	}

	/**
	 * 标记播放结束。
	 */
	notifyEnded() {
		if (this.endedValue) return;
		this.endedValue = true;
		this.pausedValue = true;
		this.stopTimeupdates();
		this.dispatchEvent(new Event("pause"));
		this.dispatchEvent(new Event("ended"));
	}

	/**
	 * 启动周期性 timeupdate。
	 */
	private startTimeupdates() {
		this.stopTimeupdates();
		this.timeupdateInterval = setInterval(() => this.dispatchEvent(new Event("timeupdate")), 250);
	}

	/**
	 * 停止周期性 timeupdate。
	 */
	private stopTimeupdates() {
		clearInterval(this.timeupdateInterval);
		this.timeupdateInterval = undefined;
	}

	/**
	 * 开始播放。
	 * @returns 播放开始的 Promise。
	 */
	async play(): Promise<void> {
		if (!this.controller) throw new DOMException("The media element is not ready.", "NotAllowedError");
		if (!this.pausedValue) return;
		if (this.endedValue || this.currentTime >= this.durationValue) this.currentTime = 0;
		this.pausedValue = false;
		this.endedValue = false;
		this.dispatchEvent(new Event("play"));
		try {
			await this.controller.play();
		} catch (error) {
			this.pausedValue = true;
			this.dispatchEvent(new Event("pause"));
			throw error instanceof DOMException ? error : new DOMException(error instanceof Error ? error.message : "Audio playback was not allowed.", "NotAllowedError");
		}
		if (this.pausedValue || !this.controller) return;
		this.startTimeupdates();
		this.dispatchEvent(new Event("playing"));
		this.dispatchEvent(new Event("timeupdate"));
	}

	/**
	 * 暂停播放。
	 */
	pause() {
		if (this.pausedValue) return;
		this.pausedValue = true;
		this.stopTimeupdates();
		this.controller?.pause();
		this.dispatchEvent(new Event("pause"));
	}

	/**
	 * 销毁媒体对象。
	 */
	dispose() {
		this.stopTimeupdates();
		this.seeking = false;
		this.controller = undefined;
	}
}
