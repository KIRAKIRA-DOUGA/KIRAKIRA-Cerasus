type UserRelationship = {
	uid?: number;
	viewer?: number;
	isFollowing?: boolean;
	isBlockedByOther?: boolean;
};

/**
 * 主页和视频页共用的关注关系。公开首屏不推断关注状态，站内跳转复用当前会话查到的结果。
 * @param initial - 目标用户及发起原请求时的浏览者和查询结果。
 * @param type - 被屏蔽时显示的错误页面类型。
 * @returns 当前会话的关注和屏蔽状态。
 */
export function useUserRelationship(initial: () => UserRelationship | undefined, type: "user" | "video") {
	const self = useSelfUserInfoStore();
	const { t } = useI18n();
	const isFollowing = ref<boolean | null>(null);
	const isBlockedByOther = ref(false);

	watch([initial, () => self.userInfo.uid, () => self.isSessionChecked], async ([info, viewer, checked], _, onCleanup) => {
		isFollowing.value = checked && viewer === undefined ? false : null;
		isBlockedByOther.value = !!info?.isBlockedByOther;
		if (viewer === undefined || info?.uid === undefined || info.uid === viewer) return;
		if (info.viewer === viewer) {
			isFollowing.value = info.isFollowing ?? null;
			return;
		}

		// 会话或目标变化后丢弃旧结果。只补查用户关系，不能重复请求会写入观看记录的视频详情。
		let stale = false;
		onCleanup(() => stale = true);
		try {
			const response = await api.user.getUserInfo({ uid: info.uid });
			if (stale) return;
			if (response.isBlocked) {
				showError({ status: 404, data: { type } });
				return;
			}
			if (response.success) {
				isFollowing.value = response.result?.isFollowing ?? null;
				isBlockedByOther.value = response.isBlockedByOther;
			}
		} catch {
			if (!stale) useToast(t("toast.failed_to_fetch_user_info"), "error");
		}
	}, { immediate: true });

	return { isFollowing, isBlockedByOther };
}
