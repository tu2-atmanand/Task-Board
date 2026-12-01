import { format } from "date-fns";
import type TaskBoard from "../../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { formatDateStringAsPerSettings } from "../../../utils/DateTimeCalculations.js";
import { defaultDuration, getDurationDate, validDuration } from "../../../utils/TimeEstimate.js";
import { isTaskNotePresentInTags } from "../../../utils/task_note/TaskNoteUtils.js";
import { calendarOccurrences } from "../Recurrence/CalendarOccurrences.js";

export interface TimelineItem { task: taskItem; start: number | null; end: number | null; }
function clock(value: string): number | null {
 const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
 if (!match) return null;
 let h = Number(match[1]); const m = Number(match[2] ?? 0); const meridiem = match[3]?.toLowerCase();
 if (m > 59) return null;
 if (meridiem) { if (h < 1 || h > 12) return null; h = h % 12 + (meridiem === "pm" ? 12 : 0); }
 else if (h > 24 || (h === 24 && m !== 0)) return null;
 return h * 60 + m;
}
export function todayItems(plugin: TaskBoard, now = new Date()): TimelineItem[] {
 const settings = plugin.settings.data; const today = format(now, "yyyy-MM-dd");
 const dateOf = (task: taskItem, key: Key): string | undefined => {
  const value = task[key]; if (typeof value !== "number" || !Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) return;
  return settings.taskProperties.find(p => p.key === String(key))?.type === PropertyTypeConfig.date ? formatDateStringAsPerSettings(value, "yyyy-MM-dd") : format(value, "yyyy-MM-dd");
 };
 const result: TimelineItem[] = [];
 for (const task of Object.values(plugin.vaultScanner.tasksCache.Pending).flat()) {
  const scheduled = dateOf(task, Key.ScheduledDate); const dt = getDurationDate(settings, task);
  const date = dt !== undefined ? format(dt, "yyyy-MM-dd") : dateOf(task, Key.StartDate) ?? scheduled ?? dateOf(task, Key.DueDate);
  if (!date) continue;
  let matches = date === today;
  if (settings.calendarShowRecurringOccurrences && task.recurrence && isTaskNotePresentInTags(settings.taskNoteIdentifierTag, task.tags ?? [])) {
   const file = plugin.app.vault.getFileByPath(task.filePath);
   const fm = file && plugin.app.metadataCache.getFileCache(file)?.frontmatter;
   const occurrence = calendarOccurrences({ rule: task.recurrence, anchor: task.recurrenceAnchor, current: date, scheduled: scheduled ?? date, finished: false, from: today, to: today, today, completeInstances: fm?.completeInstances, skippedInstances: fm?.skippedInstances }).get(today);
   matches = occurrence !== undefined && occurrence !== "completed";
  }
  if (!matches) continue;
  let start: number | null = null; let end: number | null = null;
  if (dt !== undefined) { const d = new Date(dt); start = d.getHours() * 60 + d.getMinutes(); end = Math.min(1440, start + (validDuration(task.duration) ?? defaultDuration(settings))); }
  else if (task.time) { const parts = task.time.split(/\s*[-–]\s*/); start = clock(parts[0]); const parsedEnd = parts[1] ? clock(parts[1]) : null; if (start !== null) end = Math.min(1440, parsedEnd !== null && parsedEnd > start ? parsedEnd : start + 30); }
  result.push({ task, start, end });
 }
 return result.sort((a, b) => (a.start ?? -1) - (b.start ?? -1));
}
