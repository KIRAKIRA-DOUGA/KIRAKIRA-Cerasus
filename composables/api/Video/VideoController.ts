import * as tus from "tus-js-client";
import { DELETE, GET, POST, uploadFile2CloudflareImages } from "../Common";
import type { ApprovePendingReviewVideoRequestDto, ApprovePendingReviewVideoResponseDto, CheckVideoExistRequestDto, CheckVideoExistResponseDto, DeleteVideoRequestDto, DeleteVideoResponseDto, EditVideoRequestDto, EditVideoResponseDto, GetSelfVideosRequestDto, GetSelfVideosResponseDto, GetVideoByKvidRequestDto, GetVideoByKvidResponseDto, GetVideoByUidRequestDto, GetVideoByUidResponseDto, GetVideoCoverUploadSignedUrlResponseDto, PendingReviewVideoResponseDto, SearchVideoByVideoTagIdRequestDto, SearchVideoByVideoTagIdResponseDto, ThumbVideoResponseDto, UploadVideoRequestDto, UploadVideoResponseDto, UploaderGetVideoByKvidRequestDto, UploaderGetVideoByKvidResponseDto } from "./VideoControllerDto";

const BACK_END_URI = environment.backendUri;
const VIDEO_API_URI = `${BACK_END_URI}video`;

/**
 * 获取主页中显示的视频
 * @returns 展示视频卡片需要的返回参数
 */
export const getHomePageThumbVideo = async (headerCookie: { cookie?: string | undefined }): Promise<ThumbVideoResponseDto> => {
	// NOTE: use { headers: headerCookie } to passing client-side cookies to backend API when SSR.
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	const result = await $fetch<ThumbVideoResponseDto>(`${VIDEO_API_URI}/home`, { headers: headerCookie, credentials: "include" });
	if (result)
		return result;
	else
		return { success: false, videosCount: 0, videos: [], message: "获取首页视频失败" };
};

/**
 * 根据视频 ID (KVID) 检验视频是否存在
 * @param CheckVideoExistRequest - 视频 ID (KVID)
 * @returns 视频是否存在的响应
 */
export const checkVideoExistByKvid = async (CheckVideoExistRequest: CheckVideoExistRequestDto): Promise<CheckVideoExistResponseDto> => {
	if (CheckVideoExistRequest && CheckVideoExistRequest.videoId) {
		const result = await $fetch<CheckVideoExistResponseDto>(`${VIDEO_API_URI}/exists?videoId=${CheckVideoExistRequest.videoId}`, { credentials: "include" });
		if (result)
			return result;
		else
			return { success: false, message: "视频不存在", exist: false };
	} else
		return { success: false, message: "未提供 KVID", exist: false };
};

/**
 * 根据视频 ID (KVID) 获取视频的数据
 * @param getVideoByKvidRequest - 从视频 ID 获取视频的请求参数
 * @param headerCookie - 从客户端发起 SSR 请求时传递的 Header 中的 Cookie 部分，在 SSR 时将其转交给后端 API
 * @returns 视频页面需要的响应
 */
export const getVideoByKvid = async (getVideoByKvidRequest: GetVideoByKvidRequestDto, headerCookie?: { cookie?: string | undefined }): Promise<GetVideoByKvidResponseDto> => {
	if (getVideoByKvidRequest && getVideoByKvidRequest.videoId) {
		// NOTE: use { headers: headerCookie } to passing client-side cookies to backend API when SSR.
		// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
		const result = await $fetch<GetVideoByKvidResponseDto>(`${VIDEO_API_URI}?videoId=${getVideoByKvidRequest.videoId}`, { headers: headerCookie, credentials: "include" });
		if (result)
			return result;
		else
			return { success: false, message: "获取视频失败", isBlockedByOther: false, isBlocked: false, isHidden: false };
	} else
		return { success: false, message: "未提供 KVID", isBlockedByOther: false, isBlocked: false, isHidden: false };
};

/**
 * 通过后端请求单个视频素材的新签名清单地址。
 * @param assetId - 视频素材 ID。
 * @param videoId - 所属稿件的 KVID。
 * @param signal - 播放源更换时用于取消请求的信号。
 * @returns 新的签名清单地址。
 */
export async function refreshVideoAssetLink(assetId: string, videoId: number, signal?: AbortSignal): Promise<string> {
	const { link } = await $fetch<{ link: string }>(`${VIDEO_API_URI}/asset/${encodeURIComponent(assetId)}/refresh`, {
		query: { videoId },
		credentials: "include",
		retry: 0,
		timeout: 10_000,
		signal,
	});
	return link;
}

/**
 * 视频发布者根据 kvid 获取视频详细信息
 * @param uploaderGetVideoByKvidRequest - 从视频 ID 获取视频的请求参数
 * @param headerCookie - 从客户端发起 SSR 请求时传递的 Header 中的 Cookie 部分，在 SSR 时将其转交给后端 API
 * @returns 视频页面需要的响应
 */
export const uploaderGetVideoByKvid = async (uploaderGetVideoByKvidRequest: UploaderGetVideoByKvidRequestDto, headerCookie?: { cookie?: string | undefined }): Promise<UploaderGetVideoByKvidResponseDto> => {
	if (uploaderGetVideoByKvidRequest && uploaderGetVideoByKvidRequest.videoId) {
		// NOTE: use { headers: headerCookie } to passing client-side cookies to backend API when SSR.
		// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
		const result = await $fetch<UploaderGetVideoByKvidResponseDto>(`${VIDEO_API_URI}/uploaderGetVideoByKvid?videoId=${uploaderGetVideoByKvidRequest.videoId}`, { headers: headerCookie, credentials: "include" });
		if (result)
			return result;
		else
			return { success: false, message: "视频发布者根据 kvid 获取视频详细信息失败，获取视频失败" };
	} else
		return { success: false, message: "视频发布者根据 kvid 获取视频详细信息视频，未提供 KVID" };
};

/**
 * 分页获取当前登录创作者的稿件及其转码、审核状态。
 * @param getSelfVideosRequest - 分页获取创作者稿件状态的请求参数。
 * @param headerCookie - 从客户端发起 SSR 请求时传递的 Header 中的 Cookie 部分，在 SSR 时将其转交给后端 API。
 * @returns 当前页的创作者稿件状态列表和稿件总数。
 */
export const getSelfVideos = async (getSelfVideosRequest?: GetSelfVideosRequestDto, headerCookie?: { cookie?: string | undefined }): Promise<GetSelfVideosResponseDto> => {
	const page = getSelfVideosRequest?.pagination.page ?? 1;
	const pageSize = getSelfVideosRequest?.pagination.pageSize ?? 20;
	// NOTE: use { headers: headerCookie } to passing client-side cookies to backend API when SSR.
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	const result = await $fetch<GetSelfVideosResponseDto>(`${VIDEO_API_URI}/self`, {
		query: { page, pageSize },
		headers: headerCookie,
		credentials: "include",
	});
	if (result)
		return result;
	else
		return { success: false, message: "获取我的投稿列表失败", videosCount: 0, videos: [] };
};

/**
 * 编辑视频信息
 * @param editVideoRequest - 新的视频数据
 * @returns 编辑视频信息的请求响应
 */
export async function editVideo(editVideoRequest: EditVideoRequestDto): Promise<EditVideoResponseDto> {
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	return await POST(`${VIDEO_API_URI}/edit`, editVideoRequest, { credentials: "include" }) as EditVideoResponseDto;
}

/**
 * 根据 UID 获取该用户上传的视频
 * @param getVideoByUidRequest - 根据 UID 获取该用户上传的视频的请求参数
 * @returns 根据 UID 获取该用户上传的视频的请求响应结果
 */
export const getVideoByUid = async (getVideoByUidRequest: GetVideoByUidRequestDto): Promise<GetVideoByUidResponseDto> => {
	if (getVideoByUidRequest && getVideoByUidRequest.uid) {
		const result = await $fetch<GetVideoByUidResponseDto>(`${VIDEO_API_URI}/user?uid=${getVideoByUidRequest.uid}`);
		if (result)
			return result;
		else
			return { success: false, message: "获取用户上传的视频失败", videosCount: 0, videos: [], isBlockedByOther: false, isBlocked: false, isHidden: false };
	} else
		return { success: false, message: "未提供 UID", videosCount: 0, videos: [], isBlockedByOther: false, isBlocked: false, isHidden: false };
};

/**
 * 根据关键字搜索视频
 * @param searchVideoByKeywordRequest - 根据关键字搜索视频的请求参数
 * @returns 根据关键字搜索视频的请求响应结果
 */
export const searchVideoByKeyword = async (searchVideoByKeywordRequest: SearchVideoByKeywordRequestDto): Promise<SearchVideoByKeywordResponseDto> => {
	if (searchVideoByKeywordRequest && searchVideoByKeywordRequest.keyword) {
		const result = await $fetch<SearchVideoByKeywordResponseDto>(`${VIDEO_API_URI}/search?keyword=${searchVideoByKeywordRequest.keyword}`);
		if (result)
			return result;
		else
			return { success: false, message: "根据关键字搜索视频失败", videosCount: 0, videos: [] };
	} else
		return { success: false, message: "未提供关键字", videosCount: 0, videos: [] };
};

/**
 * 根据 TAG ID 列表搜索视频
 * @param searchVideoByVideoTagIdRequest - 根据 TAG ID 列表搜索视频的请求参数
 * @returns 根据 TAG ID 列表搜索视频的请求响应结果
 */
export const searchVideoByTagIds = async (searchVideoByVideoTagIdRequest: SearchVideoByVideoTagIdRequestDto): Promise<SearchVideoByVideoTagIdResponseDto> => {
	if (searchVideoByVideoTagIdRequest && searchVideoByVideoTagIdRequest.tagId) {
		const result = await $fetch<SearchVideoByVideoTagIdResponseDto>(`${VIDEO_API_URI}/search/tag`, {
			method: "POST",
			body: { tagId: searchVideoByVideoTagIdRequest.tagId },
		});
		if (result)
			return result;
		else
			return { success: false, message: "根据 TAG ID 搜索视频失败", videosCount: 0, videos: [] };
	} else
		return { success: false, message: "未提供 TAG ID", videosCount: 0, videos: [] };
};

/**
 * TUS 上传一个文件
 */
export class TusFileUploader {
	step: "pending" | "created" | "uploading" | "pausing" | "success" | "error" = "pending";
	process: Promise<string>;
	uploading?: tus.Upload;
	isUploadingVideo: Ref<boolean>;

	/**
	 * TUS 上传一个文件
	 * @param file - 文件
	 * @param progress - 进度（Vue 响应式状态）
	 * @param isUploadingVideo - 是否正在上传视频（Vue 响应式状态）
	 * @throws {Error} 未提供上传文件时抛出。
	 */
	constructor(file: File, progress: Ref<number>, isUploadingVideo: Ref<boolean>) {
		if (!file) {
			this.step = "error";
			const { t } = useI18n();
			useToast(t("toast.upload_file_not_found"), "error");
			throw new Error(t("toast.upload_file_not_found"));
		}
		this.isUploadingVideo = isUploadingVideo;
		this.process = new Promise<string>((resolve, reject) => {
			let videoId = "";
			// Create a new tus upload
			const uploader = new tus.Upload(file, {
				endpoint: `${VIDEO_API_URI}/tus`,
				onBeforeRequest(req) {
					const url = req.getURL();
					if (url?.includes(VIDEO_API_URI)) { // 仅在请求后端 API 获取上传目的地 URL 时设置允许跨域传递 cookie，
						const xhr = req.getUnderlyingObject();
						xhr.withCredentials = true;
					}
				},
				retryDelays: [0, 3000, 5000, 10000, 20000], // 重试超时
				chunkSize: 52428800, // 视频分片大小
				storeFingerprintForResuming: true, // 存储用于恢复上传的 key
				removeFingerprintOnSuccess: true, // 上传成功后移除用于恢复上传的 key
				metadata: {
					name: file.name,
					maxDurationSeconds: "18000", // 最大视频长度，18000 秒（5 小时） // FIXME: 这对吗？这不应该由后端控制吗？目前仅限管理员上传还好，如果普通用户也能上传五个小时，那上传两个视频就能给我 cf 额度消耗完了。
					expiry: getCloudflareRFC3339ExpiryDateTime(3600), // 最大上传耗时，3600 秒（1 小时）
				},
				onError: error => {
					console.error("ERROR", "Upload error:", error);
					this.step = "error";
					reject(error);
				},
				onProgress: (bytesUploaded, bytesTotal) => {
					const percentage = bytesUploaded / bytesTotal * 100;
					progress.value = percentage;
					console.info(bytesUploaded, bytesTotal, percentage.toFixed(2) + "%"); // useless
				},
				onSuccess: () => {
					console.info("Video upload success");
					if (videoId) {
						this.step = "success";
						resolve(videoId);
					} else
						reject(new Error("Can not find the video ID"));
				},
				onAfterResponse: (req, res) => {
					if (!req.getURL().includes(VIDEO_API_URI)) {
						const headerVideoId = res?.getHeader("stream-media-id");
						if (headerVideoId)
							videoId = headerVideoId;
					}
				},
			});
			this.uploading = uploader;
			this.step = "created";
			// Check if there are any previous uploads to continue.
			uploader.findPreviousUploads().then(previousUploads => {
				// Found previous uploads so we select the first one.
				if (previousUploads.length > 0)
					uploader.resumeFromPreviousUpload(previousUploads[0]);

				// Start the upload
				uploader.start();
				this.step = "uploading";
				isUploadingVideo.value = true;
			});
		});
	}

	/**
	 * 暂停 TUS 上传
	 */
	abort() {
		if (this.uploading)
			if (this.step === "uploading") {
				this.uploading.abort();
				this.step = "pausing";
				this.isUploadingVideo.value = false;
			} else
				console.error(`Upload pause failed, Pausing can only work when in 'uploading' step, but you are in '${this.step}' step.`);
	}

	/**
	 * 恢复 TUS 上传
	 */
	resume() {
		if (this.uploading)
			if (this.step === "pausing") {
				this.uploading.start();
				this.step = "uploading";
				this.isUploadingVideo.value = true;
			} else
				console.error(`Upload resume failed, Uploading can only work when in 'pausing' step, but you are in '${this.step}' step.`);
	}
}

/**
 * 获取用于上传视频封面图的预签名 URL, 上传限时 60 秒
 * @returns 用于上传视频封面图的预签名 URL 请求响应
 */
export async function getVideoCoverUploadSignedUrl(): Promise<GetVideoCoverUploadSignedUrlResponseDto> {
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	return (await GET(`${VIDEO_API_URI}/cover/preUpload`, { credentials: "include" })) as GetVideoCoverUploadSignedUrlResponseDto;
}

/**
 * 通过预签名 URL 上传视频封面图
 * @param fileName - 头像文件名
 * @param videoCoverBlobData - 用 Blob 编码的用户头像文件
 * @param signedUrl - 预签名 URL
 * @returns boolean 上传结果
 */
export async function uploadVideoCover(fileName: string, videoCoverBlobData: Blob, signedUrl: string): Promise<boolean> {
	try {
		await uploadFile2CloudflareImages(fileName, signedUrl, videoCoverBlobData, 60000);
		return true;
	} catch (error) {
		console.error("视频封面上传失败，错误信息：", error, { videoCoverBlobData, signedUrl });
		return false;
	}
}

/**
 * 提交已上传完成的视频
 * @param uploadVideoRequest - 视频数据
 * @returns 上传视频的请求响应
 */
export async function commitVideo(uploadVideoRequest: UploadVideoRequestDto): Promise<UploadVideoResponseDto> {
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	return await POST(`${VIDEO_API_URI}/upload`, uploadVideoRequest, { credentials: "include" }) as UploadVideoResponseDto;
}

/**
 * 删除一个视频
 * @param deleteVideoRequest - 删除一个视频的请求载荷
 * @returns 删除一个视频的请求响应
 */
export async function deleteVideo(deleteVideoRequest: DeleteVideoRequestDto): Promise<DeleteVideoResponseDto> {
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	return await DELETE(`${VIDEO_API_URI}/delete`, deleteVideoRequest, { credentials: "include" }) as DeleteVideoResponseDto;
}

/**
 * 删除当前登录用户自己上传的视频，权限由后端根据登录身份验证。
 * @param deleteVideoRequest - 要删除的视频 ID。
 * @returns 删除结果。
 */
export async function deleteSelfVideo(deleteVideoRequest: DeleteVideoRequestDto): Promise<DeleteVideoResponseDto> {
	return await DELETE(`${VIDEO_API_URI}/deleteSelf`, deleteVideoRequest, { credentials: "include" }) as DeleteVideoResponseDto;
}

/**
 * 获取待审核视频列表
 * @param headerCookie  - 从客户端发起 SSR 请求时传递的 Header 中的 Cookie 部分，在 SSR 时将其转交给后端 API
 * @returns 获取待审核视频列表的请求响应
 */
export const getPendingReviewVideo = async (headerCookie: { cookie?: string | undefined }): Promise<PendingReviewVideoResponseDto> => {
	// NOTE: use { headers: headerCookie } to passing client-side cookies to backend API when SSR.
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	const result = await $fetch(`${VIDEO_API_URI}/pending`, { headers: headerCookie, credentials: "include" });
	return result as PendingReviewVideoResponseDto;
};

/**
 * 通过一个待审核视频
 * @param approvePendingReviewVideoRequest - 通过一个待审核视频的请求载荷
 * @returns 通过一个待审核视频的请求响应
 */
export async function approvePendingReviewVideo(approvePendingReviewVideoRequest: ApprovePendingReviewVideoRequestDto): Promise<ApprovePendingReviewVideoResponseDto> {
	// TODO: use { credentials: "include" } to allow save/read cookies from cross-origin domains. Maybe we should remove it before deployment to production env.
	return await POST(`${VIDEO_API_URI}/pending/approved`, approvePendingReviewVideoRequest, { credentials: "include" }) as ApprovePendingReviewVideoResponseDto;
}
