export type PlaybackErrorReason = "unsupported" | "network" | "forbidden" | "reclaimed" | "manifest" | "media";

/** 由各内核归类的播放错误。 */
export class PlaybackError extends Error {
	constructor(readonly reason: PlaybackErrorReason, cause: unknown, readonly recoverable = false) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = "PlaybackError";
	}
}

/**
 * 判断播放错误的原因。
 * @param error - 播放内核或续签接口返回的错误。
 * @returns 错误原因。
 */
export function getPlaybackErrorReason(error: unknown): PlaybackErrorReason {
	if (error instanceof PlaybackError) return error.reason;
	const detail = error as {
		name?: string;
		status?: number;
		statusCode?: number;
		code?: string;
		data?: { code?: string };
	} | undefined;
	const status = detail?.status ?? detail?.statusCode;
	if (status === 410 || detail?.code === "ASSET_RECLAIMED" || detail?.data?.code === "ASSET_RECLAIMED") return "reclaimed";
	if (status === 401 || status === 403) return "forbidden";
	if (status === 404) return "media";
	if (detail?.name === "NotSupportedError") return "unsupported";
	if (status || detail?.name === "TypeError" || detail?.name === "NetworkError" || detail?.name === "TimeoutError" || detail?.name === "FetchError") return "network";
	return "media";
}

/**
 * 播放内核是否会自行恢复？
 * @param error - 播放内核错误。
 * @returns 是否可恢复？
 */
export function isRecoverablePlaybackError(error: unknown): boolean {
	return error instanceof PlaybackError && error.recoverable;
}
