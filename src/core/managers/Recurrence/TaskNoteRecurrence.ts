import { format } from "date-fns";
import { DEFAULT_TASK_CACHE_KEYS as Key, statusTypeNames } from "../../../interfaces/Enums.js";
import type { globalSettingsData } from "../../../interfaces/GlobalSettings.js";
import type { customFrontmatterCache, taskItem } from "../../../interfaces/TaskItem.js";
import { completeOccurrence, initialOccurrence } from "./Rule.js";
import { hasOccurrenceDate, instanceDay, occurrenceDateFields, occurrenceDateValue, occurrenceDay, occurrenceOutcome, occurrenceOutcomeDates, occurrenceStatusField, readModifiedInstances, universalDateKey, writeModifiedInstances, type ModifiedInstance, type OccurrenceOutcome } from "./Instances.js";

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
		const exhausted = [...instances.values()].filter(row => occurrenceOutcome(settings, row)).map(row => row.instance);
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

export type OccurrenceAction =
 | { type: "mark"; outcome: OccurrenceOutcome; at: Date }
 | { type: "revert"; outcome: OccurrenceOutcome };

/** Record an occurrence outcome. History edits can opt out of advancing the active series date. */
export function applyOccurrenceAction(
 settings: globalSettingsData, frontmatter: customFrontmatterCache, base: taskItem,
 instance: string, action: OccurrenceAction, advanceSeries = true,
): taskItem {
 if (!base.recurrence || !instanceDay(instance)) throw new Error("This recurring instance could not be found.");
 const instances = readModifiedInstances(frontmatter);
 const row: ModifiedInstance = { ...instances.get(instance), instance };
 const status = occurrenceStatusField(settings);
 const outcome = action.outcome;
 if (action.type === "revert") {
  if (!hasOccurrenceDate(settings, row, outcome)) return base;
  for (const key of occurrenceDateFields(settings, outcome)) delete row[key];
  if (outcome !== "skipped") { delete row[status]; delete row[Key.Status]; }
  if (Object.keys(row).length > 1) instances.set(instance, row);
  else instances.delete(instance);
  writeModifiedInstances(frontmatter, instances);
  return base;
 }

 const statusType = outcome === "completed" ? statusTypeNames.DONE : statusTypeNames.CANCELLED;
 const configured = outcome === "skipped" ? undefined : settings.customStatuses.find(entry => entry.type === statusType);
 if (outcome !== "skipped" && !configured) throw new Error(`Configure a ${outcome === "completed" ? "Done" : "Cancelled"} status first.`);
 if (!Number.isFinite(+action.at)) throw new Error("Choose a valid completion date and time.");

 // An occurrence has one outcome; unrelated overrides are kept when changing it.
 const previousOutcome = occurrenceOutcome(settings, row);
 for (const kind of Object.keys(occurrenceOutcomeDates) as OccurrenceOutcome[]) {
  for (const key of occurrenceDateFields(settings, kind)) delete row[key];
 }
 if (configured || previousOutcome === "completed" || previousOutcome === "cancelled") {
  delete row[status];
  delete row[Key.Status];
 }
 if (configured) row[status] = configured.name;
 row[occurrenceOutcomeDates[outcome]] = action.at.toISOString();
 instances.set(instance, row);

 let updated = base;
 if (advanceSeries && instance === occurrenceDay(settings, base)) {
  const excluded = [...instances.values()].filter(entry => occurrenceOutcome(settings, entry)).map(entry => entry.instance);
  const anchor = base.recurrenceAnchor ?? readRecurrenceAnchor(frontmatter) ?? "scheduled";
  const result = completeOccurrence(base.recurrence, anchor, { scheduled: instance }, format(action.at, "yyyy-MM-dd"), [], excluded);
  if (result.next) {
   const key = universalDateKey(settings);
   updated = {
    ...base,
    [key]: occurrenceDateValue(settings, result.next.scheduled, base[key]),
    ...(anchor === "completion" ? { recurrence: result.recurrence } : {}),
   };
  }
 }
 writeModifiedInstances(frontmatter, instances);
 return updated;
}
