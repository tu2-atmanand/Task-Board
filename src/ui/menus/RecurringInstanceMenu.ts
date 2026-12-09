import { Notice, type Menu } from "obsidian";
import type TaskBoard from "../../../main.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { hasOccurrenceDate, occurrenceDay, readModifiedInstances, type OccurrenceOutcome } from "../../core/managers/Recurrence/Instances.js";
import type { OccurrenceAction } from "../../core/managers/Recurrence/TaskNoteRecurrence.js";
import { parseDateTimeValue } from "../../utils/DateTimeCalculations.js";
import { changeTaskInstanceOutcome, recurringNoteFrontmatter } from "../../utils/task_note/TaskNoteUtils.js";
import { DateTimePickerModal } from "../modals/date_time_picker/DateTimePickerModal.js";

const actions = [
 ["completed", "Mark as complete", "Revert completed", "check"],
 ["cancelled", "Mark as cancelled", "Revert cancelled", "x"],
 ["skipped", "Mark as skipped", "Revert skipped", "skip-forward"],
] as const;

export function addRecurringInstanceMenu(menu: Menu, plugin: TaskBoard, task: taskItem) {
 if (!task.recurrence) return;
 const settings = plugin.settings.data;
 const instance = task.recurrenceInstance ?? occurrenceDay(settings, task);
 if (!instance) return;
 const row = readModifiedInstances(recurringNoteFrontmatter(plugin, task)).get(instance);
 const apply = (action: OccurrenceAction) => {
  void changeTaskInstanceOutcome(plugin, task, instance, action).catch((error: unknown) => {
   new Notice(error instanceof Error ? error.message : "Could not update the recurring instance.");
  });
 };
 const mark = (outcome: OccurrenceOutcome, at = new Date()) => apply({ type: "mark", outcome, at });

 menu.addItem(item => {
  const submenu = item.setTitle("Recurring instance").setIcon("repeat").setSubmenu();
  for (const [outcome, title, undo, icon] of actions) {
   const reverting = hasOccurrenceDate(settings, row, outcome);
   submenu.addItem(entry => entry.setTitle(reverting ? undo : title).setIcon(reverting ? "undo-2" : icon)
    .onClick(() => reverting ? apply({ type: "revert", outcome }) : mark(outcome)));
  }
  submenu.addItem(entry => entry.setTitle("Completed on (pick date)").setIcon("calendar-clock").onClick(() => {
   const picker = new DateTimePickerModal(plugin, "Completion");
   picker.onDateTimeSelected = value => {
    const date = value.includes("T") ? parseDateTimeValue(value, `${settings.dateFormat || "yyyy-MM-dd"}'T'HH:mm`, settings.dateFormat) : null;
    if (!date) { new Notice("Choose both a completion date and a time."); return; }
    mark("completed", date);
   };
   picker.open();
  }));
 });
}
