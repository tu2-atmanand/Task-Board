import type { Boundary } from "./GoogleCalendarApi.js";

export const GOOGLE_EVENT_START = "googleEventStart";

export function googleEventStartInstant(start: Boundary, calendarZone?: string) {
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
