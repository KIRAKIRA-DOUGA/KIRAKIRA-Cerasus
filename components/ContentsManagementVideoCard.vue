<docs>
	# 内容管理视频卡片

	用于展示创作者已上传的视频条目，支持显示处理中、处理失败、审核中、审核未通过状态徽章与各分辨率档位转码进度，并提供编辑与删除操作。
</docs>

<script lang="ts">
	/** 内容管理视频卡片的视频状态。 */
	export type ContentsManagementVideoStatus = "published" | "processing" | "failed" | "under_review" | "rejected" | "locked";
</script>

<script setup lang="ts">
	import type { SelfVideoReviewDto } from "../composables/api/Video/VideoControllerDto";

	const { t } = useI18n();
	const formatReviewReason = useVideoReviewReason();

	const props = defineProps<{
		videoId: number;
		title: string;
		image?: string;
		date?: Date; // 上传日期
		category?: string;
		viewCount?: number;
		upvoteCount?: number;
		downvoteCount?: number;
		commentCount?: number;
		danmakuCount?: number;
		collectCount?: number;
		uploader?: string;
		uploaderId?: number;
		duration?: Duration;
		/** 视频状态，未传入或为已发布时不显示状态标签。 */
		status?: ContentsManagementVideoStatus;
		/** 稿件审核及版本信息。 */
		review?: SelfVideoReviewDto;
		/** 已完成基础档转码的分 P 数量。 */
		readyPartCount?: number;
		/** 总分 P 数量。 */
		totalPartCount?: number;
		/** 各分 P 状态摘要。 */
		partStatuses?: SelfVideoPartStatusDto[];
		/** 已发布稿件中处于待审核状态的新增分 P 数量。 */
		pendingPartCount?: number;
	}>();
	const emits = defineEmits<{
		deleted: [videoId: number];
		refresh: [];
	}>();

	const isLocked = computed(() => props.review?.isLocked || props.status === "locked");
	const isPublished = computed(() => props.review?.reviewStatus === "approved" || props.status === "published");
	const isPubliclyAvailable = computed(() => isPublished.value && !isLocked.value);
	const editRoute = computed(() => `/contents-management/edit/video/kv${props.videoId}`);
	const detailsRoute = computed(() => isPubliclyAvailable.value ? `/video/kv${props.videoId}` : editRoute.value);
	const needsSourceReplacement = computed(() => props.status === "failed" || props.review?.hasFailedReviewAsset);
	const reviewReasons = computed(() => {
		const review = props.review;
		const reasons: string[] = [];
		if (review?.lockReason) reasons.push(review.lockReason);
		if (props.status === "rejected")
			reasons.push(...formatReviewReason({
				reasonCodes: review?.rejectReasonCodes,
				reasonSnapshot: review?.rejectReasonSnapshot,
				reasonDetail: review?.rejectReasonDetail,
			}));
		if (review?.hasRejectedRevision)
			reasons.push(...formatReviewReason(review.pendingRevision?.reason));
		for (const part of props.partStatuses ?? []) {
			const partReasons = formatReviewReason({
				reasonCodes: part.rejectReasonCodes,
				reasonSnapshot: part.rejectReasonSnapshot,
				reasonDetail: part.rejectReasonDetail,
			});
			partReasons.push(...formatReviewReason(part.pendingAssetReason));
			for (const reason of partReasons)
				reasons.push(t("video_review.part_reason", [part.videoPartTitle, reason]));
		}
		return [...new Set(reasons)];
	});

	type VideoStatusMeta = {
		/** 语义色板类名。 */
		color: "blue" | "yellow" | "red";
		/** 状态文案。 */
		label: string;
		/** 图标名称。 */
		icon?: DeclaredIcons;
		/** 是否显示加载中的进度环？ */
		loading?: boolean;
		/** 状态详细提示。 */
		tooltip?: string;
		/** 附在状态文案后的补充信息。 */
		detail?: string;
	};

	const tierStates = computed<{ tier: VideoTierName; state: VideoTierState }[]>(() => {
		const tierOrder: VideoTierName[] = ["480p", "540p", "720p", "1080p"];
		const statePriority: VideoTierState[] = ["failed", "processing", "queued", "ready", "skipped"];
		return tierOrder.flatMap(tier => {
			const states = props.partStatuses?.map(part => part.tiers?.[tier]).filter((state): state is VideoTierState => state !== undefined) ?? [];
			if (states.length === 0) return [];
			const state = statePriority.find(priority => states.includes(priority));
			if (!state || state === "skipped") return [];
			return [{ tier, state }];
		});
	});

	const isTierProcessing = computed(() => props.status !== "processing" && props.status !== "failed" && tierStates.value.some(({ state }) => state === "queued" || state === "processing"));

	const visibleTiers = computed(() => {
		if (isLocked.value) return [];
		if (props.status === "processing" || props.status === "failed" || isTierProcessing.value)
			return tierStates.value;
		if (!props.status || props.status === "published" || props.status === "under_review")
			return tierStates.value.filter(({ tier, state }) => (tier === "720p" || tier === "1080p") && state === "failed");
		return [];
	});

	const statusBadges = computed<VideoStatusMeta[]>(() => {
		const badges: VideoStatusMeta[] = [];
		const partDetail = props.totalPartCount !== undefined && props.totalPartCount > 1 ? t("video_status.part_count", [props.readyPartCount ?? 0, props.totalPartCount]) : undefined;
		if (isLocked.value)
			return [{ color: "red", label: t("video_status.locked"), icon: "lock" }];
		if (isPublished.value)
			badges.push({ color: "blue", label: t("video_status.published"), icon: "check" });
		switch (props.status) {
			case "under_review":
				badges.push({
					color: "yellow",
					label: t("video_status.under_review"),
					icon: "gavel",
				});
				break;
			case "rejected":
				badges.push({
					color: "red",
					label: t("video_status.rejected"),
					icon: "gavel",
				});
				break;
			default:
				break;
		}
		if (props.pendingPartCount !== undefined && props.pendingPartCount > 0)
			badges.push({
				color: "yellow",
				label: t("video_status.parts_under_review", [props.pendingPartCount]),
				icon: "gavel",
			});
		const rejectedPartCount = props.review?.rejectedPartCount ?? 0;
		if (isPublished.value && rejectedPartCount > 0)
			badges.push({ color: "red", label: t("video_status.parts_rejected", [rejectedPartCount]), icon: "gavel" });
		if (isPublished.value && props.review?.hasPendingRevision)
			badges.push({ color: "yellow", label: t("video_status.revision_pending"), icon: "gavel" });
		if (isPublished.value && props.review?.hasRejectedRevision)
			badges.push({ color: "red", label: t("video_status.revision_rejected"), icon: "gavel" });
		if (needsSourceReplacement.value)
			badges.push({
				color: "red",
				label: t("video_status.failed"),
				icon: "error",
				detail: partDetail,
			});
		else if (props.status === "processing" || isTierProcessing.value)
			badges.push({
				color: "blue",
				label: t("video_status.processing"),
				loading: true,
				detail: props.status === "processing" ? partDetail : undefined,
			});
		return badges;
	});

	const flyoutDeleteConfirm = ref<FlyoutModel>();
	const isDeleting = ref(false);
	let lastDelete: { reviewVersion: number; requestId: string } | undefined;

	/** 删除成功后通知列表移除视频；失败时保留确认框以便重试。 */
	async function deleteVideo() {
		if (isDeleting.value || isLocked.value) return;
		const reviewVersion = props.review?.reviewVersion;
		if (reviewVersion === undefined) {
			emits("refresh");
			return;
		}
		if (lastDelete?.reviewVersion !== reviewVersion)
			lastDelete = { reviewVersion, requestId: crypto.randomUUID() };
		isDeleting.value = true;
		try {
			const result = await api.video.deleteSelfVideo({ videoId: props.videoId, ...lastDelete });
			if (!result?.success) {
				if (result?.code === "VIDEO_LOCKED" || result?.code === "VERSION_CONFLICT") {
					flyoutDeleteConfirm.value = undefined;
					useToast(t(result.code === "VIDEO_LOCKED" ? "video_review.locked_message" : "video_review.conflict"), "warning");
					emits("refresh");
					return;
				}
				useToast(t("toast.video_delete_failed"), "error");
				return;
			}
			flyoutDeleteConfirm.value = undefined;
			emits("deleted", props.videoId);
			useToast(t("toast.video_delete_success"), "success");
		} catch (error) {
			useToast(t("toast.video_delete_failed"), "error");
			console.error("ERROR", "Failed to delete video:", error);
		} finally {
			isDeleting.value = false;
		}
	}

	const [DefineCountItem, CountItem] = createReusableTemplate<{
		value: number | string;
		icon: DeclaredIcons;
	}>();
</script>

<template>
	<Comp>
		<DefineCountItem v-slot="{ value, icon }">
			<div class="count-item">
				<Icon :name="icon" />
				<span>{{ value }}</span>
			</div>
		</DefineCountItem>
		<div class="info">
			<LocaleLink v-ripple :to="detailsRoute" class="cover-wrapper lite">
				<NuxtImg
					v-if="image"
					:provider="environment.cloudflareImageProvider"
					:src="image"
					alt="cover"
					class="cover"
					:draggable="false"
					format="avif"
					width="320"
					height="180"
					:placeholder="[50, 50, 100, 5]"
				/>
				<div v-else class="cover placeholder">
					<Icon name="movie" />
				</div>
			</LocaleLink>
			<div class="text-wrapper">
				<div class="header">
					<LocaleLink :to="detailsRoute" class="title lite">{{ title }}</LocaleLink>
					<p class="date"><DateTime :dateTime="date ?? null" showTime /></p>
					<div v-if="statusBadges.length > 0 || visibleTiers.length > 0" class="status-badges">
						<template v-for="badge in statusBadges" :key="badge.label">
							<span
								v-tooltip:bottom="badge.tooltip"
								class="status-badge force-color"
								:class="badge.color"
								role="status"
							>
								<ProgressRing v-if="badge.loading" />
								<Icon v-else :name="badge.icon!" />
								<span>{{ badge.label }}</span>
								<span v-if="badge.detail" class="detail">{{ badge.detail }}</span>
							</span>
						</template>
						<span
							v-for="{ tier, state } in visibleTiers"
							:key="tier"
							class="tier-chip"
							:class="[state, { 'force-color blue': state === 'processing', 'force-color red': state === 'failed' }]"
						>
							<Icon v-if="state === 'ready'" name="check" />
							<ProgressRing v-else-if="state === 'processing'" />
							<Icon v-else-if="state === 'failed'" name="error" />
							<span>{{ tier.toUpperCase() }}</span>
						</span>
					</div>
					<ul v-if="reviewReasons.length > 0" class="review-reasons">
						<li v-for="reason in reviewReasons" :key="reason">{{ reason }}</li>
					</ul>
					<p v-if="needsSourceReplacement && !isLocked" class="review-reasons">{{ $t("video_review.failed_message") }}</p>
				</div>
				<p class="counts">
					<CountItem v-if="viewCount !== undefined" icon="play" :value="viewCount" />
					<CountItem v-if="upvoteCount !== undefined" icon="thumb_up" :value="upvoteCount" />
					<CountItem v-if="downvoteCount !== undefined" icon="thumb_down" :value="downvoteCount" />
					<CountItem v-if="commentCount !== undefined" icon="chat_bubble" :value="commentCount" />
					<CountItem v-if="danmakuCount !== undefined" icon="danmaku" :value="danmakuCount" />
					<CountItem v-if="collectCount !== undefined" icon="star" :value="collectCount" />
				</p>
			</div>
		</div>
		<div class="actions">
			<SoftButton v-if="isLocked" v-tooltip:bottom="$t('video_review.view_details')" icon="visibility" :href="editRoute" :active="false" />
			<SoftButton v-else v-tooltip:bottom="$t(status === 'rejected' ? 'video_review.resubmit' : 'edit_video')" icon="edit" :href="editRoute" :active="false" />
			<SoftButton icon="delete" :disabled="isLocked || review?.reviewVersion === undefined" @click="e => flyoutDeleteConfirm = [e, 'y']" />
			<FlyoutConfirm v-model="flyoutDeleteConfirm" :title="$t('confirm.delete_video.title')" icon="delete">
				{{ $t('confirm.delete_video.content', [title]) }}
				<template #footer>
					<Button @click="deleteVideo" severity="danger" :loading="isDeleting" :disabled="isDeleting || isLocked">{{ $t('delete') }}</Button>
				</template>
			</FlyoutConfirm>
		</div>
	</Comp>
</template>

<style scoped lang="scss">
	@mixin cover-hover {
		scale: 115%;
		filter: brightness(0.85);
		transition-duration: 250ms;
	}

	:comp {
		@include round-small;
		@include chip-shadow;

		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 16px;

		@include mobile {
			flex-direction: column;
			gap: 4px;
			align-items: stretch;
			padding-bottom: 4px;
		}
	}

	.info {
		display: flex;
		flex-grow: 1;
		min-width: 0;

		/* 封面或标题 hover 时联动显示两者的 hover 效果。 */
		&:has(.cover-wrapper:any-hover, a.title:any-hover) {
			.cover-wrapper {
				img.cover,
				.cover :deep(img) {
					@include cover-hover;
				}

				.placeholder {
					background-color: c(text-color, 15%);
				}
			}

			.text-wrapper .title {
				color: c(accent);
			}
		}
	}

	.cover-wrapper {
		@include round-large;
		position: relative;
		flex-shrink: 0;
		width: 160px;
		height: 90px;
		aspect-ratio: 16 / 9;
		margin-right: 16px;
		overflow: clip;

		@include mobile {
			width: 80px;
			height: 45px;
		}

		.cover {
			&,
			:deep(img) {
				width: 100%;
				height: 100%;
				object-fit: cover;
			}

			.icon {
				@include square(50%);
				color: c(text-color, 20%);

				&:deep(svg) {
					@include square(100%);
				}
			}
		}

		img.cover,
		.cover :deep(img) {
			transition-duration: 1s;
		}

		.placeholder {
			@include flex-center;
			background-color: c(text-color, 10%);
		}

		:deep(.ripple-circle) {
			z-index: 4;
		}
	}

	.text-wrapper {
		display: flex;
		flex-direction: column;
		gap: 8px;
		justify-content: space-between;
		min-width: 0;
		color: c(icon-color);

		.header {
			display: flex;
			flex-direction: column;
			gap: 2px;
			align-items: start;
		}

		.title {
			color: c(text-color);
			font-weight: 500;
		}

		.date {
			font-size: 12px;
		}

		.counts {
			display: flex;
			flex-wrap: wrap;
			gap: 4px 16px;
		}
	}

	.status-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 4px;
	}

	.review-reasons {
		margin-block: 2px;
		font-size: 12px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	@mixin status-chip {
		@include round-small;
		display: inline-flex;
		gap: 4px;
		align-items: center;
		height: 24px;
		padding: 0 8px;
		font-size: 12px;
		font-weight: 500;
		white-space: nowrap;
	}

	.status-badge,
	.tier-chip {
		@include status-chip;
	}

	.status-badge {
		color: c(accent);
		background-color: c(accent-10);

		html.dark & {
			color: c(accent-80);
		}

		.icon {
			font-size: 16px;
		}

		.progress-ring {
			--size: 14px;
			--thickness: 2px;
			color: currentColor;
		}

		.detail {
			margin-left: 2px;
			font-variant-numeric: tabular-nums;
			opacity: 0.7;
		}
	}

	.tier-chip {
		color: c(icon-color);
		font-variant-numeric: tabular-nums;
		background-color: c(hover-overlay);

		.icon {
			font-size: 14px;
		}

		.progress-ring {
			--size: 12px;
			--thickness: 2px;
			color: currentColor;
		}

		&.processing,
		&.failed {
			color: c(accent);
			background-color: c(accent-10);

			html.dark & {
				color: c(accent-80);
			}
		}

		&.queued {
			color: c(gray-40);
		}
	}

	.actions {
		display: flex;
		flex-shrink: 0;

		.soft-button {
			--wrapper-size: 48px;
			--ripple-size: var(--wrapper-size);
		}
	}

	.count-item {
		@include flex-center;
		gap: 2px;
		font-size: 12px;

		.icon {
			font-size: 16px;
		}
	}
</style>
