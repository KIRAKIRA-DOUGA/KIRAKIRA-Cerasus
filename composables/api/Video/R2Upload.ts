import type {
	CompleteR2VideoAssetRequestDto,
	CompleteVideoAssetResponseDto,
	VideoAssetUploadPartDto,
	VideoAssetUploadPartResponseDto,
	VideoAssetUploadResponseDto,
} from "./VideoControllerDto";

const DEFAULT_PART_CONCURRENCY = 3;
const MAX_PART_RETRIES = 3;
const PART_SIGNING_BATCH_SIZE = 32;
const UPLOAD_SESSIONS_KEY = "kirakira:r2-video-upload-sessions";
const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const PART_ETAG_PATTERN = /^[a-f0-9]{32}$/i;

/**
 * R2 视频上传阶段状态。
 */
export type UploadState =
	| "idle"
	| "requesting"
	| "uploading"
	| "confirming"
	| "queued"
	| "failed";

/**
 * R2 视频上传错误类型码。
 */
export type VideoUploadErrorCode =
	| "auth_expired"
	| "request_failed"
	| "upload_session_expired"
	| "upload_limit_exceeded"
	| "upload_storage_timeout"
	| "url_expired"
	| "http_error"
	| "missing_etag"
	| "network_error"
	| "aborted"
	| "verification_failed"
	| "not_queued"
	| "complete_failed"
	| "upload_confirmation_retryable";

/**
 * R2 视频上传异常。
 */
export class VideoUploadError extends Error {
	readonly code: VideoUploadErrorCode;
	readonly status?: number;

	/**
	 * 构造 R2 视频上传异常实例。
	 * @param code - 细分错误类型码。
	 * @param message - 错误描述信息。
	 * @param status - 可选 HTTP 状态码。
	 */
	constructor(code: VideoUploadErrorCode, message: string, status?: number) {
		super(message);
		this.name = "VideoUploadError";
		this.code = code;
		this.status = status;
	}
}

/**
 * R2 视频分片上传目标凭证。
 */
export type R2VideoUploadTarget = {
	/** 后端分配的素材标识。 */
	assetId: string;
	/** 本次上传代次标识。 */
	uploadId: string;
	/** R2 原片对象键。 */
	key: string;
	/** R2 分片大小（字节）。 */
	partSize: number;
	/** R2 分片总数。 */
	partCount: number;
	/** 续传时后端是否确认原片已完成上传？ */
	uploaded?: boolean;
	/** R2 当前会话已收到的分片。 */
	uploadedParts?: VideoAssetUploadPartDto[];
};

/**
 * R2 分片上传成功后的结果。
 */
export type R2UploadResult = {
	/** 按分片编号升序排列的已上传分片 ETag 清单。 */
	parts: VideoAssetUploadPartDto[];
	/** 上传文件的总字节大小。 */
	size: number;
};

/**
 * R2 分片上传的可选控制参数。
 */
export type R2MultipartUploadOptions = {
	/** 已上传完成的分片 ETag 映射（用于断点续传跳过已完成分片）。 */
	completedParts?: ReadonlyMap<number, string>;
	/** 同时上传的分片并发数，默认 3。 */
	concurrency?: number;
	/** 单个分片遇到临时错误时的最大重试次数，默认 3。 */
	maxPartRetries?: number;
};

/**
 * R2 视频上传任务句柄。
 */
export type R2UploadTask = {
	/** 上传完成结果的 Promise。 */
	process: Promise<R2UploadResult>;
	/** 中止当前所有在途分片上传请求。 */
	abort: () => void;
};

type StoredUploadSession = Pick<R2VideoUploadTarget, "assetId" | "uploadId"> & { expiresAt: number };

/**
 * 计算跨页面刷新使用的文件指纹。
 * @param file - 本地待上传的视频文件。
 * @returns 文件名、大小和修改时间组成的指纹。
 */
function uploadFingerprint(file: File): string {
	return JSON.stringify([file.name, file.size, file.lastModified]);
}

/**
 * 读取当前仍有效的本地上传记录。
 * @returns 从文件指纹到续传会话的映射。
 */
function readR2UploadSessions(): Record<string, StoredUploadSession> {
	try {
		const data = JSON.parse(localStorage.getItem(UPLOAD_SESSIONS_KEY) ?? "{}") as Record<string, StoredUploadSession>;
		const now = Date.now();
		return Object.fromEntries(Object.entries(data).filter(([, session]) =>
			typeof session?.assetId === "string" && typeof session.uploadId === "string" && session.expiresAt > now,
		));
	} catch {
		return {};
	}
}

/**
 * 保存本地续传记录，存储无法访问时允许继续上传。
 * @param sessions - 从文件指纹到续传会话的映射。
 */
function writeR2UploadSessions(sessions: Record<string, StoredUploadSession>): void {
	try {
		localStorage.setItem(UPLOAD_SESSIONS_KEY, JSON.stringify(sessions));
	} catch {
		// 存储被禁用时，当前页面仍可使用内存中的会话。
	}
}

/**
 * 获取当前文件可以复用的本地续传记录。
 * @param file - 本地待上传的视频文件。
 * @returns 未过期的会话记录。
 */
export function getR2UploadSession(file: File): StoredUploadSession | undefined {
	return readR2UploadSessions()[uploadFingerprint(file)];
}

/**
 * 记住可跨页面刷新的会话，续传沿用会话原有的过期时间。
 * @param file - 本地待上传的视频文件。
 * @param session - 后端签发的会话标识。
 */
export function saveR2UploadSession(file: File, { assetId, uploadId }: Pick<R2VideoUploadTarget, "assetId" | "uploadId">): void {
	const sessions = readR2UploadSessions();
	const fingerprint = uploadFingerprint(file);
	const existing = sessions[fingerprint];
	if (existing?.assetId === assetId && existing.uploadId === uploadId) return;
	sessions[fingerprint] = { assetId, uploadId, expiresAt: Date.now() + UPLOAD_SESSION_TTL_MS };
	writeR2UploadSessions(sessions);
}

/**
 * 清除已经确认或失效的会话记录。
 * @param file - 本地待上传的视频文件。
 * @param assetId - 要清除的素材标识。
 */
export function clearR2UploadSession(file: File, assetId: string): void {
	const sessions = readR2UploadSessions();
	const fingerprint = uploadFingerprint(file);
	if (sessions[fingerprint]?.assetId !== assetId) return;
	delete sessions[fingerprint];
	writeR2UploadSessions(sessions);
}

/**
 * 从请求异常对象中提取 HTTP 状态码。
 * @param error - 捕获到的异常对象。
 * @returns HTTP 状态码，无法识别时返回 undefined。
 */
function getFetchErrorStatus(error: unknown): number | undefined {
	if (!error || typeof error !== "object") return undefined;
	const candidate = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } };
	if (typeof candidate.statusCode === "number") return candidate.statusCode;
	if (typeof candidate.status === "number") return candidate.status;
	if (typeof candidate.response?.status === "number") return candidate.response.status;
	return undefined;
}

/**
 * 判断异常或后端提示是否为登录失效。
 * @param message - 异常或响应消息。
 * @param status - HTTP 状态码。
 * @returns 是否为登录失效？
 */
function isAuthExpiredMessage(message?: string, status?: number): boolean {
	if (status === 401 || status === 403) return true;
	if (!message) return false;
	return message.includes("请先登录") || message.includes("用户校验未通过");
}

/**
 * 判断是否为网络连接中断或传输层异常。
 * @param error - 捕获到的异常对象。
 * @returns 是否为网络异常？
 */
function isNetworkFetchError(error: unknown): boolean {
	if (!error || typeof error !== "object") return false;
	const candidate = error as { name?: unknown; message?: unknown; cause?: unknown };
	const message = typeof candidate.message === "string" ? candidate.message : "";
	if (candidate.name === "FetchError" && !getFetchErrorStatus(error)) return true;
	return candidate.cause !== undefined || /network|failed to fetch|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|offline/i.test(message);
}

/**
 * 规范化分片响应头中的 ETag 字符串。
 * @param raw - 原始 ETag 响应头值。
 * @returns 去除空白和外层双引号后的小写 32 位十六进制 ETag，不合法返回 undefined。
 */
function normalizeEtag(raw: string | null | undefined): string | undefined {
	if (!raw) return undefined;
	const normalized = raw.trim().replaceAll(/^"|"$/g, "");
	return PART_ETAG_PATTERN.test(normalized) ? normalized.toLowerCase() : undefined;
}

/**
 * 判断分片上传失败是否属于可重签 URL 后重试的临时错误。
 * @param error - 捕获到的分片上传错误。
 * @returns 是否可自动重试？
 */
function isRetryablePartError(error: unknown): boolean {
	if (!(error instanceof VideoUploadError)) return false;
	if (error.code === "network_error" || error.code === "url_expired") return true;
	return (error.code === "http_error" || error.code === "request_failed") &&
		(error.status === 408 || error.status === 429 || error.status !== undefined && error.status >= 500);
}

/**
 * 向后端申请或续传 R2 视频分片上传会话。
 * @param size - 视频原片总字节数。
 * @param previousAssetId - 断点续传时传入的原素材 ID。
 * @returns R2 分片上传会话目标与分片规划。
 */
export async function requestR2VideoUploadTarget(size: number, previousAssetId?: string): Promise<R2VideoUploadTarget> {
	if (!Number.isSafeInteger(size) || size < 1)
		throw new VideoUploadError("request_failed", "Invalid video file size");

	let result: VideoAssetUploadResponseDto;
	try {
		result = await $fetch<VideoAssetUploadResponseDto>(`${environment.backendUri}video/asset/upload`, {
			method: "POST",
			credentials: "include",
			body: {
				kind: "video",
				size,
				...previousAssetId ? { assetId: previousAssetId } : {},
			},
		});
	} catch (error) {
		const status = getFetchErrorStatus(error);
		const message = error instanceof Error ? error.message : "Request upload URL failed";
		if (isAuthExpiredMessage(message, status))
			throw new VideoUploadError("auth_expired", message, status);
		if (isNetworkFetchError(error))
			throw new VideoUploadError("network_error", message, status);
		throw new VideoUploadError("request_failed", message, status);
	}

	if (!result?.success) {
		const message = result?.message || "Failed to request video upload target";
		const code = result?.code ?? (isAuthExpiredMessage(message) ? "auth_expired" : "request_failed");
		throw new VideoUploadError(code, message);
	}

	if (result.uploaded === true) {
		if (
			result.provider !== "r2" ||
			typeof result.assetId !== "string" || !result.assetId ||
			typeof result.uploadId !== "string" || !result.uploadId ||
			typeof result.key !== "string" || !result.key
		)
			throw new VideoUploadError("request_failed", "Invalid R2 completed resume response");

		return {
			assetId: result.assetId,
			uploadId: result.uploadId,
			key: result.key,
			partSize: 0,
			partCount: 0,
			uploaded: true,
		};
	}

	if (
		result.provider !== "r2" ||
		typeof result.assetId !== "string" || !result.assetId ||
		typeof result.uploadId !== "string" || !result.uploadId ||
		typeof result.key !== "string" || !result.key ||
		typeof result.partSize !== "number" || !Number.isSafeInteger(result.partSize) || result.partSize < 1 ||
		typeof result.partCount !== "number" || !Number.isSafeInteger(result.partCount) || result.partCount < 1 ||
		Math.ceil(size / result.partSize) !== result.partCount
	)
		throw new VideoUploadError("request_failed", "Invalid R2 multipart upload target response");

	return {
		assetId: result.assetId,
		uploadId: result.uploadId,
		key: result.key,
		partSize: result.partSize,
		partCount: result.partCount,
		uploadedParts: result.uploadedParts,
	};
}

/**
 * 为一批分片向后端请求短期 R2 预签名 PUT URL。
 * @param assetId - R2 视频素材 ID。
 * @param uploadId - 本次上传代次 ID。
 * @param partNumbers - 从 1 开始的分片编号。
 * @param signal - 用于取消当前上传任务的信号。
 * @returns 从分片编号到短期预签名上传 URL 的映射。
 */
async function requestR2VideoPartUploadUrls(
	assetId: string,
	uploadId: string,
	partNumbers: number[],
	signal: AbortSignal,
): Promise<Record<number, string>> {
	let result: VideoAssetUploadPartResponseDto;
	try {
		result = await $fetch<VideoAssetUploadPartResponseDto>(`${environment.backendUri}video/asset/${assetId}/part`, {
			method: "POST",
			credentials: "include",
			body: { uploadId, partNumbers },
			signal,
		});
	} catch (error) {
		const status = getFetchErrorStatus(error);
		const message = error instanceof Error ? error.message : "Failed to sign R2 part upload URL";
		if (isAuthExpiredMessage(message, status))
			throw new VideoUploadError("auth_expired", message, status);
		if (isNetworkFetchError(error))
			throw new VideoUploadError("network_error", message, status);
		throw new VideoUploadError("request_failed", message, status);
	}

	const uploadUrls = result?.uploadUrls;
	if (!result?.success || !uploadUrls || partNumbers.some(partNumber => typeof uploadUrls[partNumber] !== "string" || !uploadUrls[partNumber])) {
		const message = result?.message || "Failed to sign R2 part upload URL";
		throw new VideoUploadError(isAuthExpiredMessage(message) ? "auth_expired" : "request_failed", message);
	}

	return uploadUrls;
}

/**
 * 通过 XMLHttpRequest 将单个分片 Blob 上传至预签名 URL。
 * @param uploadUrl - 后端签发的分片预签名 PUT URL。
 * @param chunk - 切片后的分片数据。
 * @param onPartProgress - 当前分片已上传字节数回调。
 * @param activeXhrs - 用于追踪和统一中止的在途请求集合。
 * @returns 规范化后的分片 ETag。
 */
function uploadR2PartBlob(
	uploadUrl: string,
	chunk: Blob,
	onPartProgress: (loadedBytes: number) => void,
	activeXhrs: Set<XMLHttpRequest>,
): Promise<string> {
	const request = new XMLHttpRequest();
	activeXhrs.add(request);

	return new Promise<string>((resolve, reject) => {
		const cleanup = () => {
			activeXhrs.delete(request);
		};

		request.upload.onprogress = event => {
			if (event.lengthComputable && event.total > 0)
				onPartProgress(Math.min(chunk.size, Math.max(0, event.loaded)));
		};

		request.onload = () => {
			cleanup();
			if (request.status < 200 || request.status >= 300) {
				const responseText = request.responseText || "";
				if (request.status === 403 || /Expired|Request has expired/i.test(responseText))
					reject(new VideoUploadError("url_expired", `R2 part URL expired (${request.status})`, request.status));
				else
					reject(new VideoUploadError("http_error", `R2 part PUT failed with status ${request.status}`, request.status));
				return;
			}

			const etag = normalizeEtag(request.getResponseHeader("ETag"));
			if (!etag) {
				reject(new VideoUploadError("missing_etag", "R2 part PUT response is missing valid ETag header", request.status));
				return;
			}

			resolve(etag);
		};

		request.onerror = () => {
			cleanup();
			reject(new VideoUploadError("network_error", "Network error during R2 part PUT upload"));
		};

		request.ontimeout = () => {
			cleanup();
			reject(new VideoUploadError("network_error", "Network timeout during R2 part PUT upload"));
		};

		request.onabort = () => {
			cleanup();
			reject(new VideoUploadError("aborted", "R2 part PUT upload aborted"));
		};

		request.open("PUT", uploadUrl);
		request.send(chunk);
	});
}

/**
 * 并发将视频文件按后端规划分片直传至 R2，支持断点续传和单片自动重试。
 * @param target - 后端签发的 R2 分片上传目标凭证。
 * @param file - 待上传的视频文件。
 * @param onProgress - 整体上传进度百分比回调（0 到 100）。
 * @param options - 断点续传与并发控制选项。
 * @returns 包含完成 Promise 与中止方法的上传任务句柄。
 */
export function startR2VideoUpload(
	target: R2VideoUploadTarget,
	file: File,
	onProgress: (percent: number) => void,
	options?: R2MultipartUploadOptions,
): R2UploadTask {
	if (
		!file ||
		!Number.isSafeInteger(file.size) ||
		file.size === 0 ||
		!Number.isSafeInteger(target.partSize) ||
		target.partSize < 1 ||
		!Number.isSafeInteger(target.partCount) ||
		target.partCount < 1 ||
		Math.ceil(file.size / target.partSize) !== target.partCount
	)
		return {
			process: Promise.reject(new VideoUploadError("request_failed", "Invalid R2 multipart upload target or file size")),
			abort: () => undefined,
		};

	const concurrency = Math.max(1, Math.floor(options?.concurrency ?? DEFAULT_PART_CONCURRENCY));
	const maxPartRetries = Math.max(0, Math.floor(options?.maxPartRetries ?? MAX_PART_RETRIES));
	const partLoaded = new Array<number>(target.partCount).fill(0);
	const completedParts = new Map<number, string>();
	const activeXhrs = new Set<XMLHttpRequest>();
	const signController = new AbortController();
	let aborted = false;
	let fatalError: Error | undefined;
	let rejectProcess: ((reason?: unknown) => void) | undefined;

	const emitProgress = () => {
		let totalLoaded = 0;
		for (const loaded of partLoaded) totalLoaded += loaded;
		onProgress(Math.min(100, Math.max(0, totalLoaded / file.size * 100)));
	};

	const abortAllXhrs = () => {
		for (const xhr of [...activeXhrs])
			xhr.abort();
	};

	if (options?.completedParts)
		for (const [partNumber, rawEtag] of options.completedParts) {
			const etag = normalizeEtag(rawEtag);
			if (Number.isSafeInteger(partNumber) && partNumber >= 1 && partNumber <= target.partCount && etag) {
				completedParts.set(partNumber, etag);
				const start = (partNumber - 1) * target.partSize;
				const end = Math.min(file.size, start + target.partSize);
				partLoaded[partNumber - 1] = end - start;
			}
		}

	const pendingPartNumbers: number[] = [];
	for (let partNumber = 1; partNumber <= target.partCount; partNumber++)
		if (!completedParts.has(partNumber))
			pendingPartNumbers.push(partNumber);

	const buildSortedParts = (): VideoAssetUploadPartDto[] => {
		const parts: VideoAssetUploadPartDto[] = [];
		for (let partNumber = 1; partNumber <= target.partCount; partNumber++) {
			const etag = completedParts.get(partNumber);
			if (!etag) throw new VideoUploadError("missing_etag", `Missing ETag for part ${partNumber}`);
			parts.push({ partNumber, etag });
		}
		return parts;
	};

	const process = new Promise<R2UploadResult>((resolve, reject) => {
		rejectProcess = reject;

		if (completedParts.size > 0) emitProgress();
		if (pendingPartNumbers.length === 0) {
			resolve({ parts: buildSortedParts(), size: file.size });
			return;
		}

		let nextQueueIndex = 0;

		const signedBatches = new Map<number, Promise<Record<number, string>>>();

		const uploadSinglePart = async (queueIndex: number) => {
			const partNumber = pendingPartNumbers[queueIndex];
			const batchStart = Math.floor(queueIndex / PART_SIGNING_BATCH_SIZE) * PART_SIGNING_BATCH_SIZE;
			const start = (partNumber - 1) * target.partSize;
			const end = Math.min(file.size, start + target.partSize);
			const chunk = file.slice(start, end);

			for (let attempt = 0; attempt <= maxPartRetries; attempt++) {
				if (aborted || fatalError) return;
				let batch = signedBatches.get(batchStart);
				if (!batch) {
					const partNumbers = pendingPartNumbers.slice(batchStart, batchStart + PART_SIGNING_BATCH_SIZE);
					batch = requestR2VideoPartUploadUrls(target.assetId, target.uploadId, partNumbers, signController.signal)
						.catch((error: unknown) => {
							signedBatches.delete(batchStart);
							throw error;
						});
					signedBatches.set(batchStart, batch);
				}

				try {
					const uploadUrls = await batch;
					if (aborted || fatalError) return;

					const etag = await uploadR2PartBlob(
						uploadUrls[partNumber],
						chunk,
						loaded => {
							if (!aborted && !fatalError) {
								partLoaded[partNumber - 1] = loaded;
								emitProgress();
							}
						},
						activeXhrs,
					);
					if (aborted || fatalError) return;

					partLoaded[partNumber - 1] = chunk.size;
					emitProgress();
					completedParts.set(partNumber, etag);
					return;
				} catch (error) {
					if (aborted || fatalError) return;
					if (attempt < maxPartRetries && isRetryablePartError(error)) {
						if (error instanceof VideoUploadError && error.code === "url_expired" && signedBatches.get(batchStart) === batch)
							signedBatches.delete(batchStart);
						partLoaded[partNumber - 1] = 0;
						emitProgress();
						continue;
					}
					fatalError = error instanceof Error ? error : new VideoUploadError("http_error", "Failed to upload video part");
					signController.abort();
					abortAllXhrs();
					return;
				}
			}
		};

		const runWorker = async () => {
			while (!aborted && !fatalError) {
				const currentIndex = nextQueueIndex++;
				if (currentIndex >= pendingPartNumbers.length) return;
				await uploadSinglePart(currentIndex);
			}
		};

		const workerCount = Math.min(concurrency, pendingPartNumbers.length);
		Promise.all(Array.from({ length: workerCount }, () => runWorker()))
			.then(() => {
				if (aborted) {
					reject(new VideoUploadError("aborted", "R2 multipart upload aborted"));
					return;
				}
				if (fatalError) {
					reject(fatalError);
					return;
				}
				resolve({ parts: buildSortedParts(), size: file.size });
			})
			.catch(error => {
				reject(error instanceof Error ? error : new VideoUploadError("http_error", "Failed to upload video"));
			});
	});

	return {
		process,
		abort() {
			if (aborted) return;
			aborted = true;
			signController.abort();
			abortAllXhrs();
			rejectProcess?.(new VideoUploadError("aborted", "R2 multipart upload aborted"));
		},
	};
}

/**
 * 通知后端合并 R2 分片并校验视频原片入队转码。
 * @param assetId - 后端分配的 R2 视频素材 ID。
 * @param payload - 包含 uploadId、size 与完整有序 parts 清单的确认参数。
 * @returns 后端确认并入队的响应结果。
 */
export async function completeR2VideoUpload(
	assetId: string,
	payload: CompleteR2VideoAssetRequestDto,
): Promise<CompleteVideoAssetResponseDto> {
	const body: CompleteR2VideoAssetRequestDto = {
		uploadId: payload.uploadId,
		size: payload.size,
		parts: payload.parts,
	};

	let result: CompleteVideoAssetResponseDto;
	try {
		result = await $fetch<CompleteVideoAssetResponseDto>(`${environment.backendUri}video/asset/${assetId}/complete`, {
			method: "POST",
			credentials: "include",
			body,
		});
	} catch (error) {
		const status = getFetchErrorStatus(error);
		const message = error instanceof Error ? error.message : "Failed to complete R2 video upload";
		if (isAuthExpiredMessage(message, status))
			throw new VideoUploadError("auth_expired", message, status);
		if (isNetworkFetchError(error))
			throw new VideoUploadError("network_error", message, status);
		throw new VideoUploadError("complete_failed", message, status);
	}

	if (!result?.success) {
		const message = result?.message || "Failed to complete R2 video upload";
		if (isAuthExpiredMessage(message))
			throw new VideoUploadError("auth_expired", message);
		if (result?.code === "upload_confirmation_retryable")
			throw new VideoUploadError(result.code, message);
		if (/ETag|大小|校验|分片/i.test(message))
			throw new VideoUploadError("verification_failed", message);
		throw new VideoUploadError("complete_failed", message);
	}

	if (result.queued !== true)
		throw new VideoUploadError("not_queued", result.message || "Video upload completed but was not queued for transcoding");

	return result;
}
