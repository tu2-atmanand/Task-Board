import React, { useRef } from "react";

const MIN_WIDTH = 20;
const MAX_WIDTH = 80;
const DEFAULT_WIDTH = 44;

export function clampGanttWidth(value = DEFAULT_WIDTH): number {
	return Number.isFinite(value) ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(value))) : DEFAULT_WIDTH;
}

interface Props {
	width: number;
	paneId: string;
	onPreview: (width: number | null) => void;
	onCommit: (width: number) => void;
}

export function GanttDivider({ width, paneId, onPreview, onCommit }: Props) {
	const drag = useRef<{ pointer: number; startX: number; width: number; totalWidth: number; direction: number } | null>(null);
	const getWidth = (event: React.PointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		return current && current.pointer === event.pointerId
			? clampGanttWidth(current.width + current.direction * (event.clientX - current.startX) / current.totalWidth * 100)
			: undefined;
	};
	const finish = () => {
		drag.current = null;
		onPreview(null);
	};

	return <div className="taskBoardGanttDivider" role="separator" tabIndex={0}
		aria-label="Resize Gantt chart" aria-controls={paneId} aria-orientation="vertical"
		aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width} aria-valuetext={`${width}%`}
		onPointerDown={(event) => {
			if (!event.isPrimary || event.button !== 0) return;
			const split = event.currentTarget.parentElement;
			if (!split?.clientWidth) return;
			event.preventDefault();
			event.currentTarget.focus({ preventScroll: true });
			event.currentTarget.setPointerCapture(event.pointerId);
			const rtl = split.ownerDocument.defaultView?.getComputedStyle(split).direction === "rtl";
			drag.current = { pointer: event.pointerId, startX: event.clientX, width, totalWidth: split.clientWidth, direction: rtl ? 1 : -1 };
		}}
		onPointerMove={(event) => {
			const next = getWidth(event);
			if (next !== undefined) onPreview(next);
		}}
		onPointerUp={(event) => {
			const next = getWidth(event);
			if (next === undefined) return;
			const initial = drag.current?.width;
			finish();
			if (next !== initial) onCommit(next);
		}}
		onPointerCancel={(event) => { if (drag.current?.pointer === event.pointerId) finish(); }}
		onLostPointerCapture={(event) => { if (drag.current?.pointer === event.pointerId) finish(); }}
		onKeyDown={(event) => {
			if (event.key === "Escape" && drag.current) {
				event.preventDefault();
				finish();
				return;
			}
			if (drag.current) return;
			const rtl = event.currentTarget.ownerDocument.defaultView?.getComputedStyle(event.currentTarget).direction === "rtl";
			const step = (event.shiftKey ? 5 : 1) * (rtl ? -1 : 1);
			const next = event.key === "Home" ? MIN_WIDTH : event.key === "End" ? MAX_WIDTH
				: event.key === "ArrowLeft" ? width + step : event.key === "ArrowRight" ? width - step : undefined;
			if (next === undefined) return;
			event.preventDefault();
			if (clampGanttWidth(next) !== width) onCommit(clampGanttWidth(next));
		}} />;
}
