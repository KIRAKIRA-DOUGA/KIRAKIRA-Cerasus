/**
 * 设置或取消视频赞踩的请求参数
 */
export type VideoVoteRequestDto = {
	/** KVID 视频 ID */
	videoId: number;
};

/** 视频和评论共用的赞踩方向。 */
export type VoteDirection = "upvote" | "downvote";

/** 视频和评论的赞踩操作结果。 */
export type VoteResponseDto = {
	/** 操作成功。 */
	success: true;
	/** 操作后本人的赞踩方向，未选中时为 null。 */
	currentDirection: VoteDirection | null;
	/** 是否重复选择了相同方向？仅在重复点赞或点踩时返回 true。 */
	alreadySelected?: boolean;
	/** 提示信息。 */
	message?: string;
} | {
	/** 操作失败。 */
	success: false;
	/** 失败原因。 */
	message?: string;
};

/** 为视频点赞或取消点赞的响应结果。 */
export type VideoUpvoteResponseDto = VoteResponseDto & {
	/** 视频点赞数 */
	videoUpvoteCount?: number;
};

/** 为视频点踩或取消点踩的响应结果。 */
export type VideoDownvoteResponseDto = VoteResponseDto & {
	/** 视频点踩数 */
	videoDownvoteCount?: number;
};
