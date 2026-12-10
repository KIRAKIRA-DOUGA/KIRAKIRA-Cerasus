/**
 * 表格列宽拖拽调整。\
 * 在表头抓柄上按下并拖动即可调整对应列的宽度，拖动期间强制显示列调整光标。
 * @param colWidths - 各列宽度（像素）的响应式数组。
 * @param minWidth - 列最小宽度（像素），默认为 60。
 * @returns 抓柄的 pointerdown 事件处理函数。
 */
export function useTableColumnResize(colWidths: number[], minWidth: number = 60) {
	/**
	 * 拖拽抓柄逻辑处理。
	 * @param e - 指针事件（包括鼠标和触摸）。
	 */
	function onGripDown(e: PointerEvent) {
		const grip = e.target as HTMLDivElement;
		const index = +grip.dataset.index!;
		const th = grip.parentElement as HTMLTableCellElement;
		const gripWidth = grip.getBoundingClientRect().width;
		const thRect = th.getBoundingClientRect();
		const left = thRect.left;
		const x = e.pageX - left - grip.offsetLeft;
		forceCursor("col-resize");
		const pointerMove = (e: PointerEvent) => {
			colWidths[index] = Math.max(e.pageX - left - x + gripWidth, minWidth);
		};
		const pointerUp = (_e: PointerEvent) => {
			document.removeEventListener("pointermove", pointerMove);
			document.removeEventListener("pointerup", pointerUp);
			forceCursor(null);
		};
		document.addEventListener("pointermove", pointerMove);
		document.addEventListener("pointerup", pointerUp);
	}

	return { onGripDown };
}
