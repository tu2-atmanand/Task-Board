import { addDays, format, startOfDay } from "date-fns";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import type { CalendarTask } from "./TaskCard.js";
import { sessionSeconds } from "../../../core/managers/Pomodoro/TimeEntries.js";

const MINUTES_PER_DAY = 24 * 60;
const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes() +
	(date.getSeconds() + date.getMilliseconds() / 1000) / 60;

export function actualTimeByDay(tasks: taskItem[], days: Date[], now: Date): Map<string, CalendarTask[]> {
	const dayRanges = days.map(day => {
		const start = startOfDay(day);
		return { start: +start, end: +addDays(start, 1), key: format(start, "yyyy-MM-dd") };
	});
	const results = new Map<string, CalendarTask[]>();
	for (const task of tasks) {
		if (!Array.isArray(task.timeEntries)) continue;
		const [, ...sessions] = task.timeEntries;
		sessions.forEach((entry, index) => {
			if (typeof entry?.startTime !== "string") return;
			const start = Date.parse(entry.startTime);
			const end = entry.endTime === undefined ? +now : Date.parse(entry.endTime);
			if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return;
			const seconds = sessionSeconds(start, end, entry.pauseTotal);
			const duration = [Math.floor(seconds / 3600) && `${Math.floor(seconds / 3600)}h`,
				Math.floor(seconds % 3600 / 60) && `${Math.floor(seconds % 3600 / 60)}m`, `${seconds % 60}s`]
				.filter(Boolean).join(" ");
			for (const day of dayRanges) {
				if (start >= day.end || end < day.start || (end === day.start && start < end)) continue;
				const startMinutes = start <= day.start ? 0 : minuteOfDay(new Date(start));
				const endMinutes = end >= day.end ? MINUTES_PER_DAY : minuteOfDay(new Date(end));
				// The shared grid uses local clock hours, including on DST transition days.
				const startLabel = start < day.start ? "00:00" : format(new Date(start), "HH:mm");
				const endLabel = end >= day.end ? "24:00" : format(new Date(end), "HH:mm");
				const timeLabel = `${startLabel} – ${entry.endTime === undefined && end < day.end ? "In progress" : endLabel} · ${duration}`;
				const entries = results.get(day.key) ?? [];
				entries.push({ task, dateKey: day.key, startMinutes, endMinutes, timeLabel, sessionId: `${entry.startTime}-${index}` });
				results.set(day.key, entries);
			}
		});
	}
	return results;
}
