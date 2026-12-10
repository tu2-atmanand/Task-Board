import { FrontMatterCache } from "obsidian";
import { DEFAULT_TASK_CACHE_KEYS, PropertyTypeConfig } from "./Enums.js";
import {
	getDateOnlyEpochFromDateValue,
	getDateTimeEpochFromDateValue,
	parseDateOnlyValue,
	parseDateTimeValue,
} from "../utils/DateTimeCalculations.js";
import { DEFAULT_DATE_FORMAT, DEFAULT_DATE_TIME_FORMAT } from "./Constants.js";

export interface taskLocation {
	startLine: number; // The line number where the task starts
	startCharIndex: number; // The character position where the task starts
	endLine: number; // The line number where the task ends
	endCharIndex: number; // The character position where the task ends
}

export type GoogleReminderMethod = "popup" | "email";

export interface Reminder {
	id: string;
	type: "absolute" | "relative";
	relatedTo?: string;
	offset?: string;
	absoluteTime?: string;
	description?: string;
	googleMethod?: GoogleReminderMethod;
}

export type CustomTaskPropertyValueType = string | number | boolean | string[];

/**
 * Coerce a configured custom-property value without changing built-in task fields.
 *
 * Date and date-time values are stored as epoch milliseconds. Unparseable
 * dates return undefined so invalid source values do not enter the task cache.
 *
 * @param value Any value you want to type check against its configured type.
 * @param type The data-type in which format the value of the property should be stored.
 */
export function coerceCustomTaskPropertyValue(
	value: unknown,
	type: PropertyTypeConfig,
	preferredDateFormat?: string,
	fallbackDateFormat?: string,
): CustomTaskPropertyValueType | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	switch (type) {
		case PropertyTypeConfig.boolean:
			if (typeof value === "boolean") return value;
			if (typeof value === "string") {
				if (value.toLowerCase() === "true") return true;
				if (value.toLowerCase() === "false") return false;
			}
			return undefined;
		case PropertyTypeConfig.numeric: {
			const numberValue =
				typeof value === "number" ? value : Number(value);
			return Number.isFinite(numberValue) ? numberValue : undefined;
		}
		case PropertyTypeConfig.list:
			return Array.isArray(value)
				? value.map(String)
				: typeof value === "string"
					? value
							.split(",")
							.map((item) => item.trim())
							.filter(Boolean)
					: undefined;
		case PropertyTypeConfig.text:
		case PropertyTypeConfig.time:
			return typeof value === "string" ? value : JSON.stringify(value);
		case PropertyTypeConfig.date:
		case PropertyTypeConfig.dateTime: {
			if (type === PropertyTypeConfig.date) {
				if (value instanceof Date) {
					return Number.isFinite(value.getTime())
						? getDateOnlyEpochFromDateValue(value)
						: undefined;
				}
				if (typeof value === "number") {
					return Number.isFinite(value) &&
						Number.isFinite(new Date(value).getTime())
						? getDateOnlyEpochFromDateValue(new Date(value))
						: undefined;
				}
				if (typeof value !== "string") return undefined;
				const dateOnlyValue = parseDateOnlyValue(
					value,
					preferredDateFormat ??
						fallbackDateFormat ??
						DEFAULT_DATE_FORMAT,
				);
				return dateOnlyValue && Number.isFinite(dateOnlyValue.getTime())
					? dateOnlyValue.getTime()
					: undefined;
			}

			if (value instanceof Date) {
				return Number.isFinite(value.getTime())
					? getDateTimeEpochFromDateValue(value)
					: undefined;
			}
			if (typeof value === "number") {
				if (
					!Number.isFinite(value) ||
					!Number.isFinite(new Date(value).getTime())
				) {
					return undefined;
				}
				return getDateTimeEpochFromDateValue(new Date(value));
			}
			if (typeof value !== "string") return undefined;

			// Date-only values are accepted for date-time properties and are
			// stored with UTC 12:00 as the default time. Time-only values are
			// rejected by parseDateTimeValue.
			const dateTimeValue = parseDateTimeValue(
				value,
				preferredDateFormat ?? DEFAULT_DATE_TIME_FORMAT,
				fallbackDateFormat ?? DEFAULT_DATE_FORMAT,
			);
			return dateTimeValue && Number.isFinite(dateTimeValue.getTime())
				? dateTimeValue.getTime()
				: undefined;
		}
		default:
			return undefined;
	}
}

export interface TaskTimeSession {
	startTime: string;
	endTime?: string;
	pauseTotal?: number;
}

/** Summary in whole seconds, followed by the task note’s recorded sessions. */
export type TaskTimeEntries = [{ totalTimeSpent: number }, ...TaskTimeSession[]];

export interface oldTaskItem {
	// Essential properties
	[DEFAULT_TASK_CACHE_KEYS.ID]: string; // This is a temporary random generated number only used for rendering purposes. This should not be used as an unique identifier.
	[DEFAULT_TASK_CACHE_KEYS.LegacyID]: string; // This will be a unique identifier which will be present on the task hardcoded and will be scanned.
	[DEFAULT_TASK_CACHE_KEYS.Title]: string;
	[DEFAULT_TASK_CACHE_KEYS.FilePath]: string;
	[DEFAULT_TASK_CACHE_KEYS.Status]: string;
	[DEFAULT_TASK_CACHE_KEYS.TaskLocation]: taskLocation; // Only for inline-task.

	// Optional properties
	[DEFAULT_TASK_CACHE_KEYS.Body]?: string[];
	[DEFAULT_TASK_CACHE_KEYS.Priority]?: number;
	[DEFAULT_TASK_CACHE_KEYS.Tags]?: string[];
	[DEFAULT_TASK_CACHE_KEYS.FrontMatterTags]?: string[]; // Tags extracted from frontmatter
	[DEFAULT_TASK_CACHE_KEYS.Time]?: string;
	[DEFAULT_TASK_CACHE_KEYS.TimeEntries]?: TaskTimeEntries;
	[DEFAULT_TASK_CACHE_KEYS.Duration]?: number;
	[DEFAULT_TASK_CACHE_KEYS.CreatedDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.StartDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.EndDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.ScheduledDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.DueDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.CompletedDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.CancelledDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.SkippedDate]?: number;
	[DEFAULT_TASK_CACHE_KEYS.Reminder]?: number | Reminder[]; // Legacy epoch or task-note reminders.
	[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks]?: string[]; // Array of task IDs that this task depends on
	[DEFAULT_TASK_CACHE_KEYS.Recurrence]?: string;
	/** Original universal day of an occurrence, even when its displayed date moves. */
	recurrenceInstance?: string;
	/** Serialized Google event link from task-note frontmatter. */
	googleCalendarEvent?: string;
	recurrenceAnchor?: "scheduled" | "completion";
	// onCompletion?: number;
}

/**
 * An interface to build a cache for a task object with default
 * properties as well as user's custom properties.
 *
 * Date and date-time cache fields use epoch milliseconds.
 */
export type taskItem = oldTaskItem &
	Record<string, CustomTaskPropertyValueType | Reminder[] | taskLocation | TaskTimeEntries | undefined>;

/**
 * An interface to build a cache for a task object with default
 * properties as well as user's custom properties.
 */
export type taskItemWithCustomProperties = oldTaskItem &
	Record<string, CustomTaskPropertyValueType | Reminder[] | taskLocation | TaskTimeEntries | undefined>;

export interface customFrontmatterCache extends FrontMatterCache {
	timeEntries?: unknown;
	title?: string;
	status?: string;
	priority?: string | number;
	tags?: string[] | string;
	"created-date"?: string | number | Date;
	"start-date"?: string | number | Date;
	"schedule-date"?: string | number | Date;
	"due-date"?: string | number | Date;
	"cancelled-date"?: string | number | Date;
	"completed-date"?: string | number | Date;
	reminder?: string | number | Date | Reminder[];
}

export interface noteItem {
	filePath: string;
	frontmatter: unknown; // The frontmatter of the note
	reminder: string; // A date-time value.
}

export interface jsonCacheData {
	VaultName: string; // Name of the vault
	Modified_at: string; // Last modified date of the JSON file
	Pending: {
		[filePath: string]: taskItemWithCustomProperties[]; // Maps file paths to arrays of pending tasks
	};
	Completed: {
		[filePath: string]: taskItemWithCustomProperties[]; // Maps file paths to arrays of completed tasks
	};
	// Notes: noteItem[]; -- @deprecated v1.9.0
}

export interface tasksJsonData {
	Pending: {
		[filePath: string]: taskItemWithCustomProperties[]; // Maps file paths to arrays of pending tasks
	};
	Completed: {
		[filePath: string]: taskItemWithCustomProperties[]; // Maps file paths to arrays of completed tasks
	};
}

export interface taskJsonMerged {
	Pending: taskItemWithCustomProperties[];
	Completed: taskItemWithCustomProperties[];
}

export interface cursorLocationInterface {
	lineNumber: number;
	charIndex: number;
}

export interface UpdateTaskEventData {
	taskID: string;
	state: boolean;
}
