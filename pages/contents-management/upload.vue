<script setup lang="ts">
	import type { ContentsManagementVideoStatus } from "components/ContentsManagementVideoCard.vue";
	import { getUploadTarget } from "composables/api/Video/CosUpload";

	definePageMeta({
		layout: {
			props: {
				appBarTitle: "t.upload.title",
			},
		},
	});

	const { t } = useI18n();
	useHead({ title: t("upload.title") });
	const fileInput = ref<HTMLInputElement>();
	const dragover = ref(false);
	const successfulUploaded = ref(false);
	const showEditor = ref(false);
	const files = reactive<File[]>([]);

	const SELF_VIDEOS_POLL_INTERVAL = 30000;

	const videos = ref<GetSelfVideosResponseDto>();
	const page = ref(1);
	const pageSize = ref(20);
	const videosCount = ref<number>();
	const pages = computed(() => Math.max(1, Math.ceil((videosCount.value ?? 0) / pageSize.value)));
	const totalViewCount = computed(() => videos.value?.videos.reduce((total, video) => total + (video.watchedCount ?? 0), 0));
	let videoRequestId = 0;
	let isFetchingVideos = false;

	const selfUserInfoStore = useSelfUserInfoStore();
	const headerCookie = useRequestHeaders(["cookie"]);
	const documentVisibility = useDocumentVisibility();
	const shouldPollVideos = computed(() => selfUserInfoStore.isLoggedIn && Boolean(selfUserInfoStore.userInfo.uid) && !showEditor.value && documentVisibility.value === "visible");

	const selfVideoPublishStatusMap: Record<SelfVideoPublishStatus, ContentsManagementVideoStatus> = {
		locked: "locked",
		rejected: "rejected",
		transcoding: "processing",
		transcode_failed: "failed",
		pending_review: "under_review",
		published: "published",
	};

	/**
	 * 获取当前用户的投稿列表。
	 * @param preserveCurrent - 是否在手动刷新或轮询期间保留当前列表？
	 */
	async function fetchUserVideoData(preserveCurrent = false) {
		const requestId = ++videoRequestId;
		const uid = selfUserInfoStore.userInfo.uid;
		if (!preserveCurrent) videos.value = undefined;
		if (!selfUserInfoStore.isLoggedIn || !uid) {
			isFetchingVideos = false;
			return;
		}
		isFetchingVideos = true;
		try {
			const videosResponse = await api.video.getSelfVideos({
				pagination: {
					page: page.value,
					pageSize: pageSize.value,
				},
			}, headerCookie);
			if (requestId !== videoRequestId) return;
			if (!videosResponse.success) throw new Error(videosResponse.message);
			videosCount.value = videosResponse.videosCount;
			if (page.value > pages.value) {
				page.value = pages.value;
				return;
			}
			videos.value = videosResponse;
		} catch (error) { console.error(error); } finally {
			if (requestId === videoRequestId) isFetchingVideos = false;
		}
	}

	/**
	 * 删除成功后同步列表和统计，避免等待副本刷新后又显示已经删除的视频。
	 * @param videoId - 已删除的视频 ID。
	 */
	function removeVideo(videoId: number) {
		if (!videos.value) return;
		const remainingVideos = videos.value.videos.filter(video => video.videoId !== videoId);
		const removedCount = videos.value.videos.length - remainingVideos.length;
		videosCount.value = Math.max(0, videos.value.videosCount - removedCount);
		videos.value = {
			...videos.value,
			videos: remainingVideos,
			videosCount: videosCount.value,
		};
		if (page.value > pages.value) page.value = pages.value;
	}

	/**
	 * 成功上传文件。
	 * @param fileList - 文件列表。
	 */
	async function uploaded(fileList: File[]) {
		// 旧入口保留管理员试用范围，R2 上传灰度按后端校验过的账号判断。
		if (!selfUserInfoStore.userInfo.roles?.includes("administrator"))
			try {
				if ((await getUploadTarget("provider")).provider !== "r2") {
					useToast(t("toast.upload_provider_admin_only"), "warning", 5000);
					return;
				}
			} catch {
				useToast(t("toast.upload_failed"), "error");
				return;
			}

		successfulUploaded.value = true;
		if (!isPrefersReducedMotion()) await delay(1500);
		files.push(...fileList);
		showEditor.value = true;
	}

	/**
	 * 上传文件无效。
	 */
	function invalidUploaded() {
		successfulUploaded.value = false;
		useToast(t("toast.unsupported_file"), "error");
		clearFileInput(fileInput);
	}

	/**
	 * 获取合法的文件列表。
	 * @param fileList - 原生文件列表。
	 * @returns 合法的文件列表。
	 */
	function getValidFiles(fileList?: FileList | null) {
		if (!fileList || fileList.length === 0) return [];
		const files: File[] = [];
		for (const file of fileList)
			if (file.type.startsWith("video") || file.name.endsWith(".mkv"))
				files.push(file);
		return files;
	}

	/**
	 * 拖放事件。
	 * @param e - 拖放事件。
	 */
	function onDrop(e: DragEvent) {
		dragover.value = false;
		const files = e.dataTransfer?.files;
		if (!files) return;
		const dropFiles = getValidFiles(files);
		if (dropFiles.length > 0)
			uploaded(dropFiles);
		else if (files.length > 0)
			invalidUploaded();
	}

	/**
	 * 上传文件事件。
	 * @param e - 普通事件。
	 */
	function onChangeFile(e: Event) {
		const input = e.target as HTMLInputElement;
		const files = getValidFiles(input.files);
		if (files.length > 0)
			uploaded(files);
		else if (input.files?.length)
			invalidUploaded();
	}

	/**
	 * 清理本次上传的文件与编辑器状态。
	 */
	function resetUploadEditor() {
		arrayClearAll(files);
		successfulUploaded.value = false;
		showEditor.value = false;
		clearFileInput(fileInput);
	}

	/**
	 * 取消本次上传视频。
	 */
	function cancelUpdate() {
		if (!showEditor.value) return;
		if (!confirm(t("confirm.cancel_upload"))) return;
		resetUploadEditor();
	}

	/**
	 * 投稿成功后关闭编辑器并刷新稿件列表。
	 */
	async function handleSubmitted() {
		resetUploadEditor();
		if (page.value !== 1) page.value = 1;
		else await fetchUserVideoData();
	}

	const { pause: pauseVideoPolling, resume: resumeVideoPolling } = useIntervalFn(() => {
		if (isFetchingVideos) return;
		fetchUserVideoData(true);
	}, SELF_VIDEOS_POLL_INTERVAL, { immediate: false });

	/**
	 * 根据当前页面状态开启或暂停稿件进度轮询。
	 */
	function syncVideoPolling() {
		if (!import.meta.client) return;
		if (shouldPollVideos.value)
			resumeVideoPolling();
		else
			pauseVideoPolling();
	}

	/**
	 * 手动刷新稿件列表并重置轮询周期。
	 */
	async function refreshUserVideoData() {
		if (shouldPollVideos.value) {
			pauseVideoPolling();
			resumeVideoPolling();
		}
		await fetchUserVideoData(true);
	}

	const [DefineCountCard, CountCard] = createReusableTemplate<{
		value: number | string;
		icon: DeclaredIcons;
		name: string;
	}>();

	onMounted(() => syncVideoPolling());
	watch(shouldPollVideos, () => syncVideoPolling());
	watch(documentVisibility, (current, previous) => {
		if (previous === "hidden" && current === "visible" && shouldPollVideos.value && !isFetchingVideos)
			fetchUserVideoData(true);
	});
	watch([() => selfUserInfoStore.isLoggedIn, () => selfUserInfoStore.userInfo.uid], () => {
		videosCount.value = undefined;
		if (page.value !== 1) page.value = 1;
		else void fetchUserVideoData();
	});
	watch([page, pageSize], () => void fetchUserVideoData());
	await fetchUserVideoData();
</script>

<template>
	<ContentUnavailable
		v-if="!selfUserInfoStore.isLoggedIn"
		icon="upload"
		:title="$t('upload.title')"
		:description="$t('login_prompt.upload')"
		page
		needLogin
	/>
	<div v-else class="container">
		<DefineCountCard v-slot="{ value, icon, name }">
			<div class="count-card">
				<div class="title">
					<Icon :name="icon" />
					<span>{{ name }}</span>
				</div>
				<p class="value">{{ value }}</p>
			</div>
		</DefineCountCard>

		<!-- TODO: 临时 SoftButton，之后请在 UploadEditor 的 Submit 按钮左边放一个取消。 -->
		<SoftButton icon="close" v-if="showEditor" @click="cancelUpdate" />
		<input
			ref="fileInput"
			hidden
			type="file"
			multiple
			accept="video/*,.mkv"
			@change="onChangeFile"
		/>

		<Transition name="page-jump-in" mode="out-in">
			<div v-if="!showEditor" class="upload-wrapper">
				<div class="row">
					<div
						v-ripple
						class="upload"
						:class="{ dragover, successful: successfulUploaded }"
						@dragover.stop.prevent="dragover = true"
						@dragenter.stop.prevent="dragover = true"
						@dragleave.stop.prevent="dragover = false"
						@dragend.stop.prevent="dragover = false"
						@drop.stop.prevent="onDrop"
						@click="fileInput?.click()"
					>
						<div class="content">
							<h3>{{ $t("upload.drag_to_upload") }}</h3>
							<p>{{ $t("upload.format_info") }}</p>
						</div>
						<Icon name="upload" class="upload-icon" />
						<div class="outline normal"></div>
						<div class="outline successful"></div>
					</div>
					<CountCard :value="videosCount ?? '—'" icon="movie" :name="$t('video', 2)" />
					<CountCard :value="totalViewCount ?? '—'" icon="play" :name="$t('sort.view')" />
				</div>
				<ClientOnly>
					<div class="list-toolbar">
						<SoftButton v-tooltip:bottom="$t('refresh')" icon="refresh" @click="refreshUserVideoData" />
					</div>
					<div class="video-list">
						<ContentsManagementVideoCard
							v-for="video in videos?.videos"
							:key="video.videoId"
							:title="video.title"
							:videoId="video.videoId"
							:uploaderId="video.uploaderId"
							:image="video.image"
							:date="video.uploadDate !== undefined ? new Date(video.uploadDate) : undefined"
							:viewCount="video.watchedCount"
							:status="selfVideoPublishStatusMap[video.publishStatus]"
							:review="video"
							:readyPartCount="video.readyPartCount"
							:totalPartCount="video.totalPartCount"
							:partStatuses="video.partStatuses"
							:pendingPartCount="video.pendingPartCount"
							:duration="durationFromMs(video.duration)"
							@deleted="removeVideo"
							@refresh="refreshUserVideoData"
						/>
					</div>
					<Pagination v-if="pages > 1" v-model="page" :pages />
				</ClientOnly>
			</div>

			<UploadEditor v-else :isEditing="false" :files="files" @submitted="handleSubmitted" />
		</Transition>
	</div>
</template>

<style scoped lang="scss">
	$box-height: 144px;

	.container {
		display: flex;
		flex-direction: column;
		height: calc(100dvh - $banner-height);
	}

	@property --rotation {
		syntax: "<angle>";
		inherits: false;
		initial-value: 0turn;
	}

	.upload-wrapper {
		.row {
			@include flex-center;
			gap: 16px;
			margin-top: 1rem;
		}

		.upload {
			@include flex-center;
			@include round-large;
			$color: c(gray-60);
			position: relative;
			gap: 16px;
			width: 100%;
			height: $box-height;
			max-height: 100%;
			overflow: clip;
			color: $color;
			text-align: center;
			cursor: pointer;

			&.dragover {
				animation: shake 1s infinite;
			}

			h3 {
				margin-bottom: 8px;
				font-size: 24px;
			}

			.outline {
				@include square(100%);
				@include round-large;
				position: absolute;
				pointer-events: none;

				&.normal {
					border: 2px dashed $color;
				}

				&.successful {
					border: c(accent) 4px solid;
					mask-image: conic-gradient(black var(--rotation), transparent var(--rotation));
				}
			}

			.icon.upload-icon {
				position: absolute;
				color: c(accent);
				font-size: 108px;
				scale: 0;
			}

			&.successful {
				.outline.successful {
					animation: rotation $ease-in-out-smooth 1.5s forwards;
				}

				.content {
					animation: scale-out $ease-in-expo 500ms forwards;
				}

				.icon.upload-icon {
					animation: uploading $ease-out-smooth 1s 500ms forwards;
				}
			}
		}
	}

	.count-card {
		@include card-shadow;
		@include round-large;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		width: 230px;
		height: $box-height;
		padding: 16px;

		.title {
			display: flex;
			gap: 8px;
			align-items: center;
			color: c(icon-color);
		}

		.icon {
			font-size: 24px;
		}

		.value {
			color: c(accent);
			font-family: $english-logo-fonts;
			font-size: 36px;
			font-weight: bold;
			line-height: 1;
		}
	}

	.list-toolbar {
		display: flex;
		justify-content: end;
		margin-top: 16px;
		margin-bottom: 8px;
	}

	.video-list {
		display: flex;
		flex-direction: column;
		gap: 16px;
		margin-bottom: 16px;
	}

	@keyframes rotation {
		from {
			--rotation: 0turn;
		}

		to {
			--rotation: 1turn;
		}
	}

	@keyframes uploading {
		0% {
			scale: 0;
		}

		50% {
			translate: 0;
			scale: 1;
		}

		100% {
			translate: 0 calc((-100% - $box-height) / 2);
			scale: 1;
		}
	}
</style>
