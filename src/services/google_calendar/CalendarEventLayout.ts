import { addDays, differenceInCalendarDays, format } from "date-fns";
import type { GoogleEvent, GoogleEventFields } from "./GoogleCalendarApi.js";
import type { CalendarEntry } from "./GoogleCalendarService.js";

export interface GoogleDayEntry {
	google: CalendarEntry;
	startMinutes: number | null;
	endMinutes: number | null;
}

/** Shift the whole occurrence even when dragged by a segment of a multi-day event. */
export function movedGoogleSchedule(event: GoogleEvent, sourceDay: string, targetDay: string, clockDelta = 0): GoogleEventFields | undefined {
	const day = (key: string) => new Date(`${key}T00:00:00`);
	const dayDelta = differenceInCalendarDays(day(targetDay), day(sourceDay));
	if (!Number.isFinite(dayDelta) || !Number.isFinite(clockDelta)) return;
	const { start, end } = event;
	if (start?.date && end?.date && dayDelta) {
		return {
			start: { date: format(addDays(day(start.date), dayDelta), "yyyy-MM-dd") },
			end: { date: format(addDays(day(end.date), dayDelta), "yyyy-MM-dd") },
		};
	}
	if (!start?.dateTime || !end?.dateTime || (!dayDelta && !clockDelta)) return;
	const originalStart = new Date(start.dateTime);
	const duration = +new Date(end.dateTime) - +originalStart;
	if (!Number.isFinite(duration) || duration <= 0) return;
	const nextStart = addDays(originalStart, dayDelta);
	if (clockDelta) nextStart.setMilliseconds(nextStart.getMilliseconds() + Math.round(clockDelta * 60_000));
	if (+nextStart === +originalStart) return;
	return { start: { dateTime: nextStart.toISOString() }, end: { dateTime: new Date(+nextStart + duration).toISOString() } };
}

export function googleEventsByDay(entries: CalendarEntry[], from: string, to: string) {
	const grouped = new Map<string, GoogleDayEntry[]>();
	const first = new Date(`${from}T00:00:00`);
	const last = new Date(`${to}T00:00:00`);
	const minute = (date: Date) => date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
	for (const google of entries) {
		const { start, end } = google.event;
		const allDay = !!start?.date;
		const begin = new Date(allDay ? `${start?.date}T00:00:00` : start?.dateTime ?? "");
		const finish = new Date(allDay ? `${end?.date}T00:00:00` : end?.dateTime ?? "");
		if (!Number.isFinite(+begin) || !Number.isFinite(+finish) || +finish <= +begin) continue;
		for (let day = first; day <= last && day < finish; day = addDays(day, 1)) {
			const nextDay = addDays(day, 1);
			if (nextDay <= begin) continue;
			const key = format(day, "yyyy-MM-dd");
			const rows = grouped.get(key) ?? [];
			rows.push({
				google, startMinutes: allDay ? null : begin <= day ? 0 : minute(begin),
				endMinutes: allDay ? null : finish >= nextDay ? 1440 : minute(finish),
			});
			grouped.set(key, rows);
		}
	}
	return grouped;
}
