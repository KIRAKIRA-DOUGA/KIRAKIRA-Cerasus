<script setup lang="ts">
	const route = useRoute();
	const kvid = computed(() => Number(route.params.kvid));
</script>

<template>
	<div class="container">
		<UploadEditor :key="kvid" isEditing :kvid />
	</div>
</template>
