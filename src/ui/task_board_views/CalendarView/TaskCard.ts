import { createElement, type MouseEvent, type PointerEvent } from "react";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import type { OccurrenceState } from "../../../core/managers/Recurrence/CalendarOccurrences.js";

export const HALF_HOUR_MINUTES = 30;

export interface CalendarTask {
	task: taskItem;
	dateKey: string;
	startMinutes: number | null;
	timeLabel?: string;
	endMinutes: number | null;
	state?: OccurrenceState;
	sessionId?: string;
}

/** Put overlapping timed cards side by side so each can be opened. */
export function layoutTimedCards(entries: CalendarTask[], minimumMinutes = HALF_HOUR_MINUTES) {
	const sorted = [...entries].sort((a, b) => a.startMinutes! - b.startMinutes!);
	const result: { entry: CalendarTask; lane: number; lanes: number }[] = [];
	let ends: number[] = [];
	let groupStart = 0;
	let groupEnd = 0;
	const finishGroup = () => {
		for (let index = groupStart; index < result.length; index++) result[index].lanes = ends.length;
	};
	for (const entry of sorted) {
		const start = entry.startMinutes!;
		const end = Math.max(start + minimumMinutes, entry.endMinutes ?? start);
		if (start >= groupEnd) {
			finishGroup();
			groupStart = result.length;
			groupEnd = 0;
			ends = [];
		}
		const available = ends.findIndex((end) => end <= start);
		const lane = available === -1 ? ends.length : available;
		ends[lane] = end;
		groupEnd = Math.max(groupEnd, end);
		result.push({ entry, lane, lanes: 1 });
	}
	finishGroup();
	return result;
}

interface Props {
	entry: CalendarTask;
	variant: "month" | "allDay" | "timed";
	rowHeight?: number;
	lane?: number;
	lanes?: number;
	onOpen: (event: MouseEvent) => void;
	onMove?: (event: PointerEvent) => void;
	onResize?: (event: PointerEvent, startSlot: number, endSlot: number) => void;
}

export default function TaskCard({ entry, variant, rowHeight = 0, lane = 0, lanes = 1, onOpen, onMove, onResize }: Props) {
	const { task, state } = entry;
	const title = task.title.replace(/^\s*[-*]\s*\[[^\]]\]\s*/, "").trim() || "Untitled task";
	const timed = variant === "timed";
	const time = timed ? entry.timeLabel : undefined;
	const start = entry.startMinutes ?? 0;
	const end = entry.endMinutes ?? start + HALF_HOUR_MINUTES;
	const status = state === "completed" ? "Completed occurrence" : state === "projection" ? "Projected occurrence" : undefined;
	const label = [title, time, status].filter(Boolean).join(" · ");
	const kind = variant === "month" ? "Month" : variant === "timed" ? "Timed" : "AllDay";

	return createElement("div", {
		className: `taskBoardCalendarCard taskBoardCalendar${kind}Task${state ? ` is-${state}` : ""}${entry.sessionId ? " is-actual" : ""}${onMove ? " is-draggable" : ""}`,
		style: timed ? {
			left: `calc(${lane / lanes * 100}% + 3px)`,
			right: `calc(${(lanes - lane - 1) / lanes * 100}% + 3px)`,
			top: (start / HALF_HOUR_MINUTES) * rowHeight,
			height: Math.max(entry.sessionId ? 22 : rowHeight, ((end - start) / HALF_HOUR_MINUTES) * rowHeight),
		} : undefined,
		onPointerDown: onMove,
	},
	createElement("button", {
		type: "button",
		className: "taskBoardCalendarCardOpen",
		"aria-label": label,
		title: label,
		onClick: onOpen,
	}, timed ? createElement("strong", null, title) : title, time && createElement("span", null, time)),
	timed && onResize && createElement("span", {
		className: "taskBoardCalendarResizeHandle",
		onPointerDown: (event: PointerEvent) => onResize(event,
			Math.floor(start / HALF_HOUR_MINUTES), Math.ceil(end / HALF_HOUR_MINUTES)),
		onClick: (event: MouseEvent) => event.stopPropagation(),
	}));
}
