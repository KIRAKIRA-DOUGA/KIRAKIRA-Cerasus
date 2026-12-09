import mitt from "mitt";
import type { PlaybackEngineEvents } from "./types";

/** 播放内核的事件派发基类。 */
export abstract class PlaybackEngineBase {
	private readonly emitter = mitt<PlaybackEngineEvents>();

	/**
	 * 监听播放内核事件。
	 * @param type - 事件类型。
	 * @param handler - 事件处理函数。
	 * @returns 取消监听函数。
	 */
	on<K extends keyof PlaybackEngineEvents>(type: K, handler: (event: PlaybackEngineEvents[K]) => void) {
		this.emitter.on(type, handler);
		return () => this.emitter.off(type, handler);
	}

	/**
	 * 派发播放内核事件。
	 * @param type - 事件类型。
	 * @param event - 事件参数。
	 */
	protected emit<K extends keyof PlaybackEngineEvents>(type: K, event: PlaybackEngineEvents[K]) {
		this.emitter.emit(type, event);
	}

	/**
	 * 移除全部事件监听器。
	 */
	protected clearListeners() {
		this.emitter.all.clear();
	}
}
