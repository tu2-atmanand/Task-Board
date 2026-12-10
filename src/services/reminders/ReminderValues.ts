import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { taskItem, Reminder } from "../../interfaces/TaskItem.js";
import { readEventNoteLink } from "../google_calendar/GoogleEventNoteData.js";
import { GOOGLE_EVENT_START, googleEventStartInstant } from "../google_calendar/GoogleReminderTiming.js";
import { getReminderEpoch } from "../../utils/DateTimeCalculations.js";

/** TaskNotes uses due/scheduled; other values are Task Board property keys. */
export function reminderAnchorKey(relatedTo: string): string {
	return relatedTo === "due" ? Key.DueDate : relatedTo === "scheduled" ? Key.ScheduledDate : relatedTo;
}

export function reminderAnchorName(key: string): string {
	return key === Key.DueDate ? "due" : key === Key.ScheduledDate ? "scheduled" : key;
}

export function durationMilliseconds(value: string): number | undefined {
	const match = /^(-?)P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
	if (!match || !match.slice(2).some(Boolean)) return undefined;
	const [, sign, years, months, weeks, days, hours, minutes, seconds] = match;
	const ms = (((Number(years || 0) * 365 + Number(months || 0) * 30 + Number(weeks || 0) * 7 + Number(days || 0)) * 24 + Number(hours || 0)) * 60 + Number(minutes || 0)) * 60000 + Number(seconds || 0) * 1000;
	return Number.isFinite(ms) ? (sign ? -ms : ms) : undefined;
}

export interface ResolvedReminder { timestamp: number; reminder?: Reminder }
export function resolveReminders(task: taskItem, getDateType?: (key: string) => PropertyTypeConfig | undefined): ResolvedReminder[] {
	const value = task[Key.Reminder];
	if (typeof value === "number") return Number.isFinite(value) ? [{ timestamp: value }] : [];
	if (!Array.isArray(value)) return [];
	return value.flatMap((reminder): ResolvedReminder[] => {
		if (!reminder || typeof reminder !== "object" || typeof reminder.id !== "string") return [];
		let timestamp: number | undefined;
		if (reminder.type === "absolute") timestamp = getReminderEpoch(reminder.absoluteTime);
		else if (reminder.type === "relative" && reminder.relatedTo && reminder.offset) {
			const key = reminderAnchorKey(reminder.relatedTo);
			const start = key === GOOGLE_EVENT_START ? readEventNoteLink(task.googleCalendarEvent)?.event.start : undefined;
			const anchor = start ? googleEventStartInstant(start, start.timeZone) : task[key];
			const offset = durationMilliseconds(reminder.offset);
			if (typeof anchor === "number" && Number.isFinite(anchor) && offset !== undefined) {
				// Date-only cache values encode the calendar day at UTC noon. TaskNotes
				// interprets date-only anchors as local midnight.
				const date = new Date(anchor);
				const base = getDateType?.(key) === PropertyTypeConfig.date
					? new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()).getTime()
					: anchor;
				timestamp = base + offset;
			}
		}
		return timestamp !== undefined && Number.isFinite(timestamp) ? [{ timestamp, reminder }] : [];
	});
}

export function remindersForEditing(value: taskItem[Key.Reminder]): Reminder[] {
	if (Array.isArray(value)) return value.map(item => ({ ...item }));
	return typeof value === "number" && Number.isFinite(value)
		? [{ id: `rem_legacy_${value}`, type: "absolute", absoluteTime: new Date(value).toISOString() }]
		: [];
}
