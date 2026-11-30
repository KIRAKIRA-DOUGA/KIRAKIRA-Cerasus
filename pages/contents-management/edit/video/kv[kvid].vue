<script setup lang="ts">
	const route = useRoute();
	const kvid = +route.params.kvid;
</script>

<template>
	<div class="container">
		<UploadEditor isEditing :kvid />
	</div>
</template>
