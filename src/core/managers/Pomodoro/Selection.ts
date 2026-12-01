import type TaskBoard from "../../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../../interfaces/Enums.js";
import { TimeEstimatePropertyTypes } from "../../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { validDuration } from "../../../utils/TimeEstimate.js";
import { isTaskNotePresentInFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";

export function taskNotes(plugin: TaskBoard): taskItem[] {
 const settings = plugin.settings.data;
 const tagKey = settings.taskProperties.find(p => p.key === String(Key.Tags))?.id;
 return [...Object.values(plugin.vaultScanner.tasksCache.Pending).flat(), ...Object.values(plugin.vaultScanner.tasksCache.Completed).flat()].filter(task => {
  const file = plugin.app.vault.getFileByPath(task.filePath);
  const fm = file && plugin.app.metadataCache.getFileCache(file)?.frontmatter;
  return isTaskNotePresentInFrontmatter(settings.taskNoteIdentifierTag, fm || undefined, tagKey);
 });
}

function clock(value: string): number | undefined {
 const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
 if (!match) return;
 let hour = Number(match[1]); const minute = Number(match[2] ?? 0); const period = match[3]?.toLowerCase();
 if (minute > 59) return;
 if (period) { if (hour < 1 || hour > 12) return; hour = hour % 12 + (period === "pm" ? 12 : 0); }
 else if (hour > 24 || (hour === 24 && minute !== 0)) return;
 return hour * 60 + minute;
}

export function focusMinutes(task: taskItem | undefined, defaultMinutes: unknown, mode: TimeEstimatePropertyTypes): number {
 const fallback = validDuration(defaultMinutes) ?? 25;
 if (!task) return fallback;
 const duration = validDuration(task[Key.Duration]);
 const parts = (task[Key.Time] ?? "").split(/\s*[-–]\s*/);
 const start = parts.length === 2 ? clock(parts[0]) : undefined;
 const end = parts.length === 2 ? clock(parts[1]) : undefined;
 const range = start !== undefined && end !== undefined && end > start ? end - start : undefined;
 return (mode === TimeEstimatePropertyTypes.Duration ? duration ?? range : range ?? duration) ?? fallback;
}
