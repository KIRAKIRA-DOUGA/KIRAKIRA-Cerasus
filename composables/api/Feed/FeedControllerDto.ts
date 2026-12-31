// marker.ts
const ONLY_IN_TS_FILE = Symbol("ONLY_IN_TS_FILE"); // WARN: DO NOT RENAME THIS FILE AS `*.d.ts`
void ONLY_IN_TS_FILE;

/** 关注的类型 */
export enum FOLLOWING_TYPE {
	/** 通过视频页面或者用户页面等页面的关注按钮正常关注 */
	normal = "normal",
	/** 自动关注 */ // MEME: really?
	auto = "auto",
	/** 通过活动页面关注 */
	event = "event",
	/** 通过活动页面自动批量关注 */
	eventAutoBatch = "eventAutoBatch",
}

/**
 * 用户关注一个创作者的请求载荷
 */
export type FollowingUploaderRequestDto = {
	/** 被关注者 UID */
	followingUid: number;
};

/**
 * 用户关注一个创作者的请求响应
 */
export type FollowingUploaderResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
};

/**
 * 用户取消关注一个创作者的请求载荷
 */
export type UnfollowingUploaderRequestDto = {
	/** 取消关注者 UID */
	unfollowingUid: number;
};

/**
 * 用户取消关注一个创作者的请求响应
 */
export type UnfollowingUploaderResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
};

/**
 * 动态分组
 */
export type FeedGroup = {
	/** 动态分组的 UUID - 非空 */
	feedGroupUuid: string;
	/** 动态分组的名称 - 非空 */
	feedGroupName: string;
	/** 动态分组创建者的公开 UID - 非空 */
	feedGroupCreatorUid: number;
	/** 动态分组中成员的公开 UID - 非空 */
	uidList: number[];
	/** 动态分组的官方封面图片 ID */
	customCover?: string;
	/** 系统专用字段-最后编辑时间 - 非空 */
	editDateTime: number;
	/** 系统专用字段-创建时间 - 非空 */
	createDateTime: number;
};

/**
 * 创建动态分组的请求载荷
 */
export type CreateFeedGroupRequestDto = {
	/** 动态分组的名字 */
	feedGroupName: string;
	/** 创建动态分组时包含 UID 列表 */
	withUidList?: number[];
};

/**
 * 创建动态分组的请求响应
 */
export type CreateFeedGroupResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 创建成功后的动态分组 UUID，可用于更新封面 */
	feedGroupUuid?: string;
	/** 一次添加了太多 UID */
	tooManyUidInOnce: boolean;
	/** 附加的文本消息 */
	message?: string;
};

/**
 * 向某一个动态分组中添加 UID 的请求载荷
 */
export type AddNewUid2FeedGroupRequestDto = {
	/** 动态分组的 UUID */
	feedGroupUuid: string;
	/** 要新增的 UID 列表 */
	uidList: number[];
};

/**
 * 向某一个动态分组中添加 UID 的请求响应
 */
export type AddNewUid2FeedGroupResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 一次添加了太多 UID */
	tooManyUidInOnce: boolean;
	/** 动态分组中有太多 UID */
	isOverload: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 如果修改成功，返回动态分组 */
	feedGroupResult?: FeedGroup;
};

/**
 * 从一个动态分组中移除 UID 的请求载荷
 */
export type RemoveUidFromFeedGroupRequestDto = {
	/** 动态分组的 UUID */
	feedGroupUuid: string;
	/** 要移除的 UID 列表 */
	uidList: number[];
};

/**
 * 从一个动态分组中移除 UID 的请求响应
 */
export type RemoveUidFromFeedGroupResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 一次添加了太多 UID */
	tooManyUidInOnce: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 如果修改成功，返回动态分组 */
	feedGroupResult?: FeedGroup;
};

/**
 * 删除动态分组的请求载荷
 */
export type DeleteFeedGroupRequestDto = {
	/** 要删除动态分组的 UUID */
	feedGroupUuid: string;
};

/**
 * 删除动态分组的请求响应
 */
export type DeleteFeedGroupResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
};

/**
 * 获取用于上传动态分组封面图的预签名 URL 的请求响应
 */
export type GetFeedGroupCoverUploadSignedUrlResponseDto = {
	/** 请求是否成功，成功返回 true，否则返回 false */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 动态分组封面图的上传信息 */
	result?: {
		/** 预签名 URL */
		signedUrl: string;
		/** 官方封面图片 ID，上传完成后作为 coverImageId 提交 */
		fileName: string;
	};
};

/** 更新动态分组封面的请求载荷 */
export type UpdateFeedGroupCoverRequestDto = {
	/** 要更新封面的动态分组 UUID */
	feedGroupUuid: string;
	/** 官方上传接口返回的封面图片 ID（fileName）。传空字符串恢复默认封面 */
	coverImageId: string;
};

/** 更新动态分组封面的请求响应 */
export type UpdateFeedGroupCoverResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
};

/**
 * 更新已有动态分组信息的请求载荷
 */
export type CreateOrEditFeedGroupInfoRequestDto = {
	/** 要更新的动态分组的 UUID */
	feedGroupUuid: string;
	/** 动态分组的名字 */
	feedGroupName: string;
};

/***
 * 创建或更新动态分组信息的请求响应
 */
export type CreateOrEditFeedGroupInfoResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 如果成功，返回动态分组 */
	feedGroupResult?: FeedGroup;
};

/**
 * 管理员删除动态分组的请求载荷
 */
export type AdministratorDeleteFeedGroupRequestDto = {
	/** 动态分组的 UUID */
	feedGroupUuid: string;
};

/**
 * 管理员删除动态分组的请求响应
 */
export type AdministratorDeleteFeedGroupResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
};

/**
 * 获取动态分组的请求响应
 */
export type GetFeedGroupListResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 结果 */
	result?: FeedGroup[];
};

/**
 * 获取动态内容的请求载荷
 */
export type GetFeedContentRequestDto = {
	feedGroupUuid?: string;
	/** 分页查询 */
	pagination: {
		/** 当前在第几页 */
		page: number;
		/** 一页显示多少条 */
		pageSize: number;
	};
};

/** 动态中的视频信息。 */
type FeedVideo = {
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
	/** 视频时长，单位 ms */
	duration?: number;
	/** 视频描述 */
	description?: string;
	/** 是否被屏蔽 */
	isBlockedByOther?: boolean;
};

/**
 * 获取动态内容的请求响应
 */
export type GetFeedContentResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 用户是否没有关注其他用户，或者动态分组中没有用户 */
	isLonely: false | {
		/** 没有关注其他用户 */
		noFollowing: boolean;
	} | {
		/** 动态分组中没有用户 */
		noUserInFeedGroup: boolean;
	};
	/** 请求结果 */
	result?: {
		/** 内容数量 */
		count: number;
		/** 内容 */
		content: FeedVideo[];
	};
};

/**
 * 获取用户关注数和粉丝数的请求载荷
 */
export type GetFollowStatsRequestDto = {
	/** 目标用户的 UID */
	targetUid: number;
};

/**
 * 获取用户关注数和粉丝数的请求响应
 */
export type GetFollowStatsResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 关注数 */
	followingCount?: number;
	/** 粉丝数 */
	followerCount?: number;
};

/**
 * 用户信息（用于关注/粉丝列表）
 */
export type UserInfoForFollowList = {
	/** 用户 UID */
	uid: number;
	/** 用户名 */
	username?: string;
	/** 用户昵称 */
	userNickname?: string;
	/** 用户头像 */
	avatar?: string;
	/** 关注时间（仅用于关注列表） */
	followingCreateTime?: number;
	/** 是否已关注该用户（仅用于粉丝列表，表示当前查看者是否关注了该粉丝） */
	isFollowing?: boolean;
};

/**
 * 获取用户关注或粉丝列表的请求载荷
 */
export type GetFollowListRequestDto = {
	/** 目标用户的 UID */
	targetUid: number;
	/** 分页查询 */
	pagination: {
		/** 当前在第几页 */
		page: number;
		/** 一页显示多少条 */
		pageSize: number;
	};
};

/**
 * 获取用户关注或粉丝列表的请求响应
 */
export type GetFollowListResponseDto = {
	/** 执行结果 */
	success: boolean;
	/** 附加的文本消息 */
	message?: string;
	/** 总数 */
	totalCount?: number;
	/** 结果列表 */
	result?: UserInfoForFollowList[];
};
