import { format } from "date-fns";
import { DEFAULT_TASK_CACHE_KEYS as Key, statusTypeNames } from "../../../interfaces/Enums.js";
import type { globalSettingsData } from "../../../interfaces/GlobalSettings.js";
import type { customFrontmatterCache, taskItem } from "../../../interfaces/TaskItem.js";
import { completeOccurrence, initialOccurrence } from "./Rule.js";
import { instanceCompleted, occurrenceDateValue, occurrenceDay, readModifiedInstances, universalDateKey, writeModifiedInstances } from "./Instances.js";

const anchorField = "recurrenceAnchor";

export function readRecurrenceAnchor(frontmatter: customFrontmatterCache) {
	return frontmatter[anchorField] === "completion" ? "completion" : undefined;
}

export function writeRecurrenceAnchor(frontmatter: customFrontmatterCache, task: taskItem) {
	if (!Object.prototype.hasOwnProperty.call(task, "recurrenceAnchor")) return;
	const rule = task[Key.Recurrence];
	if (rule && task.recurrenceAnchor === "completion") frontmatter[anchorField] = "completion";
	else delete frontmatter[anchorField];
}

export function previousNoteStatus(settings: globalSettingsData, frontmatter?: customFrontmatterCache) {
	const property = settings.taskProperties.find(({ key }) => key === Key.Status);
	const value = property && frontmatter?.[property.id];
	return settings.customStatuses.find(({ name }) => name === value)?.symbol;
}

/** Apply a rule change or a completion at the task note write boundary. */
export function applyTaskNoteRecurrence(
	settings: globalSettingsData,
	frontmatter: customFrontmatterCache,
	requested: taskItem,
	previousStatus: string | undefined,
	previousRule: unknown,
	previousScheduled?: number,
): taskItem | null {
	const recurrence = requested[Key.Recurrence];
	if (!recurrence) return requested;

	const now = new Date();
	const today = format(now, "yyyy-MM-dd");
	const key = universalDateKey(settings);
	const source = occurrenceDay(settings, requested) ?? today;
	const statusFor = (symbol?: string) => settings.customStatuses.find(status => status.symbol === symbol);
	const completing = statusFor(requested[Key.Status])?.type === statusTypeNames.DONE &&
		statusFor(previousStatus)?.type !== statusTypeNames.DONE;
	const instances = readModifiedInstances(frontmatter);

	if (completing && previousRule && previousScheduled !== undefined &&
		occurrenceDay(settings, { ...requested, [key]: previousScheduled }) !== source && instances.has(source)) return null;

	const update: taskItem = { ...requested };
	if (completing) {
		const anchor = requested.recurrenceAnchor ?? readRecurrenceAnchor(frontmatter) ?? "scheduled";
		const exhausted = [...instances.values()].filter(row => row.skipped === true || instanceCompleted(settings, row)).map(row => row.instance);
		const result = completeOccurrence(recurrence, anchor, { scheduled: source }, today, [], exhausted);
		const statusKey = settings.taskProperties?.find(p => p.key === Key.Status)?.id ?? "status";
		instances.set(source, { ...instances.get(source), instance: source,
			[statusKey]: statusFor(requested[Key.Status])?.name ?? "Done", completedDate: now.toISOString() });
		writeModifiedInstances(frontmatter, instances);
		if (anchor === "completion") update[Key.Recurrence] = result.recurrence;
		if (result.next) {
			update[key] = occurrenceDateValue(settings, result.next.scheduled, requested[key]);
			update[Key.Status] = previousStatus ??
				settings.customStatuses.find(({ type }) => type === statusTypeNames.TODO)?.symbol ?? " ";
			// Completion dates belong to the occurrence, not to the next active task.
			update[Key.CompletedDate] = undefined;
		}
		// Do not clear or move any other series dates as a side effect of completing an occurrence.
	} else if (recurrence !== previousRule) {
		const first = initialOccurrence(recurrence, source, previousRule ? occurrenceDay(settings, requested) : undefined);
		update[Key.Recurrence] = first.recurrence;
		update[key] = occurrenceDateValue(settings, first.date, requested[key]);
	}

	return update;
}
