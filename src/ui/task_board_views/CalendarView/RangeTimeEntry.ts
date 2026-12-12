import { processTaskNoteFrontmatter } from "../../../utils/task_note/TaskNoteActivityWrites.js";
import { Notice } from "obsidian";
import type TaskBoard from "../../../../main.js";
import type { customFrontmatterCache, taskItem } from "../../../interfaces/TaskItem.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../../interfaces/Enums.js";
import { withTimeSpentSummary } from "../../../core/managers/Pomodoro/TimeEntries.js";
import { isTaskNotePresentInFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";
import type { CalendarRange } from "./RangeAction.js";

export async function addCalendarTimeEntry(plugin: TaskBoard, task: taskItem, { day, start, end }: CalendarRange) {
 const at = (minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
 const startTime = at(start), endTime = at(end);
 if (!(+endTime > +startTime)) throw new Error("The selected range has no elapsed time. Choose a different range.");
 const file = plugin.app.vault.getFileByPath(task.filePath);
 if (!file) throw new Error("The selected task note could not be found.");
 const settings = plugin.settings.data;
 const tagKey = settings.taskProperties.find(property => property.key === DEFAULT_TASK_CACHE_KEYS.Tags)?.id;
 await processTaskNoteFrontmatter(plugin, file, (fm: customFrontmatterCache) => {
  if (!isTaskNotePresentInFrontmatter(settings.taskNoteIdentifierTag, fm, tagKey)) throw new Error("Only task notes can record time entries.");
  if (fm.timeEntries != null && !Array.isArray(fm.timeEntries)) throw new Error("The task's timeEntries property is not a list.");
  fm.timeEntries = withTimeSpentSummary([
   ...(Array.isArray(fm.timeEntries) ? fm.timeEntries : []),
   { startTime: startTime.toISOString(), endTime: endTime.toISOString() },
  ]);
 });
 const rescanned = await plugin.vaultScanner.extractTasksFromFiles([file], false).catch(() => false);
 if (!rescanned) new Notice("The time entry was saved, but the task could not be rescanned.");
}
