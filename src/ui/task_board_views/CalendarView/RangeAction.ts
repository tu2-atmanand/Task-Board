import { format } from "date-fns";
import { canWrite } from "../../../services/google_calendar/GoogleCalendarApi.js";
import { GoogleEventModal } from "../../../services/google_calendar/GoogleEventModal.js";
import { Menu, Notice } from "obsidian";
import type TaskBoard from "../../../../main.js";
import { CalendarNewItem } from "../../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { EMPTY_TASK_ITEM } from "../../../interfaces/Mapping.js";
import { bugReporterManagerInsatance } from "../../../core/managers/BugReporter.js";
import { taskNotes } from "../../../core/managers/Pomodoro/Selection.js";
import { calendarDurationFields, formatClockTime } from "../../../utils/TimeEstimate.js";
import { getDateOnlyEpochFromLocalDate } from "../../../utils/DateTimeCalculations.js";
import { openAddNewTaskModal, openAddNewTaskNoteModal } from "../../modals/OpenModals.js";
import { openTaskSelector } from "../../modals/TaskSelectorWithCreateModal.js";
import { addCalendarTimeEntry } from "./RangeTimeEntry.js";

export interface CalendarRange {
 day: Date;
 start: number;
 end: number;
}

const options = [
 [CalendarNewItem.InlineTask, "Inline task", "list-todo"],
 [CalendarNewItem.NoteTask, "Task note", "file-text"],
 [CalendarNewItem.SelectExisting, "Select existing", "search"],
 [CalendarNewItem.TimeEntry, "Time entry", "clock"],
] as const;

export function runCalendarRangeAction(
 plugin: TaskBoard,
 range: CalendarRange,
 anchor: { x: number; y: number; document: Document },
 scheduleTask: (task: taskItem) => Promise<void>,
) {
 const initialTask = (): taskItem => ({
  ...EMPTY_TASK_ITEM, body: [], tags: [], frontmatterTags: [],
  ...(calendarDurationFields(plugin.settings.data, range.day, range.start, range.end - range.start) ?? {
   startDate: getDateOnlyEpochFromLocalDate(range.day),
   time: `${formatClockTime(range.start)} - ${formatClockTime(range.end)}`,
  }),
 });
 const run = (type: typeof options[number][0]) => {
  if (type === CalendarNewItem.InlineTask) return openAddNewTaskModal(plugin, undefined, initialTask());
  if (type === CalendarNewItem.NoteTask) return openAddNewTaskNoteModal(plugin, initialTask());

  const timeEntry = type === CalendarNewItem.TimeEntry;
  const tasks = plugin.vaultScanner.tasksCache;
  const candidates = timeEntry ? taskNotes(plugin) : [...Object.values(tasks.Pending).flat(), ...Object.values(tasks.Completed).flat()];
  openTaskSelector(plugin, candidates, task => {
   if (!task) return;
   const update = timeEntry ? addCalendarTimeEntry(plugin, task, range) : scheduleTask(task);
   void update.catch((error: unknown) => {
    bugReporterManagerInsatance.addToLogs(217, String(error), "RangeAction.ts/runCalendarRangeAction");
    new Notice(error instanceof Error ? error.message : "Unable to save the calendar change.");
   });
  }, { title: timeEntry ? "Choose a task note for the time entry" : "Choose an existing task to schedule" });
 };
 const configured = plugin.settings.data.calendarView?.newTaskType;
 const action = options.find(([type]) => type === configured);
 if (action) return run(action[0]);

 const menu = new Menu();
 for (const [type, title, icon] of options) menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(() => run(type)));
 const google = plugin.googleCalendar;
 if (google?.ready && google.calendars.some(canWrite)) {
  menu.addItem(item => item.setTitle("Create Google event").setIcon("calendar-plus")
   .onClick(() => new GoogleEventModal(plugin, format(range.day, "yyyy-MM-dd"), undefined, range).open()));
 }
 menu.showAtPosition({ x: anchor.x, y: anchor.y }, anchor.document);
}
