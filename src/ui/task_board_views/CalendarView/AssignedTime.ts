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

export const parseClockTime = (value: string): number | null => {
	const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
	if (!match) return null;

	let hours = Number(match[1]);
	const minutes = Number(match[2] ?? "0");
	const meridiem = match[3]?.toLowerCase();
	if (minutes > 59) return null;

	if (meridiem) {
		if (hours < 1 || hours > 12) return null;
		hours = (hours % 12) + (meridiem === "pm" ? 12 : 0);
	} else if (hours === 24 && minutes === 0) {
		return 24 * 60;
	} else if (hours > 23) {
		return null;
	}

	return hours * 60 + minutes;
};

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
	const showOccurrences = settings.calendarShowRecurringOccurrences ?? false;
	const showCompleted = settings.calendarShowCompletedTasks ?? true;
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
		if (!recurring) {
			const dateTime = getDurationDate(settings, task);
			const date = dateTime !== undefined ? format(dateTime, "yyyy-MM-dd") :
				taskDate(task, DEFAULT_TASK_CACHE_KEYS.StartDate) ?? taskDate(task, DEFAULT_TASK_CACHE_KEYS.ScheduledDate) ?? taskDate(task, DEFAULT_TASK_CACHE_KEYS.DueDate);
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
