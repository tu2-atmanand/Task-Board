import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../interfaces/Enums.js";
import type { taskItem } from "../interfaces/TaskItem.js";
import type { globalSettingsData } from "../interfaces/GlobalSettings.js";
import { getDateTimeEpochFromDateValue, isDateOnlyEpoch } from "./DateTimeCalculations.js";

export const GANTT_DAY_MS = 86_400_000;

export function calendarDay(value: number, dateOnly: boolean): number {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return NaN;
	return dateOnly || isDateOnlyEpoch(value)
		? Math.floor(value / GANTT_DAY_MS)
		: Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / GANTT_DAY_MS;
}

export function localToday(): number {
	const now = new Date();
	return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / GANTT_DAY_MS;
}

export function getGanttDateProperties(settings: Pick<globalSettingsData, "taskProperties">) {
	return settings.taskProperties.filter(({ type }) => type === PropertyTypeConfig.date || type === PropertyTypeConfig.dateTime);
}

export function resolveGanttDateProperties(settings: Pick<globalSettingsData, "taskProperties" | "ganttStartProperty" | "ganttEndProperty" | "universalDate">, dateProperty?: string) {
	const properties = getGanttDateProperties(settings);
	const start = properties.find(({ key }) => key === settings.ganttStartProperty) ?? properties.find(({ key }) => key === String(Key.StartDate));
	const end = properties.find(({ key }) => key === settings.ganttEndProperty && key !== start?.key)
		?? [Key.EndDate, Key.StartDate].flatMap((fallback) => properties.filter(({ key }) => key === String(fallback) && key !== start?.key))[0];
	const universal = properties.find(({ key }) => key === settings.universalDate);
	return { start, end, universal, singleDay: properties.find(({ key }) => key === dateProperty) ?? universal };
}

export function readGanttDay(value: unknown, type: PropertyTypeConfig): number | undefined {
	if (typeof value !== "number") return undefined;
	const day = calendarDay(value, type === PropertyTypeConfig.date);
	return Number.isFinite(day) ? day : undefined;
}

export function projectGanttTask(task: taskItem, { start, end, singleDay }: ReturnType<typeof resolveGanttDateProperties>) {
	const from = start && readGanttDay(task[start.key], start.type);
	const to = end && readGanttDay(task[end.key], end.type);
	const first = from ?? to;
	if (first !== undefined) {
		const last = to ?? first;
		const range = [Math.min(first, last), Math.max(first, last)] as const;
		return { range, dateProperty: first === last ? (from !== undefined ? start : end) : undefined };
	}
	const day = singleDay && readGanttDay(task[singleDay.key], singleDay.type);
	return day === undefined ? undefined : { range: [day, day] as const, dateProperty: singleDay };
}

export function resolveGanttTaskRange(task: taskItem, fields: ReturnType<typeof resolveGanttDateProperties>) {
	return projectGanttTask(task, fields)?.range;
}

/** Use the existing local time of a timed property; otherwise retain the date-only convention. */
export function writeGanttDay(day: number, type: PropertyTypeConfig, previous: unknown): number {
	const noon = day * GANTT_DAY_MS + GANTT_DAY_MS / 2;
	if (type !== PropertyTypeConfig.dateTime || typeof previous !== "number" || !Number.isFinite(new Date(previous).getTime()) || isDateOnlyEpoch(previous)) return noon;
	const utc = new Date(noon);
	const local = new Date(previous);
	local.setFullYear(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
	return getDateTimeEpochFromDateValue(local);
}
