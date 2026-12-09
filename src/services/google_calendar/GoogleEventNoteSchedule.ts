import { addDays, differenceInCalendarDays, format } from "date-fns";
import type { GoogleEventNoteLink } from "./GoogleEventNoteData.js";
import { scheduleKey, type TaskSchedule, type Schedule } from "./TaskSchedule.js";

const dateKey = "yyyy-MM-dd";
const date = (day: string) => new Date(`${day}T00:00:00`);

/** Task note date-time values are wall times. A device timezone change isn't a note edit. */
export function localNoteScheduleKey(schedule?: Schedule) {
	const boundary = (value: Schedule["start"] | undefined) => value?.date ??
		(value?.dateTime ? format(new Date(value.dateTime), "yyyy-MM-dd'T'HH:mm:ss.SSS") : null);
	return JSON.stringify([boundary(schedule?.start), boundary(schedule?.end)]);
}

export function mappedNoteSchedule(link: GoogleEventNoteLink, local?: TaskSchedule): Schedule {
	if (!local || localNoteScheduleKey(local) === link.localSchedule) return link.event;
	// The task's universal date can represent the start of a multi-day all-day event.
	// Moving that date without entering a clock time keeps the whole event all day.
	if (link.event.start.date && link.event.end.date && (local.kind === "date" || local.kind === "date-time")) {
		const start = local.start.date ?? format(new Date(local.start.dateTime!), dateKey);
		const days = differenceInCalendarDays(date(link.event.end.date), date(link.event.start.date));
		return { start: { date: start }, end: { date: format(addDays(date(start), days), dateKey) } };
	}
	return local;
}

export function reconcileNoteSchedule(link: GoogleEventNoteLink, local: TaskSchedule | undefined, remote: Schedule) {
	const desired = mappedNoteSchedule(link, local);
	if (scheduleKey(desired) === scheduleKey(remote)) return { action: "same", desired } as const;
	const localEdited = !!local && localNoteScheduleKey(local) !== link.localSchedule;
	const remoteEdited = scheduleKey(remote) !== scheduleKey(link.event);
	const action = localEdited && remoteEdited ? "conflict" : localEdited ? "push" : remoteEdited ? "pull" : "same";
	return { action, desired } as const;
}
