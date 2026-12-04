import type COS from "cos-js-sdk-v5";
import type { CompleteCosCoverAssetRequestDto, CompleteVideoAssetResponseDto, VideoAssetUploadResponseDto } from "./VideoControllerDto";

/**
 * 申请视频、封面或账号上传服务凭证。
 * @param kind - 上传目标类型，provider 仅查询当前账号使用的上传服务。
 * @param assetId - 续传或续期时使用的素材标识。
 * @returns 后端分配的上传目标与临时凭证。
 */
export async function getUploadTarget(kind: "cover" | "video" | "provider", assetId?: string): Promise<VideoAssetUploadResponseDto> {
	const result = await $fetch<VideoAssetUploadResponseDto>(`${environment.backendUri}video/asset/upload`, {
		method: "POST",
		credentials: "include",
		body: { kind, assetId },
	});
	if (!result.success) throw new Error(result.message);
	return result;
}

/**
 * 确认 COS 封面素材上传完成并触发后续处理。
 * @param assetId - 封面素材标识。
 * @param versionId - COS 对象版本 ID。
 * @returns 上传完成确认结果。
 */
export async function completeUploadTarget(assetId: string, versionId: string): Promise<CompleteVideoAssetResponseDto> {
	const body: CompleteCosCoverAssetRequestDto = { versionId };
	const result = await $fetch<CompleteVideoAssetResponseDto>(`${environment.backendUri}video/asset/${assetId}/complete`, {
		method: "POST",
		credentials: "include",
		body,
	});
	if (!result.success) throw new Error(result.message);
	return result;
}

/**
 * 对同一 COS 封面对象续签凭证并执行分片上传，分块上传 ID 由 SDK 保存。
 * @param target - 后端分配的 COS 封面对象及临时凭证。
 * @param file - 待上传的封面图片。
 * @param onProgress - 上传进度的百分比回调。
 * @returns 可暂停和恢复的上传任务。
 */
export async function startCosUpload(target: VideoAssetUploadResponseDto, file: Blob, onProgress: (percent: number) => void): Promise<{
	process: Promise<COS.UploadFileResult>;
	abort: () => void;
	resume: () => void;
}> {
	const { default: CosClient } = await import("cos-js-sdk-v5");
	const { bucket, region, key, assetId } = target;
	if (target.provider !== "cos" || !bucket || !region || !key || !assetId || !target.authorization) throw new Error("Missing COS upload target");
	let authorization = target.authorization;
	const client = new CosClient({
		getAuthorization: (_options, callback) => {
			if (authorization.ExpiredTime > Date.now() / 1000 + 60) {
				callback(authorization);
				return;
			}
			getUploadTarget("cover", assetId).then(renewed => {
				if (!renewed.authorization) throw new Error("Upload authorization expired");
				authorization = renewed.authorization;
				callback(authorization);
			}).catch(() => callback(""));
		},
	});
	let taskId: string | undefined;
	const process = client.uploadFile({
		Bucket: bucket,
		Region: region,
		Key: key,
		Body: file,
		SliceSize: 8 * 1024 * 1024,
		ChunkSize: 8 * 1024 * 1024,
		onTaskReady: id => { taskId = id; },
		onProgress: event => onProgress(event.percent * 100),
	});
	return {
		process,
		abort() { if (taskId) client.pauseTask(taskId); },
		resume() { if (taskId) client.restartTask(taskId); },
	};
}
