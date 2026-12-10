import type { PlaybackRange } from "./types";

/**
 * 合并相邻或重叠的时间区间。
 * @param ranges - 原始区间。
 * @returns 按开始时间排序并合并后的区间。
 */
export function mergeRanges(ranges: PlaybackRange[]): PlaybackRange[] {
	const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
	const merged: PlaybackRange[] = [];
	for (const range of sorted) {
		const last = merged.at(-1);
		if (last && range[0] <= last[1] + 0.05) last[1] = Math.max(last[1], range[1]);
		else merged.push([range[0], range[1]]);
	}
	return merged;
}

/**
 * 计算两组时间区间的交集。
 * @param first - 第一组区间。
 * @param second - 第二组区间。
 * @returns 交集区间。
 */
export function intersectRanges(first: PlaybackRange[], second: PlaybackRange[]): PlaybackRange[] {
	const result: PlaybackRange[] = [];
	for (const a of first)
		for (const b of second) {
			const start = Math.max(a[0], b[0]);
			const end = Math.min(a[1], b[1]);
			if (end > start) result.push([start, end]);
		}
	return mergeRanges(result);
}

/**
 * 计算从指定时间起连续缓冲的结束时间，相邻区间视为连续。
 * @param ranges - 缓冲区间。
 * @param time - 播放位置（秒）。
 * @returns 连续缓冲的结束时间（秒），未缓冲时返回 `time`。
 */
export function continuousBufferedEnd(ranges: PlaybackRange[], time: number) {
	let end = time;
	for (const range of mergeRanges(ranges))
		if (range[0] <= end + 0.1 && range[1] > end) end = range[1];
	return end;
}

/**
 * 两组时间区间是否完全相同？
 * @param a - 第一组区间。
 * @param b - 第二组区间。
 * @returns 是否相同？
 */
export function rangesEqual(a: PlaybackRange[], b: PlaybackRange[]) {
	return a.length === b.length && a.every((range, index) => range[0] === b[index][0] && range[1] === b[index][1]);
}

/**
 * 将时间区间数组转换为 `TimeRanges` 兼容对象。
 * @param ranges - 时间区间。
 * @returns `TimeRanges` 兼容对象。
 */
export function toTimeRanges(ranges: PlaybackRange[]): TimeRanges {
	return {
		length: ranges.length,
		start: index => ranges[index]?.[0] ?? NaN,
		end: index => ranges[index]?.[1] ?? NaN,
	};
}

/**
 * 将 `TimeRanges` 转换为时间区间数组。
 * @param timeRanges - 媒体元素的缓冲区间。
 * @returns 时间区间数组。
 */
export function fromTimeRanges(timeRanges: TimeRanges): PlaybackRange[] {
	return Array.from({ length: timeRanges.length }, (_, index): PlaybackRange => [timeRanges.start(index), timeRanges.end(index)]);
}
