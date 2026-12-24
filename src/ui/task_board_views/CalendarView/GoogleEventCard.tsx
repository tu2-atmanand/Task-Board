import React from "react";
import { CalendarDays } from "lucide-react";
import type TaskBoard from "../../../../main.js";
import type { GoogleDayEntry } from "../../../services/google_calendar/CalendarEventLayout.js";
import { GoogleEventModal } from "../../../services/google_calendar/GoogleEventModal.js";
import { formatClockTime } from "../../../utils/TimeEstimate.js";
import { CalendarCardTypePill, useCalendarCardTooltip } from "./CalendarCardTooltip.js";
import { HALF_HOUR_MINUTES, TIMED_CARD_MIN_HEIGHT } from "./TaskCard.js";

export function GoogleEventCard({ plugin, entry, day, variant, rowHeight = 0, lane = 0, lanes = 1, onMove, suppressOpen }: {
	plugin: TaskBoard; entry: GoogleDayEntry; day: string;
	variant: "month" | "timed" | "allDay"; rowHeight?: number; lane?: number; lanes?: number;
	onMove?: (event: React.PointerEvent) => void;
	suppressOpen: (event: React.MouseEvent) => boolean;
}) {
	const { event, calendar, feed } = entry.google;
	const accent = feed ? { "--google-event-accent": calendar.backgroundColor } as React.CSSProperties : undefined;
	const title = event.summary || "Untitled event";
	const calendarName = calendar.summaryOverride || calendar.summary;
	const start = entry.startMinutes ?? 0;
	const end = entry.endMinutes ?? start;
	const time = entry.startMinutes === null ? "All day" : `${formatClockTime(Math.floor(start))} – ${formatClockTime(Math.floor(end))}`;
	const timed = variant === "timed";
	const tooltip = useCalendarCardTooltip();
	const kind = variant === "month" ? "Month" : timed ? "Timed" : "AllDay";
	return (
		<div className={`taskBoardCalendarCard taskBoardCalendar${kind}Task taskBoardCalendarGoogleEvent${onMove ? " is-draggable" : ""}`}
			onPointerDown={onMove}
			style={timed ? {
				...accent,
				left: `calc(${lane / lanes * 100}% + 3px)`,
				right: `calc(${(lanes - lane - 1) / lanes * 100}% + 3px)`,
				top: start / HALF_HOUR_MINUTES * rowHeight,
				height: Math.max(rowHeight, TIMED_CARD_MIN_HEIGHT, (end - start) / HALF_HOUR_MINUTES * rowHeight),
			} : accent}>
			<button className="taskBoardCalendarCardOpen" type="button" {...tooltip.buttonProps}
				onClick={event => { if (!suppressOpen(event)) new GoogleEventModal(plugin, day, entry.google).open(); }}>
				<span className="taskBoardCalendarCardHeading">
					<span className="taskBoardCalendarCardTitle"><CalendarDays size={12} aria-hidden="true" />{title}</span>
				</span>
				{timed && <span className="taskBoardCalendarCardTime">{time}</span>}
				<span className="taskBoardCalendarCardTypes"><CalendarCardTypePill type={feed ? "Read-only event" : "Google event"} /></span>
			</button>
			{tooltip.render(title, () => [
				["Time", time], ["Calendar", calendarName],
				...(event.location ? [["Location", event.location] as [string, string]] : []),
				...(event.recurringEventId ? [["Repeat", "Recurring event"] as [string, string]] : []),
			])}
		</div>
	);
}
