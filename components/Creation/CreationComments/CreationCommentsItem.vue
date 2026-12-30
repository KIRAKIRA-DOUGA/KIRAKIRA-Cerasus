<script setup lang="ts">
	import type { InitialVote } from "composables/vote";

	const props = withDefaults(defineProps<{
		/** 评论所在的视频的 ID */
		videoId: number;
		/** 评论发布者头像网址。 */
		avatar?: string;
		/** 评论发布者昵称。 */
		nickname?: string;
		/** 评论发布者用户名。 */
		username?: string;
		/** 评论发布者角色 */
		roles?: string[];
		/** 评论序号。 */
		index?: number; // 我不赞成在序号前导 0，因为你怎敢假定评论数在绝大多数情况下小于或等于两位数？
		/** 评论发布日期。 */
		date?: Date;
		/** 用户 UID。 */
		uid: number;
		/** 是否由当前登录用户发表 */
		isSelf: boolean;
		/** 评论的业务唯一标识 */
		commentRoute: string;
		/** 加载评论时的赞踩状态。 */
		initialVote: InitialVote;
	}>(), {
		avatar: undefined,
		username: "匿名",
		index: undefined,
		date: () => new Date(),
		uid: undefined,
	});

	const { t } = useI18n();

	const menu = ref<FlyoutModel>();
	/** 是否已置顶？ */
	const pinned = defineModel("pinned", { default: false });
	const unpinnedCaption = computed(() => pinned.value ? "unpin" : "pin");

	const userSelfInfoStore = useSelfUserInfoStore();
	const isAdmin = computed(() => userSelfInfoStore.userInfo.roles?.includes("administrator")); // 用户是否是管理员

	const pendingVotes = inject(pendingCommentVotesKey);
	const vote: ReturnType<typeof useVote> = pendingVotes?.get(props.commentRoute) ?? useVote(props.initialVote, async (direction, active) => {
		const { videoId, commentRoute } = props;
		if (!commentRoute || !Number.isSafeInteger(videoId) || videoId < 1)
			throw new Error("评论路由或视频 ID 无效");

		const request = { videoId, commentRoute };
		pendingVotes?.set(commentRoute, vote);
		try {
			if (direction === "upvote")
				return await (active ? api.videoComment.emitVideoCommentUpvote(request) : api.videoComment.cancelVideoCommentUpvote(request));
			return await (active ? api.videoComment.emitVideoCommentDownvote(request) : api.videoComment.cancelVideoCommentDownvote(request));
		} finally {
			pendingVotes?.delete(commentRoute);
		}
	});

	/**
	 * 删除自己的评论
	 * @param commentRoute - 评论的路由
	 * @param videoId - KVID 视频 ID
	 */
	async function deleteSelfComment(commentRoute?: string, videoId?: number) {
		if (!commentRoute || !videoId) return;
		const deleteSelfVideoCommentRequest: DeleteSelfVideoCommentRequestDto = {
			videoId,
			commentRoute,
		};
		const deleteVideoResult = await api.videoComment.deleteSelfVideoComment(deleteSelfVideoCommentRequest);
		if (deleteVideoResult.success) {
			useToast(t("toast.comment_delete_success"), "success", 5000);
			useEvent("videoComment:deleteVideoComment", commentRoute);
		} else
			useToast(t("toast.something_went_wrong"), "error", 5000);
			// TODO: 性能问题
	}

	/**
	 * 管理员删除评论
	 * @param commentRoute - 评论的路由
	 * @param videoId - KVID 视频 ID
	 */
	async function adminDeleteVideoComment(commentRoute?: string, videoId?: number) {
		if (!commentRoute || !videoId) return;
		const adminDeleteVideoCommentRequest: AdminDeleteVideoCommentRequestDto = {
			videoId,
			commentRoute,
		};
		const deleteVideoResult = await api.videoComment.adminDeleteVideoComment(adminDeleteVideoCommentRequest);
		if (deleteVideoResult.success) {
			useToast(t("toast.comment_delete_success"), "success", 5000);
			useEvent("videoComment:deleteVideoComment", commentRoute);
		} else
			useToast(t("toast.something_went_wrong"), "error", 5000);
			// TODO: 性能问题
	}
</script>

<template>
	<Comp>
		<UserContent
			:avatar
			:uid
			:nickname
			:username
			:date
			:index
			:pinned
		>
			<div class="comments">
				<slot />
			</div>

			<template #footerLeft>
				<div class="votes">
					<SoftButton v-tooltip:bottom="$t('upvote')" icon="arrow_up" :active="vote.selected === 'upvote'" @click="vote.toggle('upvote')" />
					<NumberFlow :value="vote.upvotes - vote.downvotes" />
					<SoftButton v-tooltip:bottom="$t('downvote')" icon="arrow_down" :active="vote.selected === 'downvote'" @click="vote.toggle('downvote')" />
				</div>
			</template>

			<template #footerRight>
				<SoftButton v-tooltip:bottom="$t('reply')" icon="reply" />
				<SoftButton v-tooltip:bottom="$t('more')" icon="more_vert" @click="e => menu = [e, 'y']" />
				<Menu v-model="menu">
					<MenuItem v-if="isSelf" icon="delete" @click="deleteSelfComment(commentRoute, videoId)">{{ $t("delete") }}</MenuItem>
					<MenuItem v-if="isAdmin" icon="delete" @click="adminDeleteVideoComment(commentRoute, videoId)">{{ $t("delete") }}{{ $t("admin_operation_suffix") }}</MenuItem>
					<MenuItem :icon="unpinnedCaption" @click="pinned = !pinned">{{ $t(unpinnedCaption) }}</MenuItem>
					<hr />
					<MenuItem icon="flag">{{ $t("report") }}</MenuItem>
				</Menu>
			</template>
		</UserContent>
	</Comp>
</template>

<style scoped lang="scss">
	:comp {
		position: relative;
		padding: 16px 0;

		// &:not(:last-child) {
		// 	border-bottom: 1px solid c(divider, 10%);
		// }

		.content {
			width: 100%;

			> :not(:last-child) {
				margin-bottom: 8px;
			}
		}
	}

	.user-content {
		width: 100%;
	}

	.comments {
		text-align: justify;

		&,
		:deep(*) {
			user-select: text;
		}
	}

	.footer {
		> * {
			display: flex;
			flex-shrink: 0;
			flex-wrap: wrap;
			gap: 20px;
		}

		.right {
			margin-left: auto;
		}

		.votes {
			display: flex;
			gap: 4px;
			align-items: center;
			margin-left: -8px;
		}
	}
</style>
