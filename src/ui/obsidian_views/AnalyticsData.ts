import { addDays, format, startOfDay } from "date-fns";
import type { taskItem } from "../../interfaces/TaskItem.js";

export type ActiveEntry = { entryStart?: string; runningSince?: number; pauseStarted?: number };
export type Slice = { task: taskItem; start: number; end: number; seconds: number; approximate: boolean };
export const dayKey = (day: Date) => format(day, "yyyy-MM-dd");

type ActiveLookup = (path: string) => ActiveEntry | undefined;

/** Split each recorded interval once at local midnight, including short and long DST days. */
export function indexSlices(tasks: taskItem[], now: number, active?: ActiveLookup, onlyOpen = false) {
	const result = new Map<string, Slice[]>();
	for (const task of tasks) for (const entry of task.timeEntries?.slice(1) ?? []) {
		if (!("startTime" in entry)) continue;
		const open = !entry.endTime;
		if (onlyOpen && !open) continue;
		const manager = open ? active?.(task.filePath) : undefined;
		if (open && manager?.entryStart !== entry.startTime) continue;
		const start = Date.parse(entry.startTime);
		const end = entry.endTime ? Date.parse(entry.endTime) : Math.min(now, manager?.pauseStarted ?? now);
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
		const pause = typeof entry.pauseTotal === "number" && Number.isFinite(entry.pauseTotal) ? Math.max(0, entry.pauseTotal) * 1000 : 0;
		// Exact pause timestamps aren't stored, so apportion pause time across the interval.
		const ratio = Math.max(0, 1 - pause / (end - start));
		for (let from = start; from < end;) {
			const day = startOfDay(from);
			const to = Math.min(end, +addDays(day, 1));
			const key = dayKey(day);
			const row = { task, start: from, end: to, seconds: (to - from) * ratio / 1000, approximate: pause > 0 };
			const rows = result.get(key);
			if (rows) rows.push(row);
			else result.set(key, [row]);
			from = to;
		}
	}
	return result;
}

export type Completion = { task: taskItem; seconds: number };
export const totalSeconds = (rows: { seconds: number }[]) => rows.reduce((sum, row) => sum + row.seconds, 0);

export function estimatesWithoutRecords(completions: Completion[], records: Slice[]) {
	// Completion estimates and recorded intervals retain the same base task object.
	const recorded = new Set(records.map(row => row.task));
	return completions.filter(row => row.seconds > 0 && !recorded.has(row.task));
}

export function dailyTotals(records: Map<string, Slice[]>, completions: Map<string, Completion[]>) {
	const totals: Record<string, number> = {};
	for (const key of new Set([...records.keys(), ...completions.keys()])) {
		const rows = records.get(key) ?? [];
		totals[key] = totalSeconds(rows) + totalSeconds(estimatesWithoutRecords(completions.get(key) ?? [], rows));
	}
	return totals;
}

export const duration = (seconds: number) => {
 const minutes = Math.round(seconds / 60);
 return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};
