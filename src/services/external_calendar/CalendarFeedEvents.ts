import ICAL from "ical.js";
import type { CalendarEntry } from "../google_calendar/GoogleCalendarService.js";
import type { Boundary, GoogleEvent } from "../google_calendar/GoogleCalendarApi.js";

export function parseCalendarFeed(body: string) {
	if (body.length > 10_000_000) throw new Error("Calendar feed is too large.");
	const calendar = new ICAL.Component(ICAL.parse(body));
	if (calendar.name !== "vcalendar") throw new Error("Expected an iCalendar feed.");
	return calendar;
}

function boundary(time: ICAL.Time): Boundary {
	return time.isDate ? { date: time.toString() } : { dateTime: time.toJSDate().toISOString() };
}

export function calendarFeedEvents(
	root: ICAL.Component, calendar: CalendarEntry["calendar"], start: Date, end: Date,
): CalendarEntry[] {
	const result = new Map<string, CalendarEntry>();
	const components = root.getAllSubcomponents("vevent");
	const exceptions = new Map<string, ICAL.Event[]>();
	for (const component of components) {
		const event = new ICAL.Event(component, { exceptions: [] });
		if (event.isRecurrenceException()) {
			const list = exceptions.get(event.uid) ?? [];
			list.push(event);
			exceptions.set(event.uid, list);
		}
	}

	const add = (event: ICAL.Event, begins: ICAL.Time, ends: ICAL.Time, recurrence?: ICAL.Time) => {
		if (!begins || !ends || event.component.getFirstPropertyValue("status") === "CANCELLED") return;
		const a = +begins.toJSDate();
		const b = +ends.toJSDate();
		if (!(a < +end && b >= a && (b > +start || (a === b && a >= +start)))) return;
		const id = JSON.stringify([event.uid, recurrence?.isDate ? recurrence.toString() : recurrence?.toJSDate().toISOString()]);
		const item: GoogleEvent = {
			id, summary: event.summary, description: event.description, location: event.location,
			start: boundary(begins),
			end: b === a && !begins.isDate ? { dateTime: new Date(b + 60_000).toISOString() } : boundary(ends),
			...(recurrence ? { recurringEventId: event.uid } : {}),
		};
		result.set(id, { calendar, event: item, feed: true });
	};

	let scans = 0;
	for (const component of components) {
		if (result.size >= 5000) break;
		const event = new ICAL.Event(component, { exceptions: [] });
		try {
			if (event.isRecurrenceException()) {
				// Include overrides moved into view from outside the series' visible range.
				add(event, event.startDate, event.endDate, event.recurrenceId);
			} else if (event.isRecurring()) {
				if (component.getFirstPropertyValue("status") === "CANCELLED") continue;
				for (const exception of exceptions.get(event.uid) ?? []) event.relateException(exception);
				const iterator = event.iterator();
				// ical.js declares an array, but stores exceptions by recurrence ID.
				const byRecurrence = event.exceptions as unknown as Record<string, ICAL.Event | undefined>;
				for (let i = 0; i < 100_000 && scans < 250_000 && result.size < 5000; i++, scans++) {
					const next = iterator.next();
					if (!next || +next.toJSDate() >= +end) break;
					const exception = byRecurrence[next.toString()] ??
						byRecurrence[next.convertToZone(ICAL.Timezone.utcTimezone).toString()];
					if (exception?.component.getFirstPropertyValue("status") === "CANCELLED") continue;
					const occurrence = event.getOccurrenceDetails(next);
					add(occurrence.item, occurrence.startDate, occurrence.endDate, next);
				}
			} else {
				add(event, event.startDate, event.endDate);
			}
		} catch {
			// A malformed event should not hide the rest of its calendar.
		}
	}
	return [...result.values()];
}
