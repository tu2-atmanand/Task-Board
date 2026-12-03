import type TaskBoard from "../../../../main.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { showSystemReminder } from "../../../services/reminders/ReminderNotifications.js";
import { SessionReminders } from "../../../services/reminders/SessionReminders.js";
import { cleanTaskTitleLegacy } from "../../../utils/task_line/TaskContentFormatter.js";

export type PomodoroNotify = (
 task: taskItem, key: string, kind: "start" | "complete", action?: () => Promise<boolean>,
) => void;

export function pomodoroNotifications(plugin: TaskBoard) {
 const toasts = new SessionReminders(plugin);
 const notify: PomodoroNotify = (task, key, kind, action) => {
  const settings = plugin.settings.data;
  const message = kind === "start" ? "This task is scheduled to start now." : "This task’s assigned time is up.";
  toasts.show(task, key, true, {
   message,
   action: action && { label: kind === "start" ? "Start Pomodoro" : "Stop Pomodoro", run: action },
  });
  const notification = settings.showSystemNotification
   ? showSystemReminder(cleanTaskTitleLegacy(task, true, settings), message, settings.keepSystemNotificationOnScreen)
   : undefined;
  if (notification) toasts.trackNotification(key, () => notification.close?.());
 };
 return { notify, destroy: () => toasts.destroy() };
}
