import { addDays, format, startOfDay } from "date-fns";
import type { taskItem } from "../../interfaces/TaskItem.js";

export type ActiveEntry = { entryStart?: string; runningSince?: number; pauseStarted?: number };
export type Slice = { task: taskItem; start: number; end: number; seconds: number; approximate: boolean };
export const dayKey = (day: Date) => format(day, "yyyy-MM-dd");

/** Apportion accumulated pauses across midnight; individual pause timestamps are not stored. */
export function slicesForDay(tasks: taskItem[], day: Date, now: number, active: (path: string) => ActiveEntry | undefined): Slice[] {
 const startDay = +startOfDay(day), endDay = +addDays(startOfDay(day), 1);
 const result: Slice[] = [];
 for (const task of tasks) for (const entry of task.timeEntries?.slice(1) ?? []) {
  if (!("startTime" in entry)) continue;
  const start = Date.parse(entry.startTime);
  const manager = active(task.filePath);
  const open = !entry.endTime;
  if (open && manager?.entryStart !== entry.startTime) continue;
  const end = open ? Math.min(now, manager?.pauseStarted ?? now) : Date.parse(entry.endTime!);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
  const from = Math.max(start, startDay), to = Math.min(end, endDay);
  if (to <= from) continue;
  const pause = typeof entry.pauseTotal === "number" && Number.isFinite(entry.pauseTotal) ? Math.max(0, entry.pauseTotal) * 1000 : 0;
  const ratio = Math.max(0, 1 - pause / (end - start));
  result.push({ task, start: from, end: to, seconds: (to - from) * ratio / 1000, approximate: pause > 0 });
 }
 return result;
}
export const duration = (seconds: number) => {
 const minutes = Math.round(seconds / 60);
 return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};
