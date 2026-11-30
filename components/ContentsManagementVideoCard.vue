<docs>
	# 内容管理视频卡片

	用于展示创作者已上传的视频条目，支持显示处理中、审核中与审核未通过状态徽章，并提供编辑与删除操作。
</docs>

<script lang="ts">
	/** 内容管理视频卡片的视频状态。 */
	export type ContentsManagementVideoStatus = "published" | "processing" | "under_review" | "rejected";
</script>

<script setup lang="ts">
	const { t } = useI18n();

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
		/** 审核未通过原因，仅在审核未通过状态时作为提示显示。 */
		rejectReason?: string;
	}>();
	const emits = defineEmits<{
		deleted: [videoId: number];
	}>();

	type VideoStatusMeta = {
		/** 语义色板类名。 */
		color: "blue" | "yellow" | "red";
		/** 状态文案。 */
		label: string;
		/** 图标名称。 */
		icon?: DeclaredIcons;
		/** 是否显示加载中的进度环？ */
		loading?: boolean;
	};

	const statusMeta = computed<VideoStatusMeta | null>(() => {
		switch (props.status) {
			case "processing":
				return {
					color: "blue",
					label: t("video_status.processing"),
					loading: true,
				};
			case "under_review":
				return {
					color: "yellow",
					label: t("video_status.under_review"),
					icon: "gavel",
				};
			case "rejected":
				return {
					color: "red",
					label: t("video_status.rejected"),
					icon: "gavel",
				};
			default:
				return null;
		}
	});

	const statusTooltip = computed(() => props.status === "rejected" ? props.rejectReason?.trim() || undefined : undefined);

	const flyoutDeleteConfirm = ref<FlyoutModel>();
	const isDeleting = ref(false);

	/** 删除成功后通知列表移除视频；失败时保留确认框以便重试。 */
	async function deleteVideo() {
		if (isDeleting.value) return;
		isDeleting.value = true;
		try {
			const result = await api.video.deleteSelfVideo({ videoId: props.videoId });
			if (!result?.success) {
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
			<LocaleLink v-ripple :to="`/video/kv${videoId}`" class="cover-wrapper lite">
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
					<LocaleLink :to="`/video/kv${videoId}`" class="title lite">{{ title }}</LocaleLink>
					<p class="date"><DateTime :dateTime="date ?? null" showTime /></p>
					<span
						v-if="statusMeta"
						v-tooltip:bottom="statusTooltip"
						class="status-badge force-color"
						:class="statusMeta.color"
						role="status"
					>
						<ProgressRing v-if="statusMeta.loading" />
						<Icon v-else :name="statusMeta.icon!" />
						<span>{{ statusMeta.label }}</span>
					</span>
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
			<SoftButton icon="edit" :href="`/contents-management/edit/video/kv${videoId}`" :active="false" />
			<SoftButton icon="delete" @click="e => flyoutDeleteConfirm = [e, 'y']" />
			<FlyoutConfirm v-model="flyoutDeleteConfirm" :title="$t('confirm.delete_video.title')" icon="delete">
				{{ $t('confirm.delete_video.content', [title]) }}
				<template #footer>
					<Button @click="deleteVideo" severity="danger" :loading="isDeleting" :disabled="isDeleting">{{ $t('delete') }}</Button>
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

	.status-badge {
		@include round-small;
		display: inline-flex;
		gap: 4px;
		align-items: center;
		height: 24px;
		margin-top: 4px;
		padding: 0 8px;
		color: c(accent);
		font-size: 12px;
		font-weight: 500;
		white-space: nowrap;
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
