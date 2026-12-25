import { format } from "date-fns";
import type { globalSettingsData } from "../../../interfaces/GlobalSettings.js";
import type { customFrontmatterCache, taskItem } from "../../../interfaces/TaskItem.js";
import { occurrenceDateValue, occurrenceDay, occurrenceOutcome, occurrenceStatusField, readModifiedInstances, universalDateKey } from "./Instances.js";
import { calendarDay, completeOccurrence, parseRule } from "./Rule.js";
import { statusTypeNames } from "../../../interfaces/Enums.js";

export function planMissedOccurrences(settings: globalSettingsData, fm: customFrontmatterCache, task: taskItem, now: Date) {
	const today = format(now, "yyyy-MM-dd");
	const first = occurrenceDay(settings, task);
	if (!first || first >= today || !task.recurrence) return;
	const instances = readModifiedInstances(fm);
	const statusField = occurrenceStatusField(settings);
	const cancelled = new Set(settings.customStatuses.filter(status => status.type === statusTypeNames.CANCELLED).map(status => status.name));
	const handled = new Set([...instances].filter(([, row]) => {
		const status = row[statusField] ?? row.status;
		return occurrenceOutcome(settings, row) || (typeof status === "string" && cancelled.has(status));
	}).map(([day]) => day));
	const stamp = now.toISOString();
	let changed = false;
	const skip = (day: string) => {
		if (handled.has(day)) return;
		instances.set(day, { ...instances.get(day), instance: day, skippedDate: stamp });
		handled.add(day);
		changed = true;
	};

	let date = first;
	let recurrence = task.recurrence;
	if (task.recurrenceAnchor === "completion") {
		while (date < today) {
			skip(date);
			// Use the missed date as the anchor: application downtime must not shift the schedule.
			const result = completeOccurrence(recurrence, "completion", { scheduled: date }, date, [], [...handled]);
			if (!result.next) break;
			date = result.next.scheduled;
			recurrence = result.recurrence;
		}
	} else {
		const rule = parseRule(recurrence, first);
		skip(first);
		for (const occurrence of rule.between(calendarDay(first), calendarDay(today))) {
			date = occurrence.toISOString().slice(0, 10);
			skip(date);
		}
		let next = rule.after(calendarDay(today), true);
		while (next && handled.has(next.toISOString().slice(0, 10))) next = rule.after(next);
		if (next) date = next.toISOString().slice(0, 10);
	}

	if (!changed && date === first) return;
	const key = universalDateKey(settings);
	return { instances, date: occurrenceDateValue(settings, date, task[key]), recurrence };
}
