import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import { calendarDay, completeOccurrence, parseRule, type RecurrenceAnchor } from "./Rule.js";

export type OccurrenceState = "current" | "completed" | "cancelled" | "skipped" | "projection";
const dayKey = (date: Date) => format(date, "yyyy-MM-dd");

interface OccurrenceInput {
	rule: string;
	anchor?: RecurrenceAnchor;
	current: string;
	scheduled: string;
	finished: boolean;
	completeInstances?: unknown;
	skippedInstances?: unknown;
	today: string;
	from: string;
	to: string;
}

function readDays(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((day): day is string => {
		if (typeof day !== "string") return false;
		try { calendarDay(day); return true; } catch { return false; }
	});
}

/** Expand only the displayed date range; all cards still refer to the original task note. */
export function calendarOccurrences(input: OccurrenceInput): Map<string, OccurrenceState> {
	const { current, scheduled, anchor, finished, from, to } = input;
	const result = new Map<string, OccurrenceState>();
	const put = (date: string, state: OccurrenceState) => {
		if (date >= from && date <= to) result.set(date, state);
	};
	const offset = differenceInCalendarDays(parseISO(current), parseISO(scheduled));
	const shift = (date: string, delta: number) => dayKey(addDays(parseISO(date), delta));
	const display = (date: string) => shift(date, offset);
	const skipped = readDays(input.skippedInstances);
	const history = readDays(input.completeInstances);

	try {
		if (anchor === "completion") {
			// Future dates are estimates based on completing each occurrence on time.
			// For an overdue task, the earliest possible completion is today.
			let date = scheduled;
			let recurrence = input.rule;
			while (!finished && date < shift(to, -offset)) {
				const completedOn = date < input.today ? input.today : date;
				const next = completeOccurrence(recurrence, "completion", { scheduled: date }, completedOn, [], skipped);
				if (!next.next || next.next.scheduled <= date) break;
				date = next.next.scheduled;
				recurrence = next.recurrence;
				put(display(date), "projection");
			}
		} else {
			const rule = parseRule(input.rule, scheduled);
			const first = calendarDay(shift(from, -offset));
			const last = calendarDay(shift(shift(to, -offset), 1));
			const excluded = new Set(skipped);
			for (const date of rule.between(first, last, true)) {
				if (date >= last) break;
				const day = date.toISOString().slice(0, 10);
				if ((!finished || day <= scheduled) && !excluded.has(day)) put(display(day), "projection");
			}
		}
	} catch {
		// Keep the actual task and recorded history even if its rule is invalid.
	}

	for (const date of history) put(anchor === "completion" ? date : display(date), "completed");
	put(current, finished ? "completed" : "current");
	return result;
}
