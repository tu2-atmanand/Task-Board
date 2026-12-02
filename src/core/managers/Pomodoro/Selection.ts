import { parseClockTime } from "../../../ui/task_board_views/CalendarView/AssignedTime.js";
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
  return isTaskNote(plugin, task, tagKey);
 });
}

export function isTaskNote(plugin: TaskBoard, task: taskItem, tagKey = plugin.settings.data.taskProperties.find(p => p.key === String(Key.Tags))?.id) {
  const file = plugin.app.vault.getFileByPath(task.filePath);
  const fm = file && plugin.app.metadataCache.getFileCache(file)?.frontmatter;
  return isTaskNotePresentInFrontmatter(plugin.settings.data.taskNoteIdentifierTag, fm || undefined, tagKey);
}

export function focusEstimate(task: taskItem | undefined, mode: TimeEstimatePropertyTypes) {
 if (!task) return;
 const duration = validDuration(task[Key.Duration]);
 const parts = (task[Key.Time] ?? "").split(/\s*[-–]\s*/);
 const start = parts.length === 2 ? parseClockTime(parts[0]) : null;
 const end = parts.length === 2 ? parseClockTime(parts[1]) : null;
 const range = start !== null && end !== null && end > start ? { key: Key.Time, minutes: end - start, start, end } as const : undefined;
 const length = duration === undefined ? undefined : { key: Key.Duration, minutes: duration } as const;
 return mode === TimeEstimatePropertyTypes.Duration ? length ?? range : range ?? length;
}

export function focusMinutes(task: taskItem | undefined, defaultMinutes: unknown, mode: TimeEstimatePropertyTypes): number {
 return focusEstimate(task, mode)?.minutes ?? validDuration(defaultMinutes) ?? 25;
}
