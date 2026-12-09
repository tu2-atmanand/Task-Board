import { addDays, format } from "date-fns";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../interfaces/Enums.js";
import { TimeEstimatePropertyTypes, type globalSettingsData } from "../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { formatDateStringAsPerSettings, getDateOnlyEpochFromLocalDate, getUniversalDateFromTask } from "../../utils/DateTimeCalculations.js";
import { parseClockTime } from "../../utils/ClockTime.js";
import { formatClockTime, validDuration } from "../../utils/TimeEstimate.js";
import type { Boundary, GoogleEventFields } from "./GoogleCalendarApi.js";

export type Schedule = { start: Boundary; end: Boundary };
export type TaskSchedule = Schedule & { kind: "duration" | "time" | "date" | "date-time" };
const DAY_FORMAT = "yyyy-MM-dd";
const DEFAULT_MINUTES = 30;

function timed(start: Date, end: Date) {
	return !Number.isFinite(+start) || !Number.isFinite(+end) || +end <= +start
		? undefined : { start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } };
}

export function getTaskSchedule(settings: globalSettingsData, task: taskItem, automatic: boolean): TaskSchedule | undefined {
	const property = settings.taskProperties.find(p => p.key === settings.universalDate);
	const value = getUniversalDateFromTask(task, settings.universalDate);
	if (value === undefined || !Number.isFinite(new Date(value).getTime()) || task.recurrenceInstance) return;
	const dateTime = property?.type === PropertyTypeConfig.dateTime;
	if (!dateTime && property?.type !== PropertyTypeConfig.date) return;
	const day = dateTime ? new Date(value) : new Date(`${formatDateStringAsPerSettings(value, DAY_FORMAT)}T00:00:00`);
	if (!Number.isFinite(+day)) return;
	const duration = dateTime ? validDuration(task[Key.Duration]) : undefined;
	const [startValue = "", endValue = ""] = (task[Key.Time] ?? "").split(/\s*[-–]\s*/);
	const startMinute = parseClockTime(startValue);
	const endMinute = parseClockTime(endValue);
	const hasTime = startMinute !== null && startMinute < 1440;
	if (duration !== undefined && (!hasTime || settings.timeEstimateProperty === TimeEstimatePropertyTypes.Duration)) {
		const schedule = timed(day, new Date(+day + duration * 60_000));
		return schedule && { ...schedule, kind: "duration" };
	}
	if (hasTime) {
		const start = new Date(day);
		const end = new Date(day);
		start.setHours(0, startMinute, 0, 0);
		const endClock = endMinute !== null && endMinute !== startMinute ? endMinute : startMinute + DEFAULT_MINUTES;
		end.setHours(0, endClock < startMinute ? endClock + 1440 : endClock, 0, 0);
		const schedule = timed(start, end);
		return schedule && { ...schedule, kind: "time" };
	}
	if (automatic) return;
	if (dateTime) {
		const schedule = timed(day, new Date(+day + DEFAULT_MINUTES * 60_000));
		return schedule && { ...schedule, kind: "date-time" };
	}
	return { start: { date: format(day, DAY_FORMAT) }, end: { date: format(addDays(day, 1), DAY_FORMAT) }, kind: "date" };
}

/** Compare instants rather than RFC3339 spellings (Google often returns a different offset). */
export function scheduleKey(event: GoogleEventFields) {
	const value = (b?: Boundary) => b?.date ?? (b?.dateTime ? Date.parse(b.dateTime) : null);
	return JSON.stringify([value(event.start), value(event.end)]);
}

/** Only pull schedules that the original task representation can round trip. */
export function scheduleToTaskFields(settings: globalSettingsData, local: TaskSchedule, event: GoogleEventFields): Partial<taskItem> | undefined {
	const key = settings.universalDate;
	const dateTime = settings.taskProperties.some(p => p.key === key && p.type === PropertyTypeConfig.dateTime);
	if (local.kind === "date") {
		if (!event.start?.date || !event.end?.date) return;
		const day = new Date(`${event.start.date}T00:00:00`);
		if (!Number.isFinite(+day) || format(addDays(day, 1), DAY_FORMAT) !== event.end.date) return;
		return { [key]: getDateOnlyEpochFromLocalDate(day) };
	}
	if (!event.start?.dateTime || !event.end?.dateTime) return;
	const start = new Date(event.start.dateTime);
	const end = new Date(event.end.dateTime);
	const duration = (+end - +start) / 60_000;
	if (!Number.isInteger(duration) || duration <= 0) return;
	if (local.kind === "duration" || local.kind === "date-time") return { [key]: +start, [Key.Duration]: duration };
	const day = format(start, DAY_FORMAT);
	const midnight = new Date(start);
	midnight.setHours(0, 0, 0, 0);
	const nextMidnight = addDays(midnight, 1);
	const startMinute = start.getHours() * 60 + start.getMinutes();
	const endDay = format(end, DAY_FORMAT);
	const endMinute = +end === +nextMidnight ? 1440 : end.getHours() * 60 + end.getMinutes();
	if (start.getSeconds() || start.getMilliseconds() || end.getSeconds() || end.getMilliseconds() ||
		(endDay === day ? endMinute <= startMinute
			: endDay !== format(nextMidnight, DAY_FORMAT) || (endMinute >= startMinute && endMinute !== 1440))) return;
	return {
		[key]: dateTime ? +start : getDateOnlyEpochFromLocalDate(start),
		[Key.Time]: `${formatClockTime(startMinute)} - ${formatClockTime(endMinute)}`,
	};
}
