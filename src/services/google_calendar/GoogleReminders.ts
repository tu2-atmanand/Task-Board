import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { globalSettingsData } from "../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { durationMilliseconds, reminderAnchorKey, resolveReminders } from "../reminders/ReminderValues.js";
import type { Boundary, GoogleReminderOverride, GoogleReminders } from "./GoogleCalendarApi.js";
import { GoogleCalendarError } from "./GoogleOAuth.js";

/** A picker-only anchor: it follows the event start even if the form changes afterward. */
export const GOOGLE_EVENT_START = "googleEventStart";
const MINUTE = 60_000;
const MAX_MINUTES = 40_320;
const MAX_OVERRIDES = 5;

function startInstant(start: Boundary, calendarZone?: string) {
	if (start.dateTime) return Date.parse(start.dateTime);
	if (!start.date) return NaN;
	if (!calendarZone) return +new Date(`${start.date}T00:00:00`);
	// An all-day event starts at midnight in its calendar's zone, not the device's zone.
	const target = Date.parse(`${start.date}T00:00:00Z`);
	try {
		const formatter = new Intl.DateTimeFormat("en", { timeZone: calendarZone, hourCycle: "h23",
			year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
		const wallTime = (time: number) => {
			const parts = Object.fromEntries(formatter.formatToParts(time).map(part => [part.type, Number(part.value)]));
			return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
		};
		let time = target;
		for (let pass = 0; pass < 3; pass++) {
			const delta = target - wallTime(time);
			if (!delta) return time;
			time += delta;
		}
	} catch { /* An invalid calendar zone cannot resolve this reminder. */ }
	return NaN;
}

export function toGoogleReminderOverrides(
	task: taskItem, start: Boundary, properties: globalSettingsData["taskProperties"], calendarZone?: string,
): GoogleReminderOverride[] {
	const value = task[Key.Reminder];
	const reminders = Array.isArray(value) ? value : typeof value === "number" ? [value] : [];
	const resolve = (key: string) => properties.find(property => property.key === key)?.type;
	const minutes = new Set<number>();
	for (const reminder of reminders) {
		let before: number;
		if (typeof reminder === "object" && reminder?.type === "relative" && reminder.relatedTo === GOOGLE_EVENT_START) {
			before = -(durationMilliseconds(reminder.offset ?? "") ?? NaN) / MINUTE;
		} else {
			const resolved = resolveReminders({ ...task, [Key.Reminder]: typeof reminder === "number" ? reminder : [reminder] }, resolve)[0];
			if (!resolved) throw new GoogleCalendarError("Set a valid date and time for each reminder before syncing it to Google.", 409);
			before = (startInstant(start, calendarZone) - resolved.timestamp) / MINUTE;
		}
		if (!Number.isInteger(before) || before < 0 || before > MAX_MINUTES)
			throw new GoogleCalendarError("Google reminders must be a whole number of minutes from the event start up to 4 weeks before it.", 409);
		minutes.add(before === 0 ? 0 : before);
	}
	if (minutes.size > MAX_OVERRIDES)
		throw new GoogleCalendarError("Google Calendar supports up to five reminders per event.", 409);
	return [...minutes].sort((a, b) => a - b).map(minutes => ({ method: "popup", minutes }));
}

/** Capture the inputs that can change Google's notification minutes, not the reminder labels or IDs. */
export function noteReminderKey(task: taskItem, start?: Boundary): string {
	const value = task[Key.Reminder];
	const startKey = start?.date ?? (start?.dateTime ? Date.parse(start.dateTime) : null);
	if (typeof value === "number") return JSON.stringify([value, startKey]);
	if (!Array.isArray(value) || !value.length) return "";
	return JSON.stringify([value.map(r => r?.type === "relative"
		? [r.type, r.relatedTo, r.offset, r.relatedTo ? task[reminderAnchorKey(r.relatedTo)] : undefined]
		: [r?.type, r?.absoluteTime]), startKey]);
}

export function googleReminderKey(reminders?: GoogleReminders): string {
	return reminders?.useDefault !== false ? "default"
		: JSON.stringify((reminders.overrides ?? []).map(r => `${r.method}:${r.minutes}`).sort());
}

export function mergeGoogleReminders(popups: GoogleReminderOverride[], previous?: GoogleReminders): GoogleReminders {
	const email = previous?.useDefault === false ? (previous.overrides ?? []).filter(r => r.method === "email") : [];
	const overrides = [...popups, ...email];
	if (overrides.length > MAX_OVERRIDES)
		throw new GoogleCalendarError("Google Calendar supports five reminders total, including existing email reminders.", 409);
	return overrides.length ? { useDefault: false, overrides } : { useDefault: true };
}
