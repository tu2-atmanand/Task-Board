import { format } from "date-fns";
import type TaskBoard from "../../../../main.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { assignedTimeByDay } from "../../../ui/task_board_views/CalendarView/AssignedTime.js";
import { getDurationDate } from "../../../utils/TimeEstimate.js";
import { focusEstimate, isTaskNote } from "./Selection.js";

export function scheduledTasks(plugin: TaskBoard, now: number, task?: taskItem) {
	const day = new Date(now);
	const today = format(day, "yyyy-MM-dd");
	const pending = task ? [task] : Object.values(plugin.vaultScanner.tasksCache.Pending).flat();
	const entries = assignedTimeByDay(plugin, { Pending: pending, Completed: [] }, today, today, today).get(today) ?? [];
	const at = (minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime();

	return entries.flatMap(entry => {
		if (entry.startMinutes === null || entry.endMinutes === null || (entry.state === "completed" || entry.state === "cancelled" || entry.state === "skipped") ||
			(!task && !isTaskNote(plugin, entry.task))) return [];
		const estimate = focusEstimate(entry.task, plugin.settings.data.timeEstimateProperty);
		const originalStart = getDurationDate(plugin.settings.data, entry.task);
		const start = originalStart !== undefined && format(originalStart, "yyyy-MM-dd") === today
			? originalStart : at(entry.startMinutes);
		const end = estimate?.key === "duration" ? start + estimate.minutes * 60_000 : at(entry.endMinutes);
		return [{ task: entry.task, start, end, assignedEnd: estimate || originalStart !== undefined ? end : undefined, key: JSON.stringify([entry.task.filePath, today, entry.startMinutes]) }];
	}).sort((a, b) => a.start - b.start);
}
