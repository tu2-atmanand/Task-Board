export type DayWindow = { start: number; count: number };
export type GanttRange = readonly [start: number, end: number];
export type GanttDragMode = "draw" | "move" | "start" | "end";
export const GANTT_DAY_WIDTH = 30;
const INITIAL_DAYS = 60;
const PAGE_DAYS = 30;
const MAX_DAYS = 120;

export function initialDayWindow(today: number): DayWindow {
	return { start: today - INITIAL_DAYS / 2, count: INITIAL_DAYS };
}

export function extendDayWindow(window: DayWindow, side: "left" | "right"): DayWindow {
	const count = Math.min(MAX_DAYS, window.count + PAGE_DAYS);
	return { start: window.start + (side === "left" ? -PAGE_DAYS : window.count + PAGE_DAYS - count), count };
}

export function zoomDayWidth(width: number, delta: number): number {
	return Math.max(14, Math.min(90, width * Math.exp(-Math.max(-150, Math.min(150, delta)) * 0.004)));
}

export function ganttDragRange(mode: GanttDragMode, anchor: number, current: number, range: GanttRange): GanttRange {
	switch (mode) {
		case "move": {
			const delta = current - anchor;
			return [range[0] + delta, range[1] + delta];
		}
		case "start": return [Math.min(current, range[1]), range[1]];
		case "end": return [range[0], Math.max(current, range[0])];
		default: return [Math.min(anchor, current), Math.max(anchor, current)];
	}
}

type GanttPoint = { x: number; y: number };

/** Leave the source to the right and approach the target from the left. */
export function ganttDependencyPath(from: GanttPoint, to: GanttPoint) {
	const clearance = 12;
	const start = `M ${from.x} ${from.y}`;
	if (to.x - from.x >= 2 * clearance) {
		return `${start} H ${(from.x + to.x) / 2} V ${to.y} H ${to.x}`;
	}
	const lane = from.y === to.y ? from.y + clearance : (from.y + to.y) / 2;
	return `${start} H ${from.x + clearance} V ${lane} H ${to.x - clearance} V ${to.y} H ${to.x}`;
}
