import { format } from "date-fns";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { globalSettingsData } from "../../interfaces/GlobalSettings.js";
import type { Reminder, taskItem } from "../../interfaces/TaskItem.js";
import { durationMilliseconds, reminderAnchorKey, resolveReminders } from "../reminders/ReminderValues.js";
import type { Boundary, GoogleReminderOverride, GoogleReminders } from "./GoogleCalendarApi.js";
import { GoogleCalendarError } from "./GoogleOAuth.js";

import { GOOGLE_EVENT_START, googleEventStartInstant } from "./GoogleReminderTiming.js";

export { GOOGLE_EVENT_START } from "./GoogleReminderTiming.js";

const MINUTE = 60_000;
const MAX_MINUTES = 40_320;
const MAX_OVERRIDES = 5;

export function fromGoogleReminders(reminders?: GoogleReminders): Reminder[] | undefined {
	if (reminders?.useDefault !== false) return undefined;
	return (reminders.overrides ?? []).map(({ method, minutes }) => ({
		id: `google_${method}_${minutes}`,
		type: "relative",
		relatedTo: GOOGLE_EVENT_START,
		offset: minutes === 0 ? "PT0M" : `-PT${minutes}M`,
		googleMethod: method,
	}));
}

// A date-only Start Date on the same day as a timed event identifies that event's start.
function usesTimedEventStart(task: taskItem, start: Boundary | undefined, properties: globalSettingsData["taskProperties"]) {
	if (!start?.dateTime || properties.find(property => property.key === Key.StartDate)?.type !== PropertyTypeConfig.date) return false;
	const anchor = task[Key.StartDate];
	const eventStart = Date.parse(start.dateTime);
	return typeof anchor === "number" && Number.isFinite(+new Date(anchor)) && Number.isFinite(eventStart) &&
		new Date(anchor).toISOString().slice(0, 10) === format(eventStart, "yyyy-MM-dd");
}

export function toGoogleReminderOverrides(
	task: taskItem, start: Boundary, properties: globalSettingsData["taskProperties"], calendarZone?: string,
): GoogleReminderOverride[] {
	const value = task[Key.Reminder];
	const reminders = Array.isArray(value) ? value : typeof value === "number" ? [value] : [];
	const resolve = (key: string) => properties.find(property => property.key === key)?.type;
	const timedStart = usesTimedEventStart(task, start, properties);
	const overrides = new Map<string, GoogleReminderOverride>();
	for (const reminder of reminders) {
		let before: number;
		if (typeof reminder === "object" && reminder?.type === "relative" && (reminder.relatedTo === GOOGLE_EVENT_START || (timedStart && reminder.relatedTo === Key.StartDate && typeof reminder.id === "string"))) {
			before = -(durationMilliseconds(reminder.offset ?? "") ?? NaN) / MINUTE;
		} else {
			const resolved = resolveReminders({ ...task, [Key.Reminder]: typeof reminder === "number" ? reminder : [reminder] }, resolve)[0];
			if (!resolved) throw new GoogleCalendarError("Set a valid date and time for each reminder before syncing it to Google.", 409);
			before = (googleEventStartInstant(start, calendarZone) - resolved.timestamp) / MINUTE;
		}
		if (!Number.isInteger(before) || before < 0 || before > MAX_MINUTES)
			throw new GoogleCalendarError("Google reminders must be a whole number of minutes from the event start up to 4 weeks before it.", 409);
		const method = typeof reminder === "object" && reminder?.googleMethod === "email" ? "email" : "popup";
		overrides.set(`${method}:${before}`, { method, minutes: before || 0 });
	}
	if (overrides.size > MAX_OVERRIDES)
		throw new GoogleCalendarError("Google Calendar supports up to five reminders per event.", 409);
	return [...overrides.values()].sort((a, b) => a.minutes - b.minutes || a.method.localeCompare(b.method));
}

/** Capture the inputs that can change Google's notification minutes, not the reminder labels or IDs. */
export function noteReminderKey(task: taskItem, start?: Boundary, properties?: globalSettingsData["taskProperties"]): string {
	const value = task[Key.Reminder];
	const startKey = start?.date ?? (start?.dateTime ? Date.parse(start.dateTime) : null);
	if (typeof value === "number") return JSON.stringify([value, startKey]);
	if (!Array.isArray(value)) return "";
	if (!value.length) return "[]";
	const eventStartOnly = value.every(r => r?.type === "relative" && r.relatedTo === GOOGLE_EVENT_START);
	const timedStart = properties && usesTimedEventStart(task, start, properties);
	return JSON.stringify([value.map(r => {
		const timing = r?.type === "relative"
			? [r.type, r.relatedTo, r.offset, r.relatedTo ? task[reminderAnchorKey(r.relatedTo)] : undefined]
			: [r?.type, r?.absoluteTime];
		if (timedStart && r?.type === "relative" && r.relatedTo === Key.StartDate) timing.push(GOOGLE_EVENT_START);
		return r?.googleMethod === "email" ? [...timing, "email"] : timing;
	}), eventStartOnly ? null : startKey]);
}

export function googleReminderKey(reminders?: GoogleReminders): string {
	return reminders?.useDefault !== false ? "default"
		: JSON.stringify((reminders.overrides ?? []).map(r => `${r.method}:${r.minutes}`).sort());
}

/** Undefined means no event override. An empty array explicitly disables reminders. */
export function toGoogleReminders(
	task: taskItem, start: Boundary, properties: globalSettingsData["taskProperties"], calendarZone?: string,
): GoogleReminders | undefined {
	if (task[Key.Reminder] === undefined) return undefined;
	return { useDefault: false, overrides: toGoogleReminderOverrides(task, start, properties, calendarZone) };
}
