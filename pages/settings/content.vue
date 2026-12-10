<script setup lang="ts">
	definePageMeta({
		middleware: [
			() => {
				const selfUserInfoStore = useSelfUserInfoStore();
				if (!selfUserInfoStore.userInfo.roles?.includes("administrator"))
					return navigate("/settings/appearance");
			},
		],
	});
</script>

<template>
	<InfoBar>{{ $t("video_review.moderation_moved") }}</InfoBar>
</template>
