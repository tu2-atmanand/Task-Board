import { format } from "date-fns";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig, statusTypeNames } from "../../../interfaces/Enums.js";
import type { globalSettingsData } from "../../../interfaces/GlobalSettings.js";
import type { customFrontmatterCache, taskItem } from "../../../interfaces/TaskItem.js";
import { completeOccurrence, initialOccurrence, shiftDates } from "./Rule.js";

const anchorField = "recurrenceAnchor";
const historyField = "completeInstances";
const skippedField = "skippedInstances";

function asDates(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function dateOf(value: number | undefined): string | undefined {
	return typeof value === "number" && Number.isFinite(value) ? format(value, "yyyy-MM-dd") : undefined;
}

function asLocalEpoch(value: string): number {
	const [year, month, day] = value.split("-").map(Number);
	return new Date(year, month - 1, day).getTime();
}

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

	const today = format(new Date(), "yyyy-MM-dd");
	const dates = {
		scheduled: dateOf(requested[Key.ScheduledDate]),
		due: dateOf(requested[Key.DueDate]),
		start: dateOf(requested[Key.StartDate]),
		created: dateOf(requested[Key.CreatedDate]),
	};
	const statusType = (symbol?: string) => settings.customStatuses.find((status) => status.symbol === symbol)?.type;
	const completing = statusType(requested[Key.Status]) === statusTypeNames.DONE &&
		statusType(previousStatus) !== statusTypeNames.DONE;
	const completeInstances = asDates(frontmatter[historyField]);
	const source = dates.scheduled || dates.due || dates.start || dates.created || today;

	// A second click may submit the old board card before the rescan finishes.
	if (completing && previousRule && previousScheduled !== undefined &&
		dateOf(previousScheduled) !== dates.scheduled &&
		(completeInstances.includes(source) || previousRule !== recurrence && completeInstances.includes(today))) {
		return null;
	}

	const update: taskItem = { ...requested };
	const applyDates = (next: ReturnType<typeof shiftDates>) => {
		const shiftDate = (key: Key.ScheduledDate | Key.DueDate | Key.StartDate, day?: string) => {
			if (!day) return;
			const date = new Date(asLocalEpoch(day));
			const previous = requested[key];
			if (typeof previous === "number" && settings.taskProperties?.some((property) =>
				property.key === key && property.type === PropertyTypeConfig.dateTime)) {
				const time = new Date(previous);
				date.setHours(time.getHours(), time.getMinutes(), time.getSeconds(), time.getMilliseconds());
			}
			update[key] = +date;
		};
		shiftDate(Key.ScheduledDate, next.scheduled);
		shiftDate(Key.DueDate, next.due);
		shiftDate(Key.StartDate, next.start);
	};

	if (completing) {
		const anchor = requested.recurrenceAnchor ?? readRecurrenceAnchor(frontmatter);
		const result = completeOccurrence(recurrence, anchor ?? "scheduled", dates, today,
			completeInstances, asDates(frontmatter[skippedField]));
		frontmatter[historyField] = result.completeInstances;
		update[Key.Recurrence] = result.recurrence;
		if (result.next) {
			applyDates(result.next);
			update[Key.Status] = previousStatus ??
				settings.customStatuses.find(({ type }) => type === statusTypeNames.TODO)?.symbol ?? " ";
			update[Key.CompletedDate] = undefined;
			update[Key.CancelledDate] = undefined;
		}
	} else if (recurrence !== previousRule) {
		const first = initialOccurrence(recurrence, source, previousRule ? dates.scheduled : undefined);
		update[Key.Recurrence] = first.recurrence;
		applyDates(shiftDates(dates, source, first.date));
	}

	return update;
}
