// DTSTART handling adapted from tasknotes-model (Callum Alpass), e652f062.
// See LICENSE.tasknotes-model in this directory.
import { RRule, type Options } from "rrule";

export type RecurrenceAnchor = "scheduled" | "completion";

const DTSTART_PATTERN = /^DTSTART(?:;[^:\r\n]+)?:([^;\r\n]+)[;\r\n]+/i;
const dayMilliseconds = 86_400_000;

export function calendarDay(value: string): Date {
	const date = new Date(`${value}T00:00:00Z`);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
		!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
		throw new Error("Choose a valid calendar date.");
	}
	return date;
}

function dateString(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export function parseRule(value: string, fallbackStart?: string): RRule {
	const start = value.match(DTSTART_PATTERN)?.[1];
	const ruleText = value.replace(DTSTART_PATTERN, "").trim().replace(/^RRULE:/i, "");
	if (!/(?:^|;)FREQ=(?:DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/i.test(ruleText)) {
		throw new Error("Choose a daily, weekly, monthly, or yearly recurrence.");
	}
	const options = RRule.parseString(ruleText);
	if (options.interval !== undefined && (!Number.isInteger(options.interval) || options.interval < 1) ||
		options.count != null && (!Number.isInteger(options.count) || options.count < 1) ||
		options.count != null && options.until != null) {
		throw new Error("The interval and occurrence count must be positive. Use one end condition.");
	}
	// Task Board's schedule fields are calendar dates. Keep the calendar day
	// even if an imported TaskNotes rule includes a time.
	if (start && !/^\d{8}(?:T\d{6}Z?)?$/i.test(start)) {
		throw new Error("Invalid recurrence start date.");
	}
	const isoStart = start?.replace(/^(\d{4})(\d{2})(\d{2}).*$/, "$1-$2-$3") ?? fallbackStart;
	options.dtstart = isoStart ? calendarDay(isoStart) : undefined;
	return new RRule(options);
}

export function serializeRule(options: Partial<Options> & { dtstart: Date }): string {
	const [, rule] = new RRule(options).toString().split("\n");
	return `DTSTART:${dateString(options.dtstart).replace(/-/g, "")};${rule.replace(/^RRULE:/, "")}`;
}

export function describeRule(rule: string): string {
	try {
		return parseRule(rule).toText();
	} catch {
		return rule;
	}
}

export interface RecurringDates {
	scheduled?: string;
	due?: string;
	start?: string;
	created?: string;
}

export function shiftDates(dates: RecurringDates, from: string, next: string) {
	const offset = +calendarDay(next) - +calendarDay(from);
	const shift = (value?: string) => value && dateString(new Date(+calendarDay(value) + offset));
	return { scheduled: next, due: shift(dates.due), start: shift(dates.start) };
}

export function initialOccurrence(recurrence: string, from: string, earliest?: string) {
	const rule = parseRule(recurrence, from);
	const boundary = earliest ? calendarDay(earliest) : rule.options.dtstart;
	const first = rule.after(boundary, true);
	if (!first) throw new Error("The recurrence rule has no remaining occurrences.");
	return { recurrence: serializeRule({ ...rule.origOptions, dtstart: rule.options.dtstart }), date: dateString(first) };
}

export function completeOccurrence(
	recurrence: string,
	anchor: RecurrenceAnchor,
	dates: RecurringDates,
	today: string,
	history: string[],
	skipped: string[] = [],
) {
	const reference = dates.scheduled || dates.due || dates.start || dates.created || today;
	const occurrence = anchor === "completion" ? today : reference;
	const completeInstances = [...new Set([...history, occurrence])];
	let rule = parseRule(recurrence, reference);
	let updatedRecurrence = serializeRule({ ...rule.origOptions, dtstart: rule.options.dtstart });

	if (anchor === "completion") {
		const count = rule.options.count;
		if (count === 1) return { completeInstances, recurrence: updatedRecurrence, next: undefined };
		const dtstart = calendarDay(today);
		// The anchor itself is already complete. Use a count-free iterator
		// to find the next match (DTSTART need not match a BY* constraint).
		const options = { ...rule.origOptions, dtstart };
		rule = new RRule({ ...options, count: null });
		updatedRecurrence = serializeRule({ ...options, count: count == null ? null : count - 1 });
	}

	const after = anchor === "completion" || reference >= today
		? new Date(+calendarDay(occurrence) + dayMilliseconds)
		: calendarDay(today);
	const excluded = new Set(anchor === "completion" ? skipped : [...completeInstances, ...skipped]);
	let next = rule.after(after, true);
	while (next && excluded.has(dateString(next))) next = rule.after(next);
	return {
		completeInstances,
		recurrence: next ? updatedRecurrence : recurrence,
		next: next ? shiftDates(dates, reference, dateString(next)) : undefined,
	};
}
