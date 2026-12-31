import type { InjectionKey } from "vue";
import type { VoteDirection, VoteResponseDto } from "./api/Video/VideoVoteControllerDto";

export interface InitialVote {
	upvoteCount: number;
	downvoteCount: number;
	isUpvote: boolean;
	isDownvote: boolean;
}

/** 仅在同一视频页内保留仍在等待服务器响应的评论赞踩。 */
export const pendingCommentVotesKey: InjectionKey<Map<string, ReturnType<typeof useVote>>> = Symbol("pendingCommentVotes");

/**
 * 视频和评论的赞踩按钮立即响应点击。同一目标一次只提交一个请求，等待期间只保留最后一次选择。
 * @param initial - 载入时的赞踩数量和本人的选中状态。
 * @param submit - 提交指定方向的赞踩或取消操作，返回服务器确认的方向和重复选择标记。
 * @returns 当前选中方向、显示数量和点击处理函数。
 */
export function useVote(initial: InitialVote, submit: (direction: VoteDirection, active: boolean) => Promise<VoteResponseDto>) {
	const { t } = useI18n();
	const self = useSelfUserInfoStore();
	const selected = ref<VoteDirection | undefined>(initial.isUpvote ? "upvote" : initial.isDownvote ? "downvote" : undefined);
	let confirmed = selected.value;
	let saving = false;

	// 切换方向和回滚都只需改变选中状态，数量随之更新。
	const upvotes = computed(() => Math.max(0, initial.upvoteCount + Number(selected.value === "upvote") - Number(initial.isUpvote)));
	const downvotes = computed(() => Math.max(0, initial.downvoteCount + Number(selected.value === "downvote") - Number(initial.isDownvote)));

	async function toggle(direction: VoteDirection) {
		if (!self.isLoggedIn) {
			useEvent("app:requestLogin");
			return;
		}

		selected.value = selected.value === direction ? undefined : direction;
		if (saving) return;
		saving = true;
		try {
			while (selected.value !== confirmed) {
				const target = selected.value;
				const action = target ?? confirmed;
				if (!action) break;

				try {
					const result = await submit(action, target !== undefined);
					if (!result.success) throw new Error("赞踩请求未成功");
					// 另一页面可能已经改选。同步服务器保留的方向，避免循环再次取消它。
					confirmed = result.currentDirection ?? undefined;
					if (selected.value === target) {
						selected.value = confirmed;
						if (result.alreadySelected && result.message)
							useToast(result.message, "info");
					}
				} catch (error) {
					// 用户已经改选时继续提交最新选择，旧请求的失败不能覆盖新操作。
					if (selected.value === target) {
						selected.value = confirmed;
						useToast(t("toast.something_went_wrong"), "error");
					}
					console.error("ERROR", "提交赞踩失败", error);
				}
			}
		} finally {
			saving = false;
		}
	}

	return reactive({ selected, upvotes, downvotes, toggle });
}
