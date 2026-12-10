import { splitGoogleNoteDescription } from "./GoogleNoteDescription.js";
import type { Boundary, GoogleEvent, GoogleReminders } from "./GoogleCalendarApi.js";
import type { Schedule } from "./TaskSchedule.js";

export const GOOGLE_EVENT_NOTE_KEY = "googleCalendarEvent";
export type EventSnapshot = Schedule & { summary: string; description?: string; location?: string; updated?: string; reminders?: GoogleReminders };
export interface GoogleEventNoteLink {
	accountId: string;
	calendarId: string;
	eventId: string;
	event: EventSnapshot;
	localSchedule: string;
	localTitle: string;
	localReminders?: string;
	nativeReminders?: true;
	noteContent?: { local: string; remote: string; version?: 2; reminders?: { local: string; remote: string } };
	archived?: boolean;
}

function boundary(value: unknown): value is Boundary {
	if (!value || typeof value !== "object") return false;
	const { date, dateTime } = value as Boundary;
	return (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) ||
		(typeof dateTime === "string" && Number.isFinite(Date.parse(dateTime)));
}

export function readEventNoteLink(value: unknown): GoogleEventNoteLink | undefined {
	if (typeof value === "string") {
		try { value = JSON.parse(value) as unknown; } catch { return; }
	}
	if (!value || typeof value !== "object") return;
	const link = value as Partial<GoogleEventNoteLink>;
	if (typeof link.accountId !== "string" || !link.accountId ||
		typeof link.calendarId !== "string" || !link.calendarId || typeof link.eventId !== "string" || !link.eventId ||
		typeof link.localTitle !== "string" || typeof link.localSchedule !== "string" ||
		typeof link.event?.summary !== "string" || !boundary(link.event.start) || !boundary(link.event.end)) return;
	return link as GoogleEventNoteLink;
}

export function eventNoteKey(calendarId: string, eventId: string) {
	return JSON.stringify([calendarId, eventId]);
}

export function eventSnapshot(event: GoogleEvent, calendarZone?: string): EventSnapshot | undefined {
	if (event.recurringEventId || event.recurrence?.length || event.status === "cancelled" ||
		!boundary(event.start) || !boundary(event.end)) return;
	const { start, end } = event;
	if (start.date && end.date ? start.date >= end.date
		: !start.dateTime || !end.dateTime || Date.parse(start.dateTime) >= Date.parse(end.dateTime)) return;
	const clean = (value: Boundary): Boundary => value.date ? { date: value.date, ...(calendarZone ? { timeZone: calendarZone } : {}) }
		: { dateTime: new Date(value.dateTime!).toISOString(), ...(value.timeZone ? { timeZone: value.timeZone } : {}) };
	const { description } = splitGoogleNoteDescription(event.description);
	return { summary: event.summary?.trim() || "Untitled Google event", start: clean(start), end: clean(end),
		...(description ? { description } : {}), ...(event.location ? { location: event.location } : {}),
		...(event.reminders ? { reminders: event.reminders } : {}),
		...(event.updated && Number.isFinite(Date.parse(event.updated)) ? { updated: event.updated } : {}) };
}

export function reconcileEventField(previousLocal: string, previousRemote: string, local: string, remote: string) {
	if (local === remote) return "same";
	if (local !== previousLocal) return remote !== previousRemote ? "conflict" : "push";
	return remote !== previousRemote ? "pull" : "same";
}

