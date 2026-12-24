import { addDays, differenceInCalendarDays, format, startOfDay } from "date-fns";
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

/** Integer ticks for task counts. */
export function chartScale(values: number[]) {
 const max = Math.max(0, ...values);
 const rough = Math.max(1, Math.ceil(max / 2));
 const magnitude = 10 ** Math.floor(Math.log10(rough));
 const step = [1, 2, 5, 10].map(n => n * magnitude).find(n => n >= rough) ?? magnitude * 10;
 return { step, max: step * 2 };
}

export function heatLevel(value: number, ceiling: number) {
 return value <= 0 ? 0 : Math.min(4, Math.ceil(value / Math.max(1, ceiling) * 4));
}

export function dailyCounts(completions: Map<string, Completion[]>) {
 return Object.fromEntries([...completions].map(([day, rows]) => [day, rows.length]));
}

export function durationChartScale(values: number[]) {
 const max = Math.max(0.5, Math.ceil(Math.max(0, ...values) * 2) / 2);
 const step = Math.max(1, Math.floor(max / 2));
 const ticks = [max];
 for (let tick = step; tick < max; tick += step) {
  if (max - tick >= max * 0.15) ticks.push(tick);
 }
 return { max, ticks };
}

const HEATMAP_WEEK_WIDTH = 14;
const HEATMAP_LABEL_WIDTH = 30;

/** Keep whole months in view, anchored toward the nearer end of the year. */
export function heatmapWindow(selected: Date, width: number) {
 const year = selected.getFullYear();
 const month = selected.getMonth();
 const offset = (m: number) => differenceInCalendarDays(new Date(year, m, 1), new Date(year, 0, 1)) + new Date(year, 0, 1).getDay();
 const startWeek = (m: number) => Math.floor(offset(m) / 7);
 const endWeek = (m: number) => Math.ceil(offset(m + 1) / 7);
 let first = 0, last = 11;
 const weekCount = () => endWeek(last) - startWeek(first);
 while (first < last && HEATMAP_LABEL_WIDTH + weekCount() * HEATMAP_WEEK_WIDTH > width) {
  if (first < month && (month >= 6 || last === month)) first++;
  else last--;
 }
 return { first, last, firstWeek: startWeek(first), weeks: weekCount() };
}
