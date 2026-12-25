/** Pomodoro outcomes are stored separately from task time entries, which can also be manual edits. */
export const POMODORO_HISTORY_KEY = "task-board-pomodoro-history";
export interface PomodoroHistoryEntry {
 startedAt: number;
 endedAt: number;
 seconds: number;
 taskPath?: string;
 taskTitle?: string;
 completed: boolean;
}
export function readPomodoroHistory(value: unknown): PomodoroHistoryEntry[] {
 if (!Array.isArray(value)) return [];
 return (value as unknown[]).filter((entry): entry is PomodoroHistoryEntry => {
  if (!entry || typeof entry !== "object") return false;
  const row = entry as Record<string, unknown>;
  return typeof row.startedAt === "number" && Number.isFinite(row.startedAt) &&
   typeof row.endedAt === "number" && Number.isFinite(row.endedAt) && row.endedAt >= row.startedAt &&
   typeof row.seconds === "number" && Number.isFinite(row.seconds) && row.seconds >= 0 &&
   typeof row.completed === "boolean" && (row.taskPath === undefined || typeof row.taskPath === "string") &&
   (row.taskTitle === undefined || typeof row.taskTitle === "string");
 });
}
