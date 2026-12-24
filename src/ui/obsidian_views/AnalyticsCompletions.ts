import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig, statusTypeNames } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { occurrenceDay, occurrenceOutcome, readModifiedInstances } from "../../core/managers/Recurrence/Instances.js";
import { focusEstimate } from "../../core/managers/Pomodoro/Selection.js";
import { formatDateStringAsPerSettings, isDateOnlyEpoch } from "../../utils/DateTimeCalculations.js";
import { projectTaskInstance, recurringNoteFrontmatter } from "../../utils/task_note/TaskNoteUtils.js";
import { dayKey, type Completion } from "./AnalyticsData.js";

export function indexCompletions(plugin: TaskBoard, tasks: taskItem[], done: Set<taskItem>) {
	const settings = plugin.settings.data;
	const result = new Map<string, Completion[]>();
	const dateOnly = settings.taskProperties.some(p => p.key === String(Key.CompletedDate) && p.type === PropertyTypeConfig.date);
	const completionDay = (task: taskItem) => {
		const stamp = task[Key.CompletedDate];
		if (typeof stamp !== "number" || !Number.isFinite(+new Date(stamp))) return;
		return dateOnly || isDateOnlyEpoch(stamp) ? formatDateStringAsPerSettings(stamp, "yyyy-MM-dd") : dayKey(new Date(stamp));
	};
	const add = (date: string, task: taskItem, estimateFrom = task) => {
		const seconds = (focusEstimate(estimateFrom, settings.timeEstimateProperty)?.minutes ?? 0) * 60;
		const rows = result.get(date);
		if (rows) rows.push({ task, seconds });
		else result.set(date, [{ task, seconds }]);
	};
	const doneSymbols = new Set(settings.customStatuses.filter(status => status.type === statusTypeNames.DONE).map(status => status.symbol));
	for (const task of tasks) {
		const isDone = done.has(task) && doneSymbols.has(task.status);
		if (task[Key.Recurrence]) {
			const instances = readModifiedInstances(recurringNoteFrontmatter(plugin, task));
			for (const [date, row] of instances) {
				if (occurrenceOutcome(settings, row) === "completed") add(date, task, projectTaskInstance(plugin, task, date, row));
			}
			const current = occurrenceDay(settings, task);
			if (isDone && current && !instances.has(current)) add(current, task);
		} else if (isDone) {
			const date = completionDay(task);
			if (date) add(date, task);
		}
	}
	return result;
}
