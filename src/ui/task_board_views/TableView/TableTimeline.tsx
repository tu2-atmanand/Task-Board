import React from "react";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import type { SupportedPropertiesConfig } from "../../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { isDateOnlyEpoch } from "../../../utils/DateTimeCalculations.js";

const dayMs = 86_400_000;
const formatDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export function calendarDay(value: number, dateOnly: boolean): number {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return NaN;
	return dateOnly || isDateOnlyEpoch(value)
		? Math.floor(value / dayMs)
		: Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / dayMs;
}

export function localToday(): number {
	const now = new Date();
	return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / dayMs;
}

export function buildTableTimeline(tasks: readonly taskItem[], properties: SupportedPropertiesConfig[], today: number) {
	const dateOnly = new Set(properties.filter((property) => property.type === PropertyTypeConfig.date).map(({ key }) => key));
	const read = (task: taskItem, key: Key) => {
		const value = task[key];
		if (typeof value !== "number") return undefined;
		const day = calendarDay(value, dateOnly.has(key));
		return Number.isFinite(day) ? day : undefined;
	};
	const ranges = new Map<taskItem, [number, number]>();
	let first = Infinity;
	let last = -Infinity;
	for (const task of tasks) {
		const start = read(task, Key.StartDate) ?? read(task, Key.ScheduledDate);
		const due = read(task, Key.DueDate);
		if (start === undefined && due === undefined) continue;
		const from = start ?? due!;
		const to = due ?? from;
		const range: [number, number] = [Math.min(from, to), Math.max(from, to)];
		ranges.set(task, range);
		first = Math.min(first, range[0]);
		last = Math.max(last, range[1]);
	}
	if (!ranges.size) return null;
	const start = first - 1;
	const days = Math.max(last - start + 2, 7);
	const position = (day: number) => (day - start) / days * 100;
	const marks = [...new Set(Array.from({ length: 4 }, (_, index) => start + Math.round(index * (days - 1) / 3)))];
	return { ranges, position, marks, today: today >= start && today < start + days ? position(today + 0.5) : undefined };
}

export type TableTimeline = NonNullable<ReturnType<typeof buildTableTimeline>>;

export function TimelineScale({ timeline }: { timeline: TableTimeline | null }) {
	if (!timeline) return <span>No scheduled dates</span>;
	return <div className="taskBoardTableTimelineScale">{timeline.marks.map((day) => (
		<span key={day} style={{ left: `${timeline.position(day)}%` }}>{formatDay.format(day * dayMs)}</span>
	))}</div>;
}

export function TimelineCell({ timeline, task, completed }: { timeline: TableTimeline | null; task: taskItem; completed: boolean }) {
	const range = timeline?.ranges.get(task);
	if (!timeline || !range) return null;
	const [from, to] = range;
	const description = from === to ? formatDay.format(from * dayMs) : `${formatDay.format(from * dayMs)} to ${formatDay.format(to * dayMs)}`;
	return <div className="taskBoardTableTimelineTrack" aria-label={description} title={description}>
		{timeline.marks.map((day) => <span key={day} className="taskBoardTableTimelineTick" style={{ left: `${timeline.position(day)}%` }} />)}
		{timeline.today !== undefined && <span className="taskBoardTableTimelineToday" style={{ left: `${timeline.today}%` }} />}
		<span className={`taskBoardTableTimelineBar${completed ? " is-completed" : ""}${from === to ? " is-milestone" : ""}`}
			style={{ left: `${timeline.position(from + (from === to ? 0.5 : 0))}%`, width: from === to ? undefined : `${timeline.position(to + 1) - timeline.position(from)}%` }} />
	</div>;
}
