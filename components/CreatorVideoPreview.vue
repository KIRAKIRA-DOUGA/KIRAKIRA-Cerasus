<docs>
	### 创作者视频预览

	使用创作者预览接口签发和更新当前分 P 的素材链接。
</docs>

<script setup lang="ts">
	import type { PlaybackEngine, PlaybackSourceFormat } from "helpers/player";
	import { createPlaybackEngine, getPlaybackEngineKind, getPlaybackErrorReason, isDashPlaybackSource, isRecoverablePlaybackError } from "helpers/player";
	import type { SelfVideoPreviewRequestDto } from "../composables/api/Video/VideoControllerDto";

	const props = defineProps<{ request: SelfVideoPreviewRequestDto }>();
	const { t } = useI18n();
	const video = ref<HTMLVideoElement>();
	const canvas = ref<HTMLCanvasElement>();
	const canvasKey = ref(0);
	const engine = shallowRef<PlaybackEngine>();
	const loading = ref(true);
	const errorMessage = ref("");
	const paused = ref(true);
	const position = ref(0);
	const duration = ref(0);
	const controller = new AbortController();
	let refreshTimer: ReturnType<typeof setTimeout> | undefined;
	let refreshing = false;
	let retriedNetworkError = false;
	let isDash = false;
	let detachEngineListeners: (() => void) | undefined;

	async function getEngine(link: string, format?: PlaybackSourceFormat) {
		if (engine.value && engine.value.kind === await getPlaybackEngineKind(link, format)) return engine.value;
		await disposeEngine();
		canvasKey.value++;
		await nextTick();
		if (controller.signal.aborted || !video.value || !canvas.value) return;
		const instance = await createPlaybackEngine({ video: video.value, canvas: canvas.value }, { autoQuality: true }, link, format);
		if (controller.signal.aborted) {
			await instance.destroy();
			return;
		}
		const media = instance.media;
		const updateMedia = () => {
			paused.value = media.paused;
			position.value = media.currentTime;
			duration.value = Number.isFinite(media.duration) ? media.duration : 0;
		};
		const events = ["loadedmetadata", "durationchange", "play", "pause", "timeupdate", "seeked", "ended"];
		for (const event of events) media.addEventListener(event, updateMedia);
		const unsubscribe = instance.on("error", error => {
			if (controller.signal.aborted || refreshing) return;
			if (instance.isForbiddenError(error) && !retriedNetworkError) {
				retriedNetworkError = true;
				void loadPreview(true);
			} else if (!isRecoverablePlaybackError(error)) setPlaybackError(error);
		});
		detachEngineListeners = () => {
			unsubscribe();
			for (const event of events) media.removeEventListener(event, updateMedia);
		};
		engine.value = instance;
		return instance;
	}

	async function disposeEngine() {
		detachEngineListeners?.();
		detachEngineListeners = undefined;
		const instance = engine.value;
		engine.value = undefined;
		await instance?.destroy();
	}

	function setPlaybackError(error: unknown) {
		clearTimeout(refreshTimer);
		engine.value?.media.pause();
		const reason = getPlaybackErrorReason(error);
		switch (reason) {
			case "unsupported": errorMessage.value = t(isDash ? "player.error.unsupportedAv1" : "player.error.unsupported"); break;
			case "forbidden": errorMessage.value = t("player.error.forbidden"); break;
			case "reclaimed": errorMessage.value = t("player.error.reclaimed"); break;
			default: errorMessage.value = t("video_review.preview_failed");
		}
	}

	/**
	 * 获取并加载当前素材的预览，在续签时保留播放位置。
	 * @param restore - 是否恢复之前的播放状态？
	 */
	async function loadPreview(restore = false) {
		if (!video.value || refreshing || controller.signal.aborted) return;
		refreshing = true;
		clearTimeout(refreshTimer);
		const media = engine.value?.media;
		const time = restore ? media?.currentTime ?? 0 : 0;
		const shouldResume = restore && media && !media.paused;
		const rate = media?.playbackRate ?? 1;
		let retryAfterLoad = false;

		try {
			const { success, link, expiresAt, format, code } = await api.video.previewSelfVideo(props.request, controller.signal);
			if (controller.signal.aborted) return;
			if (!success || !link) {
				media?.pause();
				errorMessage.value = t(code === "VERSION_CONFLICT" || code === "VIDEO_LOCKED" || code === "VIDEO_DELETED" ?
					"video_review.preview_changed" : "video_review.preview_failed");
				return;
			}

			isDash = isDashPlaybackSource(link, format);
			const instance = await getEngine(link, format);
			if (!instance || controller.signal.aborted) return;
			await instance.load(link, time);
			if (controller.signal.aborted) return;
			instance.media.playbackRate = rate;
			if (shouldResume && instance.media.paused) await instance.media.play();
			retriedNetworkError = false;
			errorMessage.value = "";

			if (expiresAt) {
				const expiresInMs = (expiresAt < 1e12 ? expiresAt * 1000 : expiresAt) - Date.now();
				if (expiresInMs > 0)
					refreshTimer = setTimeout(() => loadPreview(true), Math.max(1000, expiresInMs - 30_000));
			}
		} catch (error) {
			if (controller.signal.aborted) return;
			if (engine.value?.isForbiddenError(error) && !retriedNetworkError) {
				retriedNetworkError = true;
				retryAfterLoad = true;
			} else setPlaybackError(error);
		} finally {
			refreshing = false;
			if (retryAfterLoad) void loadPreview(true);
			else loading.value = false;
		}
	}

	function togglePlayback() {
		const media = engine.value?.media;
		if (!media) return;
		if (media.paused) void media.play().catch(setPlaybackError);
		else media.pause();
	}

	function seek(event: Event) {
		if (engine.value && event.target instanceof HTMLInputElement)
			engine.value.media.currentTime = event.target.valueAsNumber;
	}

	onMounted(() => loadPreview());
	onBeforeUnmount(() => {
		controller.abort();
		clearTimeout(refreshTimer);
		void disposeEngine();
	});
</script>

<template>
	<div class="preview">
		<p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
		<ProgressRing v-else-if="loading" />
		<video v-show="!loading && !errorMessage && engine?.kind === 'shaka'" ref="video" crossorigin="anonymous" controls playsinline></video>
		<canvas v-show="!loading && !errorMessage && engine?.kind === 'soft'" ref="canvas" :key="canvasKey"></canvas>
		<div v-if="!loading && !errorMessage && engine?.kind === 'soft'" class="controls">
			<Button @click="togglePlayback">{{ paused ? t("play") : t("pause") }}</Button>
			<input
				type="range"
				:min="0"
				:max="duration"
				step="any"
				:value="position"
				:disabled="!duration"
				:aria-label="t('player.seek')"
				@input="seek"
			/>
		</div>
	</div>
</template>

<style scoped lang="scss">
	.preview {
		display: grid;
		gap: 12px;
		justify-items: center;
		width: min(76dvw, 740px);
		min-height: 48px;

		video,
		canvas {
			@include round-small;

			width: 100%;
			max-height: 70dvh;
		}

		.controls {
			display: flex;
			gap: 12px;
			width: 100%;

			input {
				flex: 1;
			}
		}
	}
</style>
