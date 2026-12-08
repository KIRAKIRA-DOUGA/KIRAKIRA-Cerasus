<docs>
	### 创作者视频预览

	使用创作者预览接口签发和更新当前分 P 的素材链接。
</docs>

<script setup lang="ts">
	import type shaka from "shaka-player";
	import type { SelfVideoPreviewRequestDto } from "../composables/api/Video/VideoControllerDto";

	const props = defineProps<{ request: SelfVideoPreviewRequestDto }>();
	const { t } = useI18n();
	const video = ref<HTMLVideoElement>();
	const loading = ref(true);
	const errorMessage = ref("");
	const controller = new AbortController();
	let player: shaka.Player | undefined;
	let refreshTimer: ReturnType<typeof setTimeout> | undefined;
	let refreshing = false;
	let retriedNetworkError = false;
	let badHttpStatus: number | undefined;

	/**
	 * 获取并加载当前素材的预览，在续签时保留播放位置。
	 * @param restore - 是否恢复之前的播放状态？
	 */
	async function loadPreview(restore = false) {
		const element = video.value;
		if (!element || refreshing || controller.signal.aborted) return;
		refreshing = true;
		clearTimeout(refreshTimer);
		const time = restore ? element.currentTime : 0;
		const shouldResume = restore && !element.paused;
		const rate = element.playbackRate;

		try {
			const { success, link, expiresAt, format, code } = await api.video.previewSelfVideo(props.request, controller.signal);
			if (controller.signal.aborted) return;
			if (!success || !link) {
				element.pause();
				errorMessage.value = t(code === "VERSION_CONFLICT" || code === "VIDEO_LOCKED" || code === "VIDEO_DELETED" ?
					"video_review.preview_changed" : "video_review.preview_failed");
				return;
			}

			const useDash = format === "dash" || format === undefined && /(?:\.mpd|\/manifest)(?:[?#]|$)/i.test(link);
			if (useDash) {
				if (!player) {
					const shaka = (await import("shaka-player")).default;
					if (controller.signal.aborted) return;
					shaka.polyfill.installAll();
					badHttpStatus = shaka.util.Error.Code.BAD_HTTP_STATUS;
					player = new shaka.Player();
					await player.attach(element);
					if (controller.signal.aborted) return;
					player.addEventListener("error", onDashError);
				}
				await player.load(link, time);
			} else {
				element.src = link;
				if (time > 0) element.currentTime = time;
			}
			if (controller.signal.aborted) return;
			element.playbackRate = rate;
			if (shouldResume) await element.play().catch(() => undefined);

			if (expiresAt) {
				const expiresInMs = (expiresAt < 1e12 ? expiresAt * 1000 : expiresAt) - Date.now();
				if (expiresInMs > 0)
					refreshTimer = setTimeout(() => loadPreview(true), Math.max(1000, expiresInMs - 30_000));
			}
		} catch {
			if (controller.signal.aborted) return;
			element.pause();
			errorMessage.value = t("video_review.preview_failed");
		} finally {
			refreshing = false;
			loading.value = false;
		}
	}

	/**
	 * 处理到期前收到的 DASH 链接拒绝。
	 * @param event - Shaka 播放错误事件。
	 */
	function onDashError(event: Event) {
		const { detail } = event as CustomEvent<{ code?: number; data?: unknown[] }>;
		if (detail?.code === badHttpStatus && detail?.data?.[1] === 403 && !retriedNetworkError) {
			retriedNetworkError = true;
			void loadPreview(true);
		} else if (!refreshing)
			errorMessage.value = t("video_review.preview_failed");
	}

	onMounted(() => loadPreview());
	onBeforeUnmount(() => {
		controller.abort();
		clearTimeout(refreshTimer);
		video.value?.pause();
		void player?.destroy();
	});
</script>

<template>
	<div class="preview">
		<p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
		<ProgressRing v-else-if="loading" />
		<video v-show="!loading && !errorMessage" ref="video" controls playsinline @error="!player && (errorMessage = t('video_review.preview_failed'))"></video>
	</div>
</template>

<style scoped lang="scss">
	.preview {
		display: grid;
		gap: 12px;
		justify-items: center;
		width: min(76dvw, 740px);
		min-height: 48px;

		video {
			@include round-small;

			width: 100%;
			max-height: 70dvh;
		}
	}
</style>
