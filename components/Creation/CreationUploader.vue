<script setup lang="ts">
	const props = defineProps<{
		/** 头像网址。 */
		avatar?: string;
		/** 昵称。 */
		nickname: string;
		/** 用户名。 */
		username: string;
		/** 角色。 */
		roles?: string[];
		/** 粉丝数。 */
		followers: number;
		/** 是否已关注？关系未知时为 null。 */
		isFollowing: boolean | null;
		/** 用户 UID。 */
		uid: number;
	}>();
	const self = useSelfUserInfoStore();
	const showFollow = computed(() => (self.isSessionChecked || !!self.displayUser) && self.displayUser?.uid !== props.uid);
</script>

<template>
	<Comp>
		<UserContent
			:avatar
			:nickname
			:username
			:followers
			:uid
			center
		>
			<template #description>
				{{ followers }} {{ $t("follower", followers) }}
			</template>
		</UserContent>
		<FollowButton v-if="showFollow" :uid :isFollowing />
	</Comp>
</template>

<style scoped lang="scss">
	:comp {
		display: flex;
		gap: 12px;
		align-items: center;

		> :not(.user-content) {
			flex-shrink: 0;
		}

		.user-content {
			width: 100%;
		}
	}
</style>
