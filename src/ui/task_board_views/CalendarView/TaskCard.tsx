import { pauseSeconds } from "../../../core/managers/Pomodoro/TimeEntries.js";
import type React from "react";
import { createElement, useId, useState, type MouseEvent, type PointerEvent } from "react";
import type { taskItem, TaskTimeSession } from "../../../interfaces/TaskItem.js";
import type { OccurrenceState } from "../../../core/managers/Recurrence/CalendarOccurrences.js";

import { Play } from "lucide-react";
import { GanttBarTooltip, useTooltipReady } from "../TableView/GanttBarTooltip.js";
import { calendarCardDetails } from "./CardDetails.js";

export const HALF_HOUR_MINUTES = 30;
export const ACTUAL_CARD_MIN_HEIGHT = 54;
export const PROPERTY_CARD_MIN_HEIGHT = 68;

export interface CalendarTask {
	task: taskItem;
	dateKey: string;
	startMinutes: number | null;
	timeLabel?: string;
	endMinutes: number | null;
	state?: OccurrenceState;
	sessionId?: string;
	session?: TaskTimeSession;
	googleEventNote?: boolean;
}

/** Put overlapping timed cards side by side so each can be opened. */
export function layoutTimedCards<T extends Pick<CalendarTask, "startMinutes" | "endMinutes">>(entries: T[], minimumMinutes: number | ((entry: T) => number) = HALF_HOUR_MINUTES) {
	const sorted = [...entries].sort((a, b) => a.startMinutes! - b.startMinutes!);
	const result: { entry: T; lane: number; lanes: number }[] = [];
	let ends: number[] = [];
	let groupStart = 0;
	let groupEnd = 0;
	const finishGroup = () => {
		for (let index = groupStart; index < result.length; index++) result[index].lanes = ends.length;
	};
	for (const entry of sorted) {
		const start = entry.startMinutes!;
		const minimum = typeof minimumMinutes === "function" ? minimumMinutes(entry) : minimumMinutes;
		const end = Math.max(start + minimum, entry.endMinutes ?? start);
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
	properties?: React.ReactNode;
	onOpen: (event: MouseEvent) => void;
	onContextMenu?: (event: MouseEvent<HTMLButtonElement>) => void;
	onStartFocus?: () => Promise<void>;
	onMove?: (event: PointerEvent) => void;
	onResize?: (event: PointerEvent, startSlot: number, endSlot: number) => void;
}

export default function TaskCard({ entry, variant, rowHeight = 0, lane = 0, lanes = 1, properties, onOpen, onContextMenu, onStartFocus, onMove, onResize }: Props) {
	const { task, state } = entry;
	const title = task.title.replace(/^\s*[-*]\s*\[[^\]]\]\s*/, "").trim() || "Untitled task";
	const timed = variant === "timed";
	const time = timed ? entry.timeLabel : undefined;
	const tooltipId = useId();
	const [anchor, setAnchor] = useState<HTMLButtonElement>();
	const [hover, setHover] = useState(false);
	const [focused, setFocused] = useState(false);
	const [dismissed, setDismissed] = useState(false);
	const tooltipAnchor = timed && !dismissed && (hover || focused) ? anchor : undefined;
	const showTooltip = useTooltipReady(tooltipAnchor, focused);
	const details = showTooltip ? calendarCardDetails(entry) : undefined;
	const start = entry.startMinutes ?? 0;
	const end = entry.endMinutes ?? start + HALF_HOUR_MINUTES;
	const status = state === "completed" ? "Completed occurrence" : state === "cancelled" ? "Cancelled occurrence" : state === "skipped" ? "Skipped occurrence" : state === "projection" ? "Projected occurrence" : undefined;
	const label = [title, time, status].filter(Boolean).join(" · ");
	const kind = variant === "month" ? "Month" : variant === "timed" ? "Timed" : "AllDay";

	return createElement("div",
		{
			className: `taskBoardCalendarCard taskBoardCalendar${kind}Task${state ? ` is-${state}` : ""}${entry.sessionId ? " is-actual" : ""}${entry.googleEventNote ? " taskBoardCalendarGoogleEvent" : ""}${onMove ? " is-draggable" : ""}`,
			style: timed ? {
				left: `calc(${lane / lanes * 100}% + 3px)`,
				right: `calc(${(lanes - lane - 1) / lanes * 100}% + 3px)`,
				top: (start / HALF_HOUR_MINUTES) * rowHeight,
				height: Math.max(entry.sessionId ? ACTUAL_CARD_MIN_HEIGHT : properties ? Math.max(rowHeight, PROPERTY_CARD_MIN_HEIGHT) : rowHeight, ((end - start) / HALF_HOUR_MINUTES) * rowHeight),
			} : undefined,
			onPointerDown: onMove,
			onPointerLeave: timed ? () => setHover(false) : undefined,
		},
		createElement("button",
			{
				type: "button",
				className: "taskBoardCalendarCardOpen",
				"aria-label": timed ? undefined : label,
				title: timed ? undefined : label,
				"aria-describedby": showTooltip ? tooltipId : undefined,
				onPointerEnter: timed ? (event: PointerEvent<HTMLButtonElement>) => {
					if (event.pointerType === "touch" || event.buttons) return;
					setAnchor(event.currentTarget); setHover(true); setDismissed(false);
				} : undefined,
				onFocus: timed ? (event: React.FocusEvent<HTMLButtonElement>) => {
					if (!event.currentTarget.matches(":focus-visible")) return;
					setAnchor(event.currentTarget); setFocused(true); setDismissed(false);
				} : undefined,
				onBlur: timed ? () => setFocused(false) : undefined,
				onPointerDown: timed ? () => setDismissed(true) : undefined,
				onKeyDown: timed ? (event: React.KeyboardEvent) => { if (event.key === "Escape") setDismissed(true); } : undefined,
				onClick: onOpen,
				onContextMenu,
			},
			timed ?
				createElement("strong", null, title) :
				<span className="taskBoardCalendarCardTitle">{title}</span>,
			time && <span className="taskBoardCalendarCardTime">{time}</span>,
			timed && entry.session && <span className="taskBoardCalendarPause">Paused {Number((pauseSeconds(entry.session.pauseTotal) / 60).toFixed(1))} min</span>,
			timed && onMove && properties
		),
		onStartFocus && <button type="button" className="clickable-icon taskBoardCalendarStartFocus"
			aria-label="Start focus" title="Start focus" onPointerEnter={() => setHover(false)}
			onPointerDown={event => { event.stopPropagation(); setDismissed(true); }}
			onDoubleClick={event => event.stopPropagation()}
			onClick={event => { event.stopPropagation(); void onStartFocus(); }}>
			<Play size={13} aria-hidden="true" />
		</button>,
		showTooltip && anchor && details &&
		<GanttBarTooltip id={tooltipId} anchor={anchor} title={title} detail={<span className="taskBoardCalendarTooltipDetails">{details.map(([key, value]) => <span key={key}><b>{key}</b> {value}</span>)}</span>} />,
		timed && onResize && createElement("span",
			{
				className: "taskBoardCalendarResizeHandle",
				onPointerDown: (event: PointerEvent) => onResize(event,
					Math.floor(start / HALF_HOUR_MINUTES), Math.ceil(end / HALF_HOUR_MINUTES)),
				onClick: (event: MouseEvent) => event.stopPropagation(),
			}
		)
	);
}
