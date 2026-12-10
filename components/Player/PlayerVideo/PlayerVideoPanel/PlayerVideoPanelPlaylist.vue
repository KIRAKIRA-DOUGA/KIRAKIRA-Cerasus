<docs>
	# 分 P 列表
	播放器侧栏中的分 P（播放列表）选择器，支持按序号排序、按标题过滤、拖拽调整列宽，并通过解析各分 P 的 DASH 清单显示时长。
</docs>

<script setup lang="ts">
	import { isDashPlaybackSource } from "helpers/player";

	const props = defineProps<{
		/** 分 P 列表。 */
		parts: VideoPartDto[];
	}>();

	/** 当前选中的分 P 序号（从 1 开始）。 */
	const part = defineModel<number>("part", { default: 1 });

	const filter = ref("");
	const ascending = ref(true);
	const durations = ref<Record<string, number>>({});
	const { t } = useI18n();
	const headers = computed(() => [
		t("player.playlist.thead.index"),
		t("player.playlist.thead.title"),
		t("player.playlist.thead.duration"),
	]);
	const colWidths = reactive([60, 190, 80]);
	const { onGripDown } = useTableColumnResize(colWidths);

	/**
	 * 解析 ISO 8601 时长字符串（如 `PT1H2M3.4S`）。
	 * @param duration - ISO 8601 时长字符串。
	 * @returns 秒数，无法解析时为 undefined。
	 */
	function parseIso8601Duration(duration: string): number | undefined {
		const match = duration.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
		if (!match) return;
		const [, days, hours, minutes, seconds] = match.map(part => part === undefined ? 0 : parseFloat(part));
		return days * 86400 + hours * 3600 + minutes * 60 + seconds;
	}

	/**
	 * 获取并缓存指定分 P 直链的视频时长。\
	 * 对缺少后端时长的 DASH 分 P 解析清单的 `mediaPresentationDuration` 属性。
	 * @param link - 分 P 视频直链。
	 */
	async function fetchPartDuration(link: string) {
		if (!isDashPlaybackSource(link) || link in durations.value) return;
		try {
			const manifest = await $fetch<string>(link, { responseType: "text" });
			const duration = manifest.match(/mediaPresentationDuration="([^"]+)"/)?.[1];
			const seconds = duration === undefined ? undefined : parseIso8601Duration(duration);
			if (seconds !== undefined && Number.isFinite(seconds))
				durations.value = { ...durations.value, [link]: seconds };
		} catch (error) {
			console.warn("Failed to fetch video part duration:", error);
		}
	}

	watch(() => props.parts, parts => {
		if (!environment.client) return;
		for (const part of parts)
			if (part.duration === undefined) void fetchPartDuration(part.link);
	}, { immediate: true });

	/**
	 * 单击序号列表头切换排序方向。
	 * @param columnIndex - 单击的列。
	 */
	function sort(columnIndex: number) {
		if (columnIndex !== 0) return;
		ascending.value = !ascending.value;
	}

	/** 经过过滤与排序后的分 P 列表项，序号保留其在原始分 P 数组中的位置（从 1 开始）。 */
	const items = computed(() => {
		const keyword = filter.value.trim().toLowerCase();
		const indexed = props.parts.map((videoPart, index) => ({ videoPart, index: index + 1 }));
		const filtered = keyword ? indexed.filter(item => item.videoPart.videoPartTitle.toLowerCase().includes(keyword)) : indexed;
		return ascending.value ? filtered : filtered.toReversed();
	});

	/**
	 * 获取分 P 的显示时长字符串。
	 * @param videoPart - 分 P 数据。
	 * @returns 本地化的时长字符串，加载中或失败时显示占位符。
	 */
	function getDurationText(videoPart: VideoPartDto) {
		const seconds = videoPart.duration === undefined ? durations.value[videoPart.link] : videoPart.duration / 1000;
		return seconds === undefined ? Duration.placeholder : new Duration(seconds).toString();
	}

	/**
	 * 选中一个分 P。
	 * @param index - 分 P 在原始数组中的序号（从 1 开始）。
	 */
	function selectPart(index: number) {
		part.value = index;
	}

	const updateIndicatorWithoutAnimation = Symbol("updateIndicatorWithoutAnimation");
	const rowsBody = ref<HTMLTableSectionElement>();
	const indicator = ref<HTMLDivElement>();
	/** 指示器的最大长度，与纵向选项卡指示器一致。 */
	const INDICATOR_LENGTH = 16;
	let lastPositions: { top: number; bottom: number } | undefined;

	/**
	 * 查找指定序号分 P 的行元素。
	 * @param index - 分 P 在原始数组中的序号（从 1 开始）。
	 * @returns 行元素，不存在时为 undefined。
	 */
	function findRowEl(index: number) {
		return rowsBody.value?.querySelector<HTMLElement>(`tr[data-part="${index}"]`) ?? undefined;
	}

	/**
	 * 获取指示器的上下边缘位置。\
	 * 镜像纵向选项卡指示器的逻辑：指示器长度不超过 `maxLength`，并在行内垂直居中。
	 * @param item - 行元素。
	 * @param maxLength - 指示器的最大长度。
	 * @returns 指示器的上下边缘位置。
	 * @throws {ReferenceError} DOM 未完全初始化。
	 */
	function getIndicatorPositions(item: HTMLElement, maxLength: number) {
		if (!indicator.value?.parentElement) throw new ReferenceError("DOM 未完全初始化。");
		const {
			top: itemTop,
			bottom: itemBottom,
			height: itemHeight,
		} = item.getBoundingClientRect();
		const {
			top: containerTop,
			bottom: containerBottom,
		} = indicator.value.parentElement.getBoundingClientRect();
		const offset = (itemHeight - maxLength) / 2;
		return {
			top: (itemHeight <= maxLength ? itemTop : itemTop + offset) - containerTop,
			bottom: -(itemHeight <= maxLength ? itemBottom : itemBottom - offset) + containerBottom,
		};
	}

	/**
	 * 更新选中指示器的位置。\
	 * 镜像纵向选项卡指示器的动画：移动时前缘先行、后缘跟随；列表重渲染或首次放置时不播放动画。
	 * @param id - 当前选中的分 P 序号，缺省为当前值。
	 * @param prevId - 先前选中的分 P 序号，或指示放置方式的符号。
	 */
	async function updateIndicator(id?: number | typeof updateIndicatorWithoutAnimation, prevId?: number | typeof updateIndicatorWithoutAnimation) {
		id ??= part.value;
		if (!indicator.value) return;
		const indicatorStyle = indicator.value.style;
		const [prev, next] = ["top", "bottom"] as const;
		const style = {
			set [prev](value: number) { indicatorStyle[prev] = value + "px"; },
			set [next](value: number) { indicatorStyle[next] = value + "px"; },
		};
		if (typeof id !== "number" && typeof prevId !== "number") return; // 保证 id、prevId 至少有一个是 number 类型。
		const item = typeof id === "number" ? findRowEl(id) : undefined;
		if (!item) return;
		const itemPosEntry = getIndicatorPositions(item, INDICATOR_LENGTH);
		let prevItemPosEntry: ReturnType<typeof getIndicatorPositions> = undefined!;
		let movement: TabBarMovement = "none";
		let prevItem: HTMLElement | undefined = undefined;
		if (prevId === updateIndicatorWithoutAnimation || isPrefersReducedMotion())
			movement = "ignore";
		else {
			if (typeof prevId === "number") prevItem = findRowEl(prevId);
			if (prevItem) {
				prevItemPosEntry = getIndicatorPositions(prevItem, INDICATOR_LENGTH);
				movement = itemPosEntry[prev] >= prevItemPosEntry[prev] ? "next" : "previous";
			} else prevItemPosEntry = getIndicatorPositions(item, 0);
		}
		const setPosition1 = () => style[prev] = itemPosEntry[prev];
		const setPosition2 = () => style[next] = itemPosEntry[next];
		switch (movement) {
			case "previous":
				indicatorStyle.transitionProperty = "scale, left, top, right, bottom";
				setPosition1();
				setPosition2();
				break;
			case "next":
				indicatorStyle.transitionProperty = "scale, right, bottom, left, top";
				setPosition2();
				setPosition1();
				break;
			case "ignore":
				setPosition1();
				setPosition2();
				await setStyleWithoutTransition(indicatorStyle);
				break;
			default:
				style[prev] = prevItemPosEntry[prev];
				style[next] = prevItemPosEntry[next];
				await nextAnimationTick();
				setPosition1();
				setPosition2();
				break;
		}
		lastPositions = { top: itemPosEntry.top, bottom: itemPosEntry.bottom };
	}

	/**
	 * 选中的分 P 被过滤出列表时，将指示器在原位置收缩隐藏。\
	 * 镜像选项卡指示器的淡出状态：上下边缘向中心收缩为零长度。
	 */
	function fadeIndicatorOut() {
		if (!indicator.value || !lastPositions) return;
		const indicatorStyle = indicator.value.style;
		indicatorStyle.transitionProperty = "scale, top, bottom";
		indicatorStyle.top = lastPositions.top + INDICATOR_LENGTH / 2 + "px";
		indicatorStyle.bottom = lastPositions.bottom + INDICATOR_LENGTH / 2 + "px";
		lastPositions = undefined;
	}

	watch(part, (id, prevId) => updateIndicator(id, prevId));

	watch(items, async () => {
		await nextTick();
		if (findRowEl(part.value)) await updateIndicator(undefined, updateIndicatorWithoutAnimation);
		else fadeIndicatorOut();
	});

	onMounted(async () => {
		await nextTick();
		await updateIndicator(undefined, updateIndicatorWithoutAnimation);
	});
</script>

<template>
	<Comp>
		<div class="table-container">
			<table class="lite">
				<thead>
					<th
						v-for="(header, j) in headers"
						:key="header"
						v-ripple
						:width="colWidths[j]"
						:class="{ index: j === 0, title: j === 1, duration: j === 2 }"
						@click="() => sort(j)"
					>
						<span>{{ header }}</span>
						<Icon
							v-if="j === 0"
							name="chevron_up"
							:class="{
								ascending,
								descending: !ascending,
							}"
						/>
					</th>
					<tr class="shadow">
						<th v-for="(header, j) in headers" :key="header" :width="colWidths[j]">
							<div class="grip" :data-index="j" @pointerdown="onGripDown"></div>
						</th>
					</tr>
				</thead>
				<tbody ref="rowsBody">
					<tr
						v-for="item in items"
						:key="item.index"
						v-ripple
						:class="{ active: item.index === part }"
						:data-part="item.index"
						@click="selectPart(item.index)"
					>
						<td class="index" :width="colWidths[0]">P{{ item.index }}</td>
						<td class="title" :width="colWidths[1]">{{ item.videoPart.videoPartTitle }}</td>
						<td class="duration" :width="colWidths[2]">{{ getDurationText(item.videoPart) }}</td>
					</tr>
					<tr class="indicator-holder" aria-hidden="true">
						<td>
							<div ref="indicator" class="indicator"></div>
						</td>
					</tr>
				</tbody>
			</table>
		</div>
		<div class="filter">
			<TextBox v-model="filter" icon="filter_alt" :placeholder="$t('player.playlist.filter_placeholder')" />
		</div>
	</Comp>
</template>

<style scoped lang="scss">
	$item-height: 28px;
	$row-height: 36px;

	:comp {
		display: flex;
		flex-direction: column;
		flex-grow: 1;
		min-height: 0;
		color: c(icon-color);
	}

	.table-container {
		flex-grow: 1;
		min-height: 0;
		overflow: auto;
		overscroll-behavior: contain;
	}

	table {
		position: relative;
		display: block;
		width: fit-content;
		min-width: 100%;
		table-layout: fixed;
		background-color: c(main-bg);
		border-spacing: 0;

		thead,
		tbody {
			display: block;
			width: 100%;
		}

		thead {
			position: sticky;
			top: 0;
			z-index: 1;

			> th {
				cursor: pointer;

				&:is(:hover, :active) {
					background-color: c(hover-overlay) !important;
				}

				.icon {
					$transition: $fallback-transitions, rotate $ease-out-smooth 500ms;
					font-size: 16px;
					vertical-align: text-top;
					transform-style: preserve-3d;
					perspective: 250px;
					rotate: x 100grad;

					&.ascending {
						rotate: x 0grad;
						transition: $transition;
					}

					&.descending {
						rotate: x 200grad;
						transition: $transition;
					}
				}
			}

			.shadow {
				position: absolute;
				left: 0;
				height: 100%;
				overflow: clip;
				pointer-events: none;

				> th {
					overflow: visible;
					background-color: transparent;
					pointer-events: none;
				}
			}
		}

		th,
		td {
			position: relative;
			display: block;
			flex-shrink: 0;
			min-width: 60px;
			height: $item-height;
			padding: 4px 12px;
			padding-right: 0;
			overflow: clip;
			white-space: nowrap;
			text-align: left;
			text-overflow: ellipsis;
			transition: $fallback-transitions, width 0s;
		}

		thead,
		th {
			background-color: c(main-bg);
		}

		tbody {
			position: relative;

			tr {
				cursor: pointer;

				td {
					align-content: center;
					height: $row-height;
				}

				td:nth-of-type(1),
				td:nth-of-type(3) {
					font-feature-settings: "case" on;
					font-variant-numeric: tabular-nums;
				}

				td.duration {
					padding-right: 12px;
					text-align: right;
				}

				&.active {
					td.index {
						color: c(accent);
						font-weight: 600;
					}

					td.title {
						color: c(text-color);
					}
				}
			}
		}

		th.duration {
			padding-right: 12px;
			text-align: right;
		}

		thead,
		:deep(tr),
		thead > .shadow {
			display: flex;
			width: 100%;
			min-width: fit-content;
		}

		tr:hover {
			background-color: c(hover-overlay);
		}

		th .grip {
			@include flex-center;
			$click-width: 7px;
			position: absolute;
			top: 0;
			right: 0;
			z-index: $z-player-controller;
			width: $click-width;
			height: 100%;
			translate: calc(($click-width - 1px) / 2);
			opacity: 0;
			pointer-events: auto;
			touch-action: pan-y pinch-zoom;
			transition-duration: 1s;

			&::after {
				content: "";
				display: block;
				width: 1px;
				height: 100%;
				background-color: c(divider, 10%);
			}

			&:hover {
				cursor: w-resize;

				&::after {
					background-color: c(accent-hover);
				}
			}

			&:active {
				cursor: col-resize;

				&::after {
					width: 3px;
					background-color: c(accent);
				}
			}
		}

		thead:is(:hover, :active) {
			@include chip-shadow;

			.grip {
				opacity: 1;
				transition-duration: 500ms;
			}
		}
	}

	.indicator-holder {
		height: 0;
		pointer-events: none;

		&,
		&:hover {
			background-color: transparent;
		}

		td {
			width: 0;
			min-width: 0;
			height: 0;
			padding: 0;
			overflow: visible;
		}
	}

	.indicator {
		@include oval(right);
		@include enable-hardware-3d;
		$thickness: 3px;
		$pressed-scale: calc(10px / 16px);
		position: absolute;
		left: 0;
		z-index: 3;
		flex-shrink: 0;
		width: $thickness;
		background-color: c(accent);
		transition:
			scale 200ms $ease-out-expo 0s,
			--prev-x 300ms $ease-out-circ 0s,
			--prev-y 300ms $ease-out-circ 0s,
			--next-x 500ms $ease-in-out-material-emphasized 50ms,
			--next-x 500ms $ease-in-out-material-emphasized 50ms;

		tbody:has(tr.active:active:hover) & {
			scale: 1 $pressed-scale;
		}
	}

	.filter {
		display: flex;
		flex-shrink: 0;
		width: 100%;
		height: 36px;

		.text-box {
			--square: true;
			width: 100%;
		}
	}
</style>
