import { VideoTag } from "./VideoTagControllerDto.js";

/**
 * 单个视频分 P 数据参数
 */
export type VideoPartDto = {
	/** 分 P 顺序。 */
	id: number;
	/** 稳定的分 P ID。 */
	partId?: string;
	/** 视频分 P 标题 */
	videoPartTitle: string;
	/** 视频直链 */
	link: string;
	/** 分 P 时长（毫秒）；历史直链可能没有该值。 */
	duration?: number;
	/** R2 视频素材 ID。 */
	assetId?: string;
	/** 正在转码中、尚不可播放的分辨率档位。 */
	pendingTiers?: VideoTierName[];
};

/**
 * 上传视频的请求参数
 */
export type UploadVideoRequestDto = {
	/** 每 P 视频的数据 */
	videoPart: (Pick<VideoPartDto, "id" | "videoPartTitle"> & {
		/** R2 上传返回的素材 ID。 */
		assetId: string;
	})[];
	/** 视频标题 */
	title: string;
	/** 封面图链接 */
	image: string;
	/** 创作者 UID */
	uploaderId: number;
	/** 视频时长（毫秒） */
	duration: number;
	/** 视频描述 */
	description?: string;
	/** 视频分区 */
	videoCategory: string;
	/** 视频版权 */
	copyright: string;
	/** 原作者 */
	originalAuthor?: string;
	/** 原视频链接 */
	originalLink?: string;
	/** 是否发布到动态 */
	pushToFeed: boolean;
	/** 声明为原创 */
	ensureOriginal: boolean;
	/** 视频 TAG */
	videoTagList: VideoTag[];
};

/**
 * 视频上传的返回的参数
 */
export type UploadVideoResponseDto = {
	/** 是否请求成功 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 视频 ID */
	videoId?: number;
};

/**
 * 编辑视频时单个分 P 的期望数据
 */
export type EditVideoPartDto = {
	/** 已有分 P 的稳定 ID。 */
	partId?: string;
	/** 视频分 P 标题 */
	videoPartTitle: string;
	/** R2 上传返回的素材 ID，新增分 P 时必填 */
	assetId?: string;
	/** 历史分 P 的直链，仅用于匹配已有分 P */
	link?: string;
};

/**
 * 编辑视频信息的请求载荷。// TODO: 暂时不包含上传者和时长等文件相关字段
 */
export type EditVideoRequestDto = Omit<UploadVideoRequestDto, "videoPart" | "uploaderId" | "duration"> & {
	/** 视频 ID (KVID) */
	videoId: number;
	/** 开始编辑时的审核版本。 */
	reviewVersion: number;
	/** 此次修改的幂等键。 */
	requestId: string;
	/** 期望的分 P 最终顺序，省略时表示不修改分 P */
	videoPart?: EditVideoPartDto[];
};

/**
 * 编辑视频信息的请求响应
 */
export type EditVideoResponseDto = UploadVideoResponseDto & { code?: string; reviewVersion?: number };

/**
 * 展示视频卡片需要的返回参数
 */
export type ThumbVideoResponseDto = {
	/** 是否请求成功 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 获取到的视频数量，如果没获取到则为 0 */
	videosCount: number;
	/** 请求到的视频的数据 */
	videos: {
		/** 视频 ID (KVID) */
		videoId: number;
		/** 视频标题 */
		title: string;
		/** 封面图链接 */
		image?: string;
		/** 视频上传的日期，时间戳格式 */
		uploadDate?: number;
		/** 视频播放量 */
		watchedCount?: number;
		/** 视频作者名 */
		uploader?: string;
		/** 视频作者昵称 */
		uploaderNickname?: string;
		/** 创作者 UID */
		uploaderId?: number;
		/** 视频时长（毫秒） */
		duration?: number;
		/** 视频描述 */
		description?: string;
		/** 是否被屏蔽 */
		isBlockedByOther?: boolean;
	}[];
};

/**
 * 从视频 ID 获取视频的请求参数
 */
export type GetVideoByKvidRequestDto = {
	/** 视频 ID (KVID) */
	videoId: number;
};

/**
 * 上传视频的用户信息
 */
type UploaderInfoDto = {
	/** 用户 ID */
	uid: number;
	/** 用户名 */
	username: string;
	/** 用户昵称 */
	userNickname?: string;
	/** 用户头像的链接 */
	avatar?: string;
	/** 用户背景图片的链接 */
	userBannerImage?: string;
	/** 用户的个性签名 */
	signature?: string;
	/** 是否正在关注该上传者 */
	isFollowing: boolean;
	/** 上传者是否是自己 */
	isSelf: boolean;
};

/**
 * 用户被屏蔽的状态
 */
type BlockState = { isBlockedByOther: boolean; isBlocked: boolean; isHidden: boolean };

/**
 * 视频信息
 */
type VideoInfo = {
	/** 视频 ID (KVID) */
	videoId: number;
	/** 视频分 P 数据 */
	videoPart: VideoPartDto[];
	/** 视频标题 */
	title: string;
	/** 封面图链接 */
	image?: string;
	/** 视频上传的日期，时间戳格式 */
	uploadDate?: number;
	/** 视频播放量 */
	watchedCount?: number;
	/** 视频作者 ID */
	uploader?: string;
	/** 创作者 UID */
	uploaderId?: number;
	/** 视频作者信息 */
	uploaderInfo?: UploaderInfoDto;
	/** 视频时长（毫秒） */
	duration?: number;
	/** 视频描述 */
	description?: string;
	/** 视频分区 */
	videoCategory: string;
	/** 视频版权 */
	copyright: string;
	/** 视频 TAG */
	videoTagList: VideoTag[];
	/** 视频点赞数 */
	videoUpvoteCount: number;
	/** 视频点踩数 */
	videoDownvoteCount: number;
	/** 当前用户是否点赞 */
	userHasUpvoted: boolean;
	/** 当前用户是否点踩 */
	userHasDownvoted: boolean;
};

/**
 * 视频页面需要的响应
 */
export type GetVideoByKvidResponseDto = {
	/** 是否请求成功 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 请求到的视频的数据 */
	video?: VideoInfo;
} & BlockState;

/**
 * 视频发布者根据 kvid 获取视频详细信息的请求载荷
 */
export type UploaderGetVideoByKvidRequestDto = {
	/** 视频 ID (KVID) */
	videoId: number;
};

/**
 * 视频发布者根据 kvid 获取视频详细信息的请求响应
 */
export type UploaderGetVideoByKvidResponseDto = {
	/** 是否请求成功 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 请求到的视频的数据 */
	video?: Omit<VideoInfo, "videoPart"> & SelfVideoReviewDto & {
		/** 视频分 P 数据，创作者可见待审核分 P 及素材标识 */
		videoPart: (VideoPartDto & SelfVideoPartReviewDto)[];
		/** 元数据修订及其完整拟用值。 */
		pendingRevision?: Pick<EditVideoRequestDto, "title" | "image" | "description" | "videoTagList" | "videoCategory" | "copyright" | "originalAuthor" | "originalLink" | "pushToFeed" | "ensureOriginal"> & {
			status: "pending" | "rejected";
			reason?: VideoReviewReasonDto;
			submittedAt?: number;
		};
		/** 原作者 */
		originalAuthor?: string;
		/** 原视频链接 */
		originalLink?: string;
		/** 是否发布到动态 */
		pushToFeed: boolean;
		/** 声明为原创 */
		ensureOriginal: boolean;
	};
};

export type VideoTierName = "480p" | "540p" | "720p" | "1080p";

/**
 * 单个视频分档的处理状态
 */
export type VideoTierState = "queued" | "processing" | "ready" | "skipped" | "failed";

/**
 * 创作者视角下稿件的发布与处理状态
 */
export type SelfVideoPublishStatus = "locked" | "rejected" | "transcoding" | "transcode_failed" | "pending_review" | "published";

export type VideoReviewStatus = "pending" | "approved" | "rejected";

export type VideoReviewReasonDto = {
	reasonCodes?: string[];
	reasonSnapshot?: Record<string, Record<string, string>>;
	reasonDetail?: string;
};

type SelfVideoReviewRejectionDto = {
	rejectReasonCodes?: VideoReviewReasonDto["reasonCodes"];
	rejectReasonSnapshot?: VideoReviewReasonDto["reasonSnapshot"];
	rejectReasonDetail?: VideoReviewReasonDto["reasonDetail"];
};

export type SelfVideoReviewDto = SelfVideoReviewRejectionDto & {
	reviewStatus?: VideoReviewStatus;
	reviewVersion?: number;
	isLocked?: boolean;
	lockReason?: string;
	rejectedPartCount?: number;
	hasPendingRevision?: boolean;
	hasRejectedRevision?: boolean;
	hasFailedReviewAsset?: boolean;
	pendingRevision?: { reason?: VideoReviewReasonDto };
};

export type SelfVideoPartReviewDto = SelfVideoReviewRejectionDto & {
	pendingReview?: boolean;
	pendingTitle?: string;
	reviewStatus?: VideoReviewStatus;
	processingState?: "ready" | "waiting" | "failed";
	pendingAssetId?: string;
	pendingAssetStatus?: "pending" | "rejected";
	pendingAssetReason?: VideoReviewReasonDto;
	pendingProcessingState?: SelfVideoPartReviewDto["processingState"];
};

export type SelfVideoMutationRequestDto = {
	videoId: number;
	reviewVersion: number;
	requestId: string;
};

export type DiscardSelfVideoRevisionRequestDto = SelfVideoMutationRequestDto & {
	partId?: string;
};

export type SelfVideoPreviewSlot = "current" | "pending";

export type SelfVideoPreviewRequestDto = {
	videoId: number;
	partId: string;
	slot: SelfVideoPreviewSlot;
	reviewVersion: number;
};

export type SelfVideoPreviewResponseDto = {
	success: boolean;
	code?: string;
	link?: string;
	expiresAt?: number;
	format?: "dash" | "mp4";
};

/**
 * 创作者单个分 P 的状态摘要
 */
export type SelfVideoPartStatusDto = SelfVideoPartReviewDto & {
	/** 分 P ID */
	id: number;
	/** 稳定的分 P ID。 */
	partId?: string;
	/** 视频分 P 标题 */
	videoPartTitle: string;
	/** 素材整体处理状态 */
	state: "uploading" | "queued" | "processing" | "failed" | "ready";
	/** 已就绪可播放的分辨率档位列表 */
	readyTiers: VideoTierName[];
	/** 各分辨率档位当前处理状态 */
	tiers?: Partial<Record<VideoTierName, VideoTierState>>;
};

/**
 * 创作者本人稿件状态列表中的单个稿件信息
 */
export type SelfVideoItemDto = SelfVideoReviewDto & {
	/** 视频 ID (KVID) */
	videoId: number;
	/** 视频标题 */
	title: string;
	/** 封面图链接 */
	image?: string;
	/** 视频上传的日期，时间戳格式 */
	uploadDate?: number;
	/** 视频播放量 */
	watchedCount?: number;
	/** 创作者 UID */
	uploaderId?: number;
	/** 视频时长（毫秒） */
	duration?: number;
	/** 视频描述 */
	description?: string;
	/** 是否待审核 */
	pendingReview: boolean;
	/** 稿件聚合状态 */
	publishStatus: SelfVideoPublishStatus;
	/** 是否仍有高清档位正在后台转码 */
	hdPending: boolean;
	/** 已完成基础档转码的分 P 数量 */
	readyPartCount: number;
	/** 总分 P 数量 */
	totalPartCount: number;
	/** 已就绪的分辨率档位列表 */
	readyTiers: VideoTierName[];
	/** 各分 P 状态摘要 */
	partStatuses: SelfVideoPartStatusDto[];
	/** 稿件已发布时仍处于待审核状态的新增分 P 数量 */
	pendingPartCount: number;
};

/**
 * 分页获取当前登录创作者稿件状态的请求载荷。
 */
export type GetSelfVideosRequestDto = {
	/** 分页查询。 */
	pagination: {
		/** 当前在第几页，从 1 开始。 */
		page: number;
		/** 一页显示多少条。 */
		pageSize: number;
	};
};

/**
 * 分页获取当前登录创作者稿件状态的请求响应。
 */
export type GetSelfVideosResponseDto = {
	/** 是否请求成功？ */
	success: boolean;
	/** 附加的文本消息。 */
	message?: string;
	/** 创作者名下的稿件总数（不受分页影响）。 */
	videosCount: number;
	/** 当前页的稿件列表。 */
	videos: SelfVideoItemDto[];
};

/**
 * 申请视频或封面素材上传凭证的请求响应
 */
export type VideoAssetUploadResponseDto = {
	/** 上传会话失效、超过未完成会话上限或视频存储连接超时时的错误码。 */
	code?: "upload_session_expired" | "upload_limit_exceeded" | "upload_storage_timeout";
	/** 续传时 R2 已收到的分片。 */
	uploadedParts?: VideoAssetUploadPartDto[];
	/** 是否成功获取上传方式 */
	success: boolean;
	/** 上传协议标识，视频分片为 r2，COS 图片为 cos。 */
	provider?: "r2" | "cos";
	/** 视频原片实际使用的对象存储。 */
	storageProvider?: "r2" | "cos";
	/** 失败原因 */
	message?: string;
	/** 投稿或续期时使用的素材标识 */
	assetId?: string;
	/** 续传时发现源文件已完成上传 */
	uploaded?: boolean;
	/** 已确认的 COS 对象版本 ID，仅封面使用 */
	versionId?: string;
	/** R2 上传代次 */
	uploadId?: string;
	/** R2 分片上传的标准分片字节数，最后一片可以更小 */
	partSize?: number;
	/** R2 分片上传的分片总数 */
	partCount?: number;
	/** R2 上传对象的 ETag */
	etag?: string;
	/** R2 原片对象大小 */
	size?: number;
	/** COS 地域，仅封面使用 */
	region?: string;
	/** COS 桶名，仅封面使用 */
	bucket?: string;
	/** 允许写入的唯一对象 */
	key?: string;
	/** 封面的公开 JPEG 地址 */
	image?: string;
	/** COS SDK 临时凭证，有效时间以秒为单位，仅封面使用 */
	authorization?: {
		TmpSecretId: string;
		TmpSecretKey: string;
		SecurityToken: string;
		StartTime: number;
		ExpiredTime: number;
	};
};

/**
 * R2 已上传分片的编号和 ETag
 */
export type VideoAssetUploadPartDto = {
	/** 从 1 开始的分片编号 */
	partNumber: number;
	/** R2 返回的分片 ETag */
	etag: string;
};

/**
 * 批量获取 R2 分片上传链接的结果
 */
export type VideoAssetUploadPartResponseDto = {
	/** 是否成功签发上传链接 */
	success: boolean;
	/** 失败原因 */
	message?: string;
	/** 从分片编号到短期上传地址的映射。 */
	uploadUrls?: Record<number, string>;
};

/**
 * 确认 R2 视频素材上传完成的请求参数
 */
export type CompleteR2VideoAssetRequestDto = {
	/** R2 视频上传代次 */
	uploadId: string;
	/** R2 客户端看到的对象大小 */
	size: number;
	/** 分片上传完成时回传的完整分片清单 */
	parts: VideoAssetUploadPartDto[];
};

/**
 * 确认 COS 封面素材上传完成的请求参数
 */
export type CompleteCosCoverAssetRequestDto = {
	/** COS 封面对象版本 ID */
	versionId: string;
};

/**
 * 确认 R2 视频或 COS 封面素材上传完成的请求参数
 */
export type CompleteVideoAssetRequestDto = CompleteR2VideoAssetRequestDto | CompleteCosCoverAssetRequestDto;

/**
 * 确认 COS 素材上传完成的响应
 */
export type CompleteVideoAssetResponseDto = {
	/** R2 视频上传确认是否发生可重试的服务端错误。 */
	code?: "upload_confirmation_retryable";
	/** 请求是否成功 */
	success: boolean;
	/** 附加的文本消息 */
	message: string;
	/** 素材版本是否已经生成转码任务 */
	queued?: boolean;
	/** 转码任务标识 */
	attempt?: string;
};

/**
 * 根据视频 ID (KVID) 检查视频是否存在的请求载荷
 */
export type CheckVideoExistRequestDto = {
	/** 视频 ID (KVID) */
	videoId: number;
};

/**
 * 根据视频 ID (KVID) 检查视频是否存在的请求响应
 */
export type CheckVideoExistResponseDto = {
	/** 是否请求成功 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 视频是否存在 */
	exist: boolean;
};

/**
 * 根据视频 ID (KVID) 检查视频是否被屏蔽的请求响应
 */
export type CheckVideoBlockedByKvidResponseDto = {
	/** 是否请求成功 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 是否屏蔽用户 */
	isBlocked?: boolean;
	/** 是否被其他用户屏蔽 */
	isBlockedByOther?: boolean;
	/** 是否被隐藏 */
	isHidden?: boolean;
};

/**
 * 从 UID 获取视频的请求参数
 */
export type GetVideoByUidRequestDto = {
	/** 用户的 UID */
	uid: number;
};

/**
 * 从 UID 获取视频的请求的响应结果
 */
export type GetVideoByUidResponseDto = ThumbVideoResponseDto & BlockState;

/**
 * 根据关键字搜索视频的请求参数
 */
export type SearchVideoByKeywordRequestDto = {
	keyword: string;
};

/**
 * 根据关键字搜索视频的响应结果
 */
export type SearchVideoByKeywordResponseDto = ThumbVideoResponseDto & {};

/**
 * 获取视频文件 TUS 上传端点请求参数
 */
export type GetVideoFileTusEndpointRequestDto = {
	/** 视频上传分片大小，Cloudflare 只支持 256KiB 的倍数，最小 5242880 子节，最大 209715200 子节，建议 52428800 子节 */
	uploadLength: number;
	/** 视频元数据 */
	uploadMetadata: string;
};

/**
 * 获取用于上传视频封面图的预签名 URL 的响应结果
 */
export type GetVideoCoverUploadSignedUrlResponseDto = {
	/** 请求是否成功，成功返回 true，否则返回 false */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 请求到的视频封面图上传预签名 URL 数据 */
	result?: {
		/** 预签名 URL */
		signedUrl: string;
		/** 文件名 */
		fileName: string;
	};
};

/**
 * 根据视频 TAG ID 搜索视频的请求载荷
 */
export type SearchVideoByVideoTagIdRequestDto = {
	/** TAG ID */
	tagId: UploadVideoRequestDto["videoTagList"][number]["tagId"][];
};

/**
 * 通过视频 TAG ID 获取视频的请求响应
 */
export type SearchVideoByVideoTagIdResponseDto = ThumbVideoResponseDto & {};

/**
 * 删除一个视频的请求响应
 */
export type DeleteVideoResponseDto = {
	/** 请求是否成功，成功返回 true，否则返回 false */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 创作者删除失败的原因。 */
	code?: string;
};

export type VideoVoteResponseDto = {
	success: boolean;
	message?: string;
	videoUpvoteCount?: number;
	videoDownvoteCount?: number;
};
