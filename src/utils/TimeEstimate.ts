import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../interfaces/Enums.js";
import { TimeEstimatePropertyTypes, type globalSettingsData } from "../interfaces/GlobalSettings.js";
import type { taskItem } from "../interfaces/TaskItem.js";
import { getUniversalDateFromTask } from "./DateTimeCalculations.js";

const minutesPerDay = 1440;

export function getDurationDateKey(settings: globalSettingsData): string | undefined {
	if (settings.timeEstimateProperty !== TimeEstimatePropertyTypes.Duration) return;
	return settings.taskProperties.find((property) =>
		property.key === settings.universalDate && property.type === PropertyTypeConfig.dateTime)?.key;
}

export function getDurationDate(settings: globalSettingsData, task: taskItem): number | undefined {
	const key = getDurationDateKey(settings);
	if (!key) return;
	const value = getUniversalDateFromTask(task, key);
	return typeof value === "number" && Number.isFinite(new Date(value).getTime()) ? value : undefined;
}

export function validDuration(value: unknown): number | undefined {
	const minutes = typeof value === "string" && value.trim() ? Number(value) : value;
	return typeof minutes === "number" && Number.isSafeInteger(minutes) && minutes > 0 ? minutes : undefined;
}

export function defaultDuration(settings: globalSettingsData): number {
	return validDuration(settings.taskProperties.find(({ key }) => key === Key.Duration)?.defaultValue) ?? 60;
}

/** Preserve saved estimates when switching modes; only default eligible tasks. */
export function withTimeEstimate(settings: globalSettingsData, task: taskItem): taskItem {
	if (getDurationDate(settings, task) === undefined) return task;
	return { ...task, [Key.Duration]: validDuration(task[Key.Duration]) ?? defaultDuration(settings) };
}

export function formatClockTime(minutes: number): string {
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Calendar schedules are local wall-clock times. */
export function calendarDurationFields(
	settings: globalSettingsData, day: Date, start: number, resizedDuration?: number,
): Partial<taskItem> | undefined {
	const key = getDurationDateKey(settings);
	if (!key) return;
	const duration = resizedDuration ?? defaultDuration(settings);
	const minute = Math.min(start, minutesPerDay - 1);
	const date = new Date(day);
	date.setHours(0, minute, 0, 0);
	return { [key]: +date, [Key.Duration]: duration, [Key.Time]: undefined };
}
