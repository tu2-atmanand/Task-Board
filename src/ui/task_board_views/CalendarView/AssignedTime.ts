import { occurrenceOutcome, occurrenceDay, readModifiedInstances } from "../../../core/managers/Recurrence/Instances.js";
import { format } from "date-fns";
import type TaskBoard from "../../../../main.js";
import type { taskItem, taskJsonMerged } from "../../../interfaces/TaskItem.js";
import { DEFAULT_TASK_CACHE_KEYS, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import { calendarOccurrences } from "../../../core/managers/Recurrence/CalendarOccurrences.js";
import { isTaskNotePresentInTags, projectTaskInstance, recurringNoteFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";
import { formatDateStringAsPerSettings } from "../../../utils/DateTimeCalculations.js";
import { defaultDuration, formatClockTime, getDurationDate, validDuration } from "../../../utils/TimeEstimate.js";
import { HALF_HOUR_MINUTES, type CalendarTask } from "./TaskCard.js";

import { parseClockTime } from "../../../utils/ClockTime.js";
import { getTaskSchedule } from "../../../services/google_calendar/TaskSchedule.js";
import { mappedNoteSchedule } from "../../../services/google_calendar/GoogleEventNoteSchedule.js";
import { readEventNoteLink } from "../../../services/google_calendar/GoogleEventNoteData.js";
import { googleEventsByDay } from "../../../services/google_calendar/CalendarEventLayout.js";

const getTaskTimeRange = (value: string): { start: number; end: number } | null => {
	if (!value.trim()) return null;
	const range = value.split(/\s*[-–]\s*/);
	const start = parseClockTime(range[0] ?? "");
	if (start === null) return null;

	const parsedEnd = range.length > 1 ? parseClockTime(range[1] ?? "") : null;
	const end = parsedEnd !== null && parsedEnd > start ? parsedEnd : start + HALF_HOUR_MINUTES;
	return { start, end: Math.min(end, 24 * 60) };
};

export function assignedTimeByDay(plugin: TaskBoard, tasks: taskJsonMerged, from: string, to: string, today: string) {
	const settings = plugin.settings.data;
	const showOccurrences = settings.calendarView?.calendarShowRecurringOccurrences ?? false;
	const showCompleted = settings.calendarView?.calendarShowCompletedTasks ?? true;
	const grouped = new Map<string, CalendarTask[]>();
	const taskDate = (task: taskItem, key: DEFAULT_TASK_CACHE_KEYS) => {
		const value = task[key];
		if (typeof value !== "number" || !Number.isFinite(value) ||
			Number.isNaN(new Date(value).getTime())) return undefined;
		const property = settings.taskProperties.find((item) => item.key === key);
		return property?.type === PropertyTypeConfig.date
			? formatDateStringAsPerSettings(value, "yyyy-MM-dd")
			: format(value, "yyyy-MM-dd");
	};
	const add = (task: taskItem, finished: boolean) => {
		const rule = task[DEFAULT_TASK_CACHE_KEYS.Recurrence];
		const recurring = rule && isTaskNotePresentInTags(settings.taskNoteIdentifierTag, task.tags ?? []);
		const append = (item: taskItem, dateKey: string, state?: CalendarTask["state"]) => {
			if (dateKey < from || dateKey > to || (state === "completed" || state === "cancelled" || state === "skipped") && !showCompleted) return;
			const dateTime = getDurationDate(settings, item);
			const start = dateTime === undefined ? undefined : new Date(dateTime).getHours() * 60 + new Date(dateTime).getMinutes();
			const duration = validDuration(item.duration) ?? defaultDuration(settings);
			const time = start === undefined ? getTaskTimeRange(item.time ?? "") : { start, end: Math.min(start + duration, 1440) };
			const entries = grouped.get(dateKey) ?? [];
			entries.push({ task: item, dateKey, state, timeLabel: start === undefined ? item.time : `${formatClockTime(start)} · ${duration} min`, startMinutes: time?.start ?? null, endMinutes: time?.end ?? null });
			grouped.set(dateKey, entries);
		};
		const eventNote = readEventNoteLink(task.googleCalendarEvent);
		if (eventNote && !recurring) {
			if (finished && !showCompleted) return;
			const local = getTaskSchedule(settings, task, false);
			const schedule = mappedNoteSchedule(eventNote, local);
			const event = { id: eventNote.eventId, ...schedule };
			for (const [day, rows] of googleEventsByDay([{
				calendar: { id: eventNote.calendarId, summary: "", accessRole: "reader" }, event,
			}], from, to)) {
				const groupedEntries = grouped.get(day) ?? [];
				for (const row of rows) {
					const timeLabel = row.startMinutes === null ? undefined
						: `${formatClockTime(Math.floor(row.startMinutes))} – ${formatClockTime(Math.floor(row.endMinutes ?? row.startMinutes))}`;
					groupedEntries.push({ task, dateKey: day, startMinutes: row.startMinutes, endMinutes: row.endMinutes, timeLabel, googleEventNote: true });
				}
				grouped.set(day, groupedEntries);
			}
			return;
		}
		if (!recurring) {
			const dateTime = getDurationDate(settings, task);
			const linkedBoundary = plugin.googleCalendar?.hasLink(task) ? getTaskSchedule(settings, task, false)?.start : undefined;
			const linkedDate = linkedBoundary?.date ?? (linkedBoundary?.dateTime ? format(new Date(linkedBoundary.dateTime), "yyyy-MM-dd") : undefined);
			const date = linkedDate ?? (dateTime !== undefined ? format(dateTime, "yyyy-MM-dd") :
				taskDate(task, DEFAULT_TASK_CACHE_KEYS.StartDate) ?? taskDate(task, DEFAULT_TASK_CACHE_KEYS.ScheduledDate) ?? taskDate(task, DEFAULT_TASK_CACHE_KEYS.DueDate));
			if (date && (!finished || showCompleted)) append(task, date);
			return;
		}
		const current = occurrenceDay(settings, task);
		if (!current) return;
		const modified = readModifiedInstances(recurringNoteFrontmatter(plugin, task));
		for (const [instance, row] of modified) {
			if (!showOccurrences && instance !== current) continue;
			const item = projectTaskInstance(plugin, task, instance, row);
			append(item, occurrenceDay(settings, item) ?? instance,
				occurrenceOutcome(settings, row) ?? (instance === current ? finished ? "completed" : "current" : "projection"));
		}
		const occurrences = showOccurrences ? calendarOccurrences({
			rule, anchor: task.recurrenceAnchor, current, scheduled: current, finished, from, to, today,
			skippedInstances: [...modified.values()].filter(row => occurrenceOutcome(settings, row) === "skipped").map(row => row.instance),
		}) : new Map([[current, finished ? "completed" as const : "current" as const]]);
		for (const [day, state] of occurrences) if (!modified.has(day)) append(projectTaskInstance(plugin, task, day), day, state);

	};
	tasks.Pending.forEach((task) => add(task, false));
	tasks.Completed.forEach((task) => add(task, true));
	for (const entries of grouped.values()) {
		entries.sort((a, b) => Number(a.state === "projection") - Number(b.state === "projection"));
	}
	return grouped;
}
