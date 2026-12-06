import { t } from "../utils/lang/helper.js";
import { DEFAULT_TASK_CACHE_KEYS } from "./Enums.js";
import { CustomStatus } from "./GlobalSettings.js";
import { taskItem } from "./TaskItem.js";

export const priorityEmojis: { [key: number]: string } = {
	0: "0",
	1: "🔺", // Highest
	2: "⏫", // High
	3: "🔼", // Medium
	4: "🔽", // Low
	5: "⏬", // Lowest
};

export const priorityNames: { [key: number]: string } = {
	0: "none",
	1: "Highest",
	2: "High",
	3: "Medium",
	4: "Low",
	5: "Lowest",
};

export interface priorityDropDownOption {
	value: number;
	text: string;
}

export interface StatusDropdownOption {
	value: string; // The symbol used as option value
	label: string; // Display text: "Name [symbol]"
	tooltip?: string; // Optional hover text
	group?: string; // Optional group/type for optgroup
	metadata?: CustomStatus; // Full status object for advanced use
}

export interface GroupedStatusOptions {
	type: string;
	label: string; // Human-readable group label
	options: StatusDropdownOption[];
}

export type StatusDropdownOutput =
	| { type: "flat"; options: StatusDropdownOption[] }
	| { type: "grouped"; groups: GroupedStatusOptions[] };

export interface GetCustomStatusOptionsConfig {
	mode?: "flat" | "grouped"; // Output format
	includePlaceholder?: boolean; // Add "Select..." option
	placeholderText?: string; // Custom placeholder text
	showTooltips?: boolean; // Include tooltip with next status
	formatLabel?: (status: CustomStatus) => string; // Custom label formatter
	groupLabelFormatter?: (type: string) => string; // Custom group label
	validateSymbols?: boolean; // Check for duplicate symbols
}

export const defaultTaskStatuses = {
	unchecked: " ",
	incomplete: " ",
	pending: " ",
	todo: " ",
	regular: "x",
	checked: "X",
	done: "x",
	dropped: "-",
	forward: ">",
	migrated: "<",
	rescheduled: ">",
	scheduled: "<",
	date: "D",
	question: "?",
	halfDone: "/",
	inprogress: "/",
	add: "+",
	research: "R",
	important: "!",
	idea: "i",
	brainstorm: "B",
	pro: "P",
	con: "C",
	quote: "Q",
	note: "N",
	bookmark: "b",
	information: "I",
	paraphrase: "p",
	location: "L",
	example: "E",
	answer: "A",
	reward: "r",
	choice: "c",
	doing: "d",
	time: "T",
	character: "@",
	talk: "t",
	outline: "O",
	conflict: "~",
	world: "W",
	find: "f",
	foreshadow: "F",
	favorite: "H",
	symbolism: "&",
	secret: "s",
};

export const EMPTY_TASK_ITEM: taskItem = {
	[DEFAULT_TASK_CACHE_KEYS.ID]: "",
	[DEFAULT_TASK_CACHE_KEYS.LegacyID]: "",
	[DEFAULT_TASK_CACHE_KEYS.Status]: defaultTaskStatuses.unchecked,
	[DEFAULT_TASK_CACHE_KEYS.Title]: "",
	[DEFAULT_TASK_CACHE_KEYS.FilePath]: "",
	[DEFAULT_TASK_CACHE_KEYS.TaskLocation]: {
		startLine: 0,
		startCharIndex: 0,
		endLine: 0,
		endCharIndex: 0,
	},
};

/**
 * The keys from this constant should be same as the values in {@link DEFAULT_TASK_CACHE_KEYS} enum.
 */
export const taskItemKeyToNameMapping: { [key: string]: string } = {
	[DEFAULT_TASK_CACHE_KEYS.ID]: "ID",
	[DEFAULT_TASK_CACHE_KEYS.Title]: "Title",
	[DEFAULT_TASK_CACHE_KEYS.Body]: "Body",
	[DEFAULT_TASK_CACHE_KEYS.SubTasks]: "Sub tasks",
	[DEFAULT_TASK_CACHE_KEYS.Status]: "Status",
	[DEFAULT_TASK_CACHE_KEYS.Priority]: "Priority",
	[DEFAULT_TASK_CACHE_KEYS.Tags]: "Tags",
	[DEFAULT_TASK_CACHE_KEYS.Time]: "Time",
	[DEFAULT_TASK_CACHE_KEYS.Reminder]: "Reminder",
	[DEFAULT_TASK_CACHE_KEYS.CreatedDate]: "Created date",
	[DEFAULT_TASK_CACHE_KEYS.StartDate]: "Start date",
	[DEFAULT_TASK_CACHE_KEYS.EndDate]: "End date",
	[DEFAULT_TASK_CACHE_KEYS.ScheduledDate]: "Scheduled date",
	[DEFAULT_TASK_CACHE_KEYS.DueDate]: "Due date",
	[DEFAULT_TASK_CACHE_KEYS.CompletedDate]: "Completed date",
	[DEFAULT_TASK_CACHE_KEYS.CancelledDate]: "Cancelled date",
	[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks]: "Blocked by tasks",
	[DEFAULT_TASK_CACHE_KEYS.FilePath]: "Source file",
	[DEFAULT_TASK_CACHE_KEYS.FrontMatterTags]: "Frontmatter tags",
	[DEFAULT_TASK_CACHE_KEYS.TaskLocation]: "Task location",
	[DEFAULT_TASK_CACHE_KEYS.Recurrence]: "Recurrence",
	[DEFAULT_TASK_CACHE_KEYS.Duration]: "Duration",

	// Below properties are not supported yet but will be implemented soon.
	[DEFAULT_TASK_CACHE_KEYS.LastModified]: "Last modified",
	[DEFAULT_TASK_CACHE_KEYS.OnCompletion]: "On completion",
};

export const columnTypeAndNameMapping: { [key: string]: string } = {
	undated: "Undated",
	dated: "Dated",
	namedTag: "Tagged",
	untagged: "Untagged",
	otherTags: "Other Tags",
	taskStatus: "Status",
	taskPriority: "Priority",
	pathFiltered: "Path filtered",
	completed: "Completed",
	allPending: "All pending tasks",
};

// -----------------------------------------
//        DEPRECATED
// -----------------------------------------

/**
 * @deprecated - Dont use the below array for dropdowns directly.
 * Use the "Custom statuses" setting configured by user.
 * only user configured statuses will be used by this plugin.
 */
export const taskStatusesDropdown = [
	{ value: defaultTaskStatuses.unchecked, text: "Unchecked [ ]" },
	{ value: defaultTaskStatuses.regular, text: "Regular [x]" },
	{ value: defaultTaskStatuses.checked, text: "Checked [X]" },
	{ value: defaultTaskStatuses.dropped, text: "Dropped [-]" },
	{ value: defaultTaskStatuses.forward, text: "Forward [>]" },
	{ value: defaultTaskStatuses.migrated, text: "Migrated [<]" },
	{ value: defaultTaskStatuses.date, text: "Date [D]" },
	{ value: defaultTaskStatuses.question, text: "Question [?]" },
	{ value: defaultTaskStatuses.halfDone, text: "In progress [/]" },
	{ value: defaultTaskStatuses.add, text: "Add [+]" },
	{ value: defaultTaskStatuses.research, text: "Research [R]" },
	{ value: defaultTaskStatuses.important, text: "Important [!]" },
	{ value: defaultTaskStatuses.idea, text: "Idea [i]" },
	{ value: defaultTaskStatuses.brainstorm, text: "Brainstorm [B]" },
	{ value: defaultTaskStatuses.pro, text: "Pro [P]" },
	{ value: defaultTaskStatuses.con, text: "Con [C]" },
	{ value: defaultTaskStatuses.quote, text: "Quote [Q]" },
	{ value: defaultTaskStatuses.note, text: "Note [N]" },
	{ value: defaultTaskStatuses.bookmark, text: "Bookmark [b]" },
	{ value: defaultTaskStatuses.information, text: "Information [I]" },
	{ value: defaultTaskStatuses.paraphrase, text: "Paraphrase [p]" },
	{ value: defaultTaskStatuses.location, text: "Location [L]" },
	{ value: defaultTaskStatuses.example, text: "Example [E]" },
	{ value: defaultTaskStatuses.answer, text: "Answer [A]" },
	{ value: defaultTaskStatuses.reward, text: "Reward [r]" },
	{ value: defaultTaskStatuses.choice, text: "Choice [c]" },
	{ value: defaultTaskStatuses.doing, text: "Doing [d]" },
	{ value: defaultTaskStatuses.time, text: "Time [T]" },
	{ value: defaultTaskStatuses.character, text: "Character [@]" },
	{ value: defaultTaskStatuses.talk, text: "Talk [t]" },
	{ value: defaultTaskStatuses.outline, text: "Outline [o]" },
	{ value: defaultTaskStatuses.conflict, text: "Conflict [~]" },
	{ value: defaultTaskStatuses.world, text: "World [W]" },
	{ value: defaultTaskStatuses.find, text: "Find [f]" },
	{ value: defaultTaskStatuses.foreshadow, text: "Foreshadow [F]" },
	{ value: defaultTaskStatuses.favorite, text: "Favorite [H]" },
	{ value: defaultTaskStatuses.symbolism, text: "Symbolism [&]" },
	{ value: defaultTaskStatuses.secret, text: "Secret [s]" },
];
