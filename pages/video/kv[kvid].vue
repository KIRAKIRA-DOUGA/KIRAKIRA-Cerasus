<script setup lang="ts">
	const { t } = useI18n();
	import { numbers } from "virtual:scss-var:theme/_variables";
	import { ScrollContainer } from "#components";

	definePageMeta({
		key: route => route.path,
		layout: {
			props: {
				flatAppBar: true,
				hideBottomNav: true,
			},
		},
	});

	type VideoData = GetVideoByKvidResponseDto["video"];

	const windowSize = useWindowSize();
	const isMobileWidth = computed(() => windowSize.width.value <= numbers.tabletMaxWidth);

	const route = useRoute();
	const kvid = +route.params.kvid;
	const videoDetails = ref<VideoData>();
	const voting = ref(false);

	/**
	 * 提交或撤销投票，仅在后端确认成功时更新状态。
	 * @param action - 投票操作。
	 */
	async function updateVote(action: "like" | "dislike") {
		const video = videoDetails.value;
		if (!video || voting.value) return;
		const upvote = action === "like";
		const cancel = Boolean(upvote ? video.userHasUpvoted : video.userHasDownvoted);
		voting.value = true;
		try {
			const result = await api.video.voteVideo(video.videoId, upvote ? "upvote" : "downvote", cancel);
			if (!result.success) return;
			if (upvote) {
				if (result.videoUpvoteCount !== undefined) video.videoUpvoteCount = result.videoUpvoteCount;
				video.userHasUpvoted = !cancel;
			} else {
				if (result.videoDownvoteCount !== undefined) video.videoDownvoteCount = result.videoDownvoteCount;
				video.userHasDownvoted = !cancel;
			}
		} catch {
			useToast(t("toast.something_went_wrong"), "error");
		} finally {
			voting.value = false;
		}
	}
	const isBlockedByUploader = ref(false);
	const selectedTab = ref("info");
	const transitionName = ref("page-jump-in");
	const title = computed(() => videoDetails.value?.title ?? "");
	const thumbnail = computed(() => videoDetails.value?.image);
	const currentLanguage = computed(getCurrentLocale); // 当前用户的语言
	// const recommendations = ref<Videos200ResponseVideosInner[]>();

	/** 按分 P ID 升序排序后的分 P 列表。 */
	const videoParts = computed(() => videoDetails.value?.videoPart?.toSorted((a, b) => a.id - b.id) ?? []);

	/** 当前选中的分 P 序号（从 1 开始），通过网址查询参数 `p` 指定，无效或越界时收敛到有效范围。 */
	const currentPart = computed({
		get: () => {
			const count = videoParts.value.length;
			const parsed = parseInt(String(route.query.p ?? ""), 10);
			if (!Number.isFinite(parsed) || parsed < 1) return 1;
			if (count > 0 && parsed > count) return count;
			return parsed;
		},
		set: part => {
			navigateTo({ query: { ...route.query, p: String(part) } }, { replace: true });
		},
	});

	/** 是否显示播放列表？仅在有多个分 P 时显示。 */
	const showPlaylist = computed(() => videoParts.value.length > 1);

	watch(showPlaylist, showPlaylist => {
		if (!showPlaylist && selectedTab.value === "playlist") selectedTab.value = "info";
	});

	/** 当前选中分 P 的数据。 */
	const videoPartData = computed(() => videoParts.value[currentPart.value - 1]);
	const danmakuPartId = computed(() => videoPartData.value?.partId);
	const danmakuPartKey = computed(() => danmakuPartId.value ?? currentPart.value);
	const videoSource = computed(() => videoPartData.value?.link);
	const transcodingHeights = computed(() => videoPartData.value?.pendingTiers?.map(tier => parseInt(tier, 10)) ?? []);

	const playing = ref(false);
	const currentTime = ref(NaN);
	const sendDanmaku = ref<DanmakuComment[]>();
	const insertDanmaku = ref<DanmakuListItem[]>();

	watch(danmakuPartKey, () => {
		sendDanmaku.value = undefined;
		insertDanmaku.value = [];
	}, { flush: "sync" });

	/**
	 * Fetch video data.
	 */
	async function fetchVideoData() {
		const handleError = (message: string, severity: Parameters<typeof useToast>[1] = "error") => {
			if (environment.client)
				useToast(message, severity);
		};

		if (Number.isFinite(kvid)) {
			const getVideoByKvidRequest: GetVideoByKvidRequestDto = { videoId: kvid };
			const headerCookie = useRequestHeaders(["cookie"]);
			const videoDataResponse = await api.video.getVideoByKvid(getVideoByKvidRequest, headerCookie);

			if (!videoDataResponse.success)
				handleError(t("toast.video_request_failed"));

			if (videoDataResponse.isBlocked)
				throw createError({ status: 404, data: { type: "video" } });

			isBlockedByUploader.value = videoDataResponse.isBlockedByOther;
			const videoData = videoDataResponse.video;
			if (videoData?.title)
				videoDetails.value = {
					videoPart: videoData.videoPart ?? [],
					title: videoData.title ?? "",
					videoTagList: videoData.videoTagList ?? [],
					uploaderInfo: videoData.uploaderInfo,
					uploadDate: videoData.uploadDate,
					videoId: kvid,
					videoCategory: videoData.videoCategory ?? "",
					copyright: videoData.copyright,
					image: videoData.image,
					uploaderId: videoData.uploaderId,
					description: videoData.description,
					videoUpvoteCount: videoData.videoUpvoteCount,
					videoDownvoteCount: videoData.videoDownvoteCount,
					userHasUpvoted: videoData.userHasUpvoted,
					userHasDownvoted: videoData.userHasDownvoted,
				};
			else
				handleError(t("toast.video_invalid_result"));
		} else
			handleError(t("toast.video_no_id"));
	}

	if (import.meta.server)
		useResponseHeader("Cache-Control").value = "private, no-store";
	await fetchVideoData();

	useHead(() => ({
		title: title.value,
		meta: videoDetails.value ? [
			{ property: "og:type", content: "video" },
			{ property: "og:title", content: title },
			{ property: "og:description", content: videoDetails.value?.description },
			{ property: "og:image", content: videoDetails.value?.image },
			{ property: "og:image:width", content: 1280 },
			{ property: "og:image:height", content: 720 },
			{ name: "twitter:title", content: title },
			{ name: "twitter:description", content: videoDetails.value?.description },
			{ name: "twitter:image", content: videoDetails.value?.image },
		] : [{ name: "robots", content: "noindex" }],
	}));

	const [DefineComments, Comments] = createReusableTemplate();
	const [DefineDanmakus, Danmakus] = createReusableTemplate();
</script>

<template>
	<ContentUnavailable v-if="!videoDetails" icon="visibility_off" :title="$t('video_review.content_unavailable')" page />
	<div v-else class="container" :class="{ playing }">
		<DefineComments>
			<ClientOnly>
				<LazyCreationComments :videoId="kvid" :editable="!isBlockedByUploader" />
			</ClientOnly>
		</DefineComments>

		<DefineDanmakus>
			<ClientOnly>
				<PlayerVideoDanmakuList :key="`list-${danmakuPartKey}`" :danmaku="insertDanmaku" />
				<PlayerVideoDanmakuSender
					v-if="videoSource && (danmakuPartId || currentPart === 1)"
					v-model="sendDanmaku"
					:videoId="videoDetails?.videoId ?? 0"
					:partId="danmakuPartId"
					:currentTime
					:editable="!isBlockedByUploader"
				/>
			</ClientOnly>
		</DefineDanmakus>

		<div class="player-container">
			<PlayerVideo
				v-if="videoSource"
				:videoId="videoDetails?.videoId ?? 0"
				:partId="danmakuPartId"
				:assetId="videoPartData?.assetId"
				:src="videoSource"
				:transcodingHeights
				:parts="videoParts"
				:title
				:thumbnail
				v-model:part="currentPart"
				v-model:playing="playing"
				v-model:currentTime="currentTime"
				v-model:sendDanmaku="sendDanmaku"
				v-model:insertDanmaku="insertDanmaku"
			>
				<template #danmaku>
					<Danmakus v-if="!isMobileWidth" />
				</template>
			</PlayerVideo>
			<TabBar v-model="selectedTab" @movingForTransition="name => transitionName = name">
				<TabItem id="info">{{ $t("info") }}</TabItem>
				<TabItem id="comments">{{ $t("comments") }}</TabItem>
				<TabItem id="danmakus">{{ $t("danmaku.title", 2) }}</TabItem>
				<TabItem v-if="showPlaylist" id="playlist">{{ $t("player.playlist.title") }}</TabItem>
			</TabBar>
		</div>
		<div class="below-player">
			<component :is="isMobileWidth ? ScrollContainer : 'div'">
				<Transition :name="transitionName" mode="out-in">
					<div v-if="selectedTab === 'info' || !isMobileWidth" class="info">
						<div class="left">
							<CreationDetail
								:date="new Date(videoDetails?.uploadDate!)"
								:category="videoDetails?.videoCategory!"
								:title="videoDetails?.title ?? ''"
								:videoId="videoDetails?.videoId ?? NaN"
								:uploaderId="videoDetails?.uploaderId ?? -1"
								:copyright="(videoDetails?.copyright! as Copyright)"
								:tags="videoDetails?.videoTagList.map(tag => getDisplayVideoTagWithCurrentLanguage(currentLanguage, tag)) ?? []"
								:cover="videoDetails?.image"
								:videoUpvoteCount="videoDetails?.videoUpvoteCount"
								:videoDownvoteCount="videoDetails?.videoDownvoteCount"
								:userHasUpvoted="videoDetails?.userHasUpvoted"
								:userHasDownvoted="videoDetails?.userHasDownvoted"
								:voting
								@vote="updateVote"
							/>
							<TextEditorRtfReadonly :contentJsonString="videoDetails?.description" :editable="false" />
							<Comments v-if="!isMobileWidth" />
						</div>
						<div class="right">
							<CreationUploader
								:uid="videoDetails?.uploaderInfo?.uid ?? 0"
								:avatar="videoDetails?.uploaderInfo?.avatar"
								:nickname="videoDetails?.uploaderInfo?.userNickname ?? ''"
								:username="videoDetails?.uploaderInfo?.username ?? ''"
								:followers="videoDetails?.uploaderFollowers ?? 0"
								:isFollowing="!!videoDetails?.uploaderInfo?.isFollowing"
								:isSelf="videoDetails?.uploaderInfo?.isSelf"
							/>
						</div>
					</div>
					<div v-else-if="selectedTab === 'comments'">
						<Comments v-if="isMobileWidth" />
					</div>
					<div v-else-if="selectedTab === 'danmakus'" class="danmakus">
						<Danmakus v-if="isMobileWidth" />
					</div>
					<div v-else-if="selectedTab === 'playlist' && showPlaylist" class="playlist">
						<ClientOnly>
							<PlayerVideoPanelPlaylist v-if="isMobileWidth" v-model:part="currentPart" :parts="videoParts" />
						</ClientOnly>
					</div>
				</Transition>
			</component>
		</div>
	</div>
</template>

<style scoped lang="scss">
	.container {
		max-width: 1920px;
		margin: 0 auto;

		@include tablet {
			display: flex;
			flex-direction: column;
			height: 100dvh;
			padding: 0;
		}

		@include mobile {
			height: calc(100dvh - $mobile-toolbar-height);
		}
	}

	.player-container {
		@include player-shadow;
		background-color: c(main-bg);

		.tab-bar {
			@include computer {
				display: none;
			}
		}
	}

	.recommendations-header {
		margin: 20px 0 5px 5px;
	}

	.video-recomendation {
		max-width: 100%;
	}

	.tab-bar {
		--clipped: true;
		--full: true;
	}

	.below-player {
		@include tablet {
			flex-grow: 1;
			min-height: 0;

			.scroll-container,
			.scroll-container:deep(> .scroller > .content) {
				@include square(100%);
			}
		}

		.info {
			min-width: 0;
			max-width: 100%;

			@include computer {
				display: flex;
				margin-top: 24px;
			}
		}

		.creation-comments {
			width: 100%;
		}

		.danmakus,
		.playlist {
			display: flex;
			flex-direction: column;
			height: 100%;
		}

		.info,
		.creation-comments {
			@include tablet {
				padding: $page-padding-x-tablet;
			}

			@include mobile {
				padding: $page-padding-x-mobile;
			}
		}
	}

	.left {
		flex: 1 1 0;
		width: 100%;
		min-width: 0;
		max-width: 100%;

		.text-editor-rtf-readonly {
			min-width: 0;
			max-width: 100%;
			overflow-wrap: anywhere;
		}

		.creation-comments {
			margin-top: 32px;
		}
	}

	.right {
		flex-shrink: 0;

		@include computer {
			width: 350px;
		}
	}

	.description {
		margin: 1.5rem 0;
	}
</style>
