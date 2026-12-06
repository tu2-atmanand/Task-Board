import type { TaskTimeEntries, TaskTimeSession } from "../../../interfaces/TaskItem.js";

export function entryRecord(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, unknown>
		: undefined;
}

export function entryTimestamp(value: unknown): string | undefined {
	if (value instanceof Date) return Number.isFinite(+value) ? value.toISOString() : undefined;
	// Only accept timestamps that identify an instant independently of the local timezone.
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return;
	const date = new Date(value);
	return Number.isFinite(+date) ? date.toISOString() : undefined;
}

export function pauseSeconds(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function sessionSeconds(start: number, end: number, pauseTotal?: number): number {
	return Math.max(0, Math.floor((end - start) / 1000) - pauseSeconds(pauseTotal));
}

function summarizeSessions(value: readonly unknown[]): TaskTimeEntries {
	const sessions: TaskTimeSession[] = [];
	let totalTimeSpent = 0;
	for (const row of value) {
		const record = entryRecord(row);
		const startTime = entryTimestamp(record?.startTime);
		if (!startTime) continue;
		const pauseTotal = pauseSeconds(record?.pauseTotal);
		const pause = record?.pauseTotal != null && pauseTotal === record.pauseTotal ? { pauseTotal } : {};
		if (record?.endTime == null) {
			sessions.push({ startTime, ...pause });
			continue;
		}
		const endTime = entryTimestamp(record.endTime);
		if (!endTime) continue;
		const elapsed = Date.parse(endTime) - Date.parse(startTime);
		if (elapsed < 0) continue;
		totalTimeSpent += sessionSeconds(Date.parse(startTime), Date.parse(endTime), pauseTotal);
		sessions.push({ startTime, endTime, ...pause });
	}
	return [{ totalTimeSpent }, ...sessions];
}

export function readTimeEntries(value: unknown): TaskTimeEntries | undefined {
	return Array.isArray(value) ? summarizeSessions(value) : undefined;
}

/** Keep the original session rows (including extra fields) when updating the summary. */
export function withTimeSpentSummary(rows: unknown[]): unknown[] {
	const sessions = rows.flatMap((row: unknown) => {
		const record = entryRecord(row);
		if (!record || !Object.hasOwn(record, "totalTimeSpent")) return [row];
		const { totalTimeSpent: _oldTotal, ...rest } = record;
		return Object.keys(rest).length ? [rest] : [];
	});
	return [summarizeSessions(sessions)[0], ...sessions];
}
