<docs>
	# 关注/取消关注按钮
</docs>

<script setup lang="ts">
	const props = defineProps<{
		/** 用户 UID。 */
		uid: number;
		/** 是否已关注？关系未知时为 null。 */
		isFollowing: boolean | null;
	}>();

	const { t } = useI18n();
	const self = useSelfUserInfoStore();
	const isFollowing = ref(props.isFollowing);
	const isTogglingFollow = ref(false);
	const unfollowMenu = ref<FlyoutModel>();

	// 路由复用组件时，旧用户的菜单和在途操作都不应影响新目标。
	let revision = 0;
	watch([() => props.uid, () => props.isFollowing, () => self.userInfo.uid], () => {
		revision++;
		isFollowing.value = props.isFollowing;
		isTogglingFollow.value = false;
		unfollowMenu.value = undefined;
	});

	function onFollowButtonClick(e: MouseEvent) {
		if (!self.isLoggedIn) {
			useEvent("app:requestLogin");
			return;
		}
		if (isFollowing.value)
			unfollowMenu.value = [e, "y"];
		else
			setFollowing(true);
	}

	/**
	 * 更新关注关系。
	 * @param following - 是否要关注该用户？
	 */
	async function setFollowing(following: boolean) {
		if (isFollowing.value === null || isTogglingFollow.value || !self.isLoggedIn || props.uid === self.userInfo.uid) return;
		const current = revision;
		isTogglingFollow.value = true;
		try {
			const result = following ?
				await api.feed.followingUploader({ followingUid: props.uid }) :
				await api.feed.unfollowingUploader({ unfollowingUid: props.uid });
			if (current !== revision) return;
			if (result.success)
				isFollowing.value = following;
			else
				useToast(t("toast.something_went_wrong"), "error", 5000);
		} catch {
			if (current === revision) useToast(t("toast.something_went_wrong"), "error", 5000);
		} finally {
			if (current === revision) isTogglingFollow.value = false;
		}
	}
</script>

<template>
	<Button
		class="follow-button"
		:icon="isFollowing === null ? undefined : isFollowing ? 'check' : 'add'"
		:disabled="isFollowing === null || isTogglingFollow"
		:aria-busy="isFollowing === null || isTogglingFollow"
		:loading="isTogglingFollow"
		@click="onFollowButtonClick"
	>
		{{ isFollowing === null ? "…" : isFollowing ? $t("following") : $t("follow_verb") }}
		<Menu v-model="unfollowMenu">
			<MenuItem icon="close" @click="setFollowing(false)">{{ $t("unfollow_verb") }}</MenuItem>
		</Menu>
	</Button>
</template>

<style scoped lang="scss">
	.follow-button:deep(.button-content) {
		min-width: 8em;
	}
</style>
