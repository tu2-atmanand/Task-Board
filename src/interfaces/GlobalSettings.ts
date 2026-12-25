import { TASKS_PLUGIN_DEFAULT_SYMBOLS } from "../utils/regular_expressions/TasksPluginRegularExpr.js";
import { ESSENTIAL_VISIBLE_TASK_PROPERTIES, Filter } from "./BoardConfigs.js";
import {
	DEFAULT_DATE_FORMAT,
	DEFAULT_DATE_TIME_FORMAT,
	FRESH_INSTALL_BOARD,
} from "./Constants.js";
import {
	EditButtonMode,
	TagColorType,
	DEFAULT_TASK_CACHE_KEYS,
	mapViewArrowDirection,
	mapViewScrollAction,
	mapViewEdgeType,
	taskPropertyFormatOptions,
	scanModeOptions,
	taskCardStyleNames,
	UniversalDateOptions,
	NotificationService,
	mapViewBackgrounVariantTypes,
	mapViewNodeMapOrientation,
	RibbonIconActions,
	statusTypeNames,
	PropertyTypeConfig,
	DEFAULT_TASK_NOTE_FRONTMATTER_KEYS,
} from "./Enums.js";
import { TASK_PROPERTIES_TO_ICON_MAPPING } from "./Icons.js";
import {
	defaultTaskStatuses,
	priorityEmojis,
	priorityNames,
	taskItemKeyToNameMapping,
} from "./Mapping.js";
import { CustomTaskPropertyValueType } from "./TaskItem.js";

export type VaultScannnerFilters = {
	files: {
		polarity: number;
		values: string[];
	};
	folders: {
		polarity: number;
		values: string[];
	};
	frontmatter: {
		polarity: number;
		values: string[];
	};
	tags: {
		polarity: number;
		values: string[];
	};
};

export interface TagColor {
	name: string;
	color: string;
	priority: number;
}

/**
 * Interface for storing configuration of each task property which is supported by Task Board.
 * This can be default ones or custom properties added by user.
 */
export interface SupportedPropertiesConfig {
	default: boolean;
	key: string; // This is the value used to store this property in task cache. For custom properties, it matches id below.
	id: string; // for frontmatter, dataview format inline-tasks and other use-cases
	name: string; // which will be visible in UI
	desc: string; // If user wants to explain something about the property.
	type: PropertyTypeConfig; // Will be used to give proper format values and provide correct vaule selectors
	emoji: string; // Specifically if user is using Tasks plugin format for their inline-tasks.
	icon: string; // Lucide icon id for the specific property
	hidePropertyInNotesForInlineTasks: boolean; // Specifically used for inline-tasks to hide properties inside notes. This setting will going to replace this.plugin.settings.data.propertiesHiddenInNotes.
	defaultValue: CustomTaskPropertyValueType; // This can be an exact value or a template text which will be resolved during execution.
	rank: number; // This will mostly be used for task-notes to format the frontmatter, so the properties stays in a defined order.
	color?: string;
}

export interface CustomStatus {
	symbol: string; // The symbol representing the status (e.g., "/", "-")
	name: string; // The human-readable name of the status (e.g., "In Progress")
	nextStatusSymbol: string; // The symbol representing the next status in the workflow (e.g., "x")
	availableAsCommand: boolean; // Whether this status is available as a command in Obsidian
	type: statusTypeNames; // The type/category of the status (e.g., "IN_PROGRESS", "CANCELLED")
	lucideIcon: string; // Lucide icon id
	color?: string; // This will be used to color the icon.
	desc?: string;
}

export interface CustomPriority {
	name: string;
	rank: number;
	emoji: string;
	lucideIcon: string;
	color?: string;
	desc?: string;
}

export enum TimeEstimatePropertyTypes {
	StartAndEndTime = "startAndEndTime",
	Duration = "duration",
}

export enum TaskTypes {
	InlineTask = "inlineTask",
	NoteTask = "noteTask",
}

export enum CalendarNewItem {
	AskEveryTime = "askEveryTime",
	InlineTask = "inlineTask",
	NoteTask = "noteTask",
	SelectExisting = "selectExisting",
	TimeEntry = "timeEntry",
}

export interface TaskBoardAction {
	enabled: boolean;
	trigger: "Complete" | "Incomplete";
	type: "move" | "copy";
	targetColumn: string;
}

export interface taskBoardFilesRegistryType {
	[boardId: string]: {
		boardId: string;
		filePath: string;
		boardName: string;
		boardDescription: string;
		icon?: string;
		iconColor?: string;
	};
}

export interface pomodoroSessionsEntry {
	taskId: string;
	filepath: string;
}

export interface globalSettingsData {
	// General Tab
	scanFilters: VaultScannnerFilters;
	scanMode: scanModeOptions;
	autoAddUniqueID: boolean;
	openOnStartup: boolean;
	showModifiedFilesNotice: boolean;
	ribbonIconAction: RibbonIconActions;
	lang: string;
	tasksCacheFilePath: string;
	safeGuardFeature: boolean;

	// All UI Tab
	taskEditorDefaultTaskType: TaskTypes;
	taskEditorVisibleProperties: string[];
	taskListPropertiesOnNewLine: boolean;
	taskCardStyle: taskCardStyleNames;
	showTaskWithoutMetadata: boolean;
	usePipeToSeparateProperties: boolean;
	columnWidth: string;
	showVerticalScroll: boolean;
	editButtonAction: EditButtonMode;
	cardDoubleClickAction: EditButtonMode;
	tagColorsType: TagColorType;
	tagColors: TagColor[];
	dateHumanReadable: boolean;

	// Properties Tab
	taskProperties: SupportedPropertiesConfig[];
	ganttStartProperty?: string;
	ganttEndProperty?: string;
	customStatuses: CustomStatus[];
	customPriorities: CustomPriority[];
	timeEstimateProperty: TimeEstimatePropertyTypes;

	// Views
	//     Map View
	mapView: {
		renderVisibleNodes: boolean;
		scrollAction: mapViewScrollAction;
		background: mapViewBackgrounVariantTypes;
		mapOrientation: mapViewNodeMapOrientation;
		arrowDirection: mapViewArrowDirection;
		edgeType: mapViewEdgeType;
		animatedEdges: boolean;
		showMinimap: boolean;
	};

	calendarView: {
		newTaskType: CalendarNewItem;
		calendarShowRecurringOccurrences: boolean;
		calendarShowCompletedTasks: boolean;
		calendarShowAllDayRow: boolean;
		calendarTimeDisplay: "assigned" | "actual" | "both";
		googleCalendarVaultId?: string;
		googleCalendarEventColor?: string;
		autoConvertEventToNote: boolean;
		syncEventNoteContent: boolean;
		newNoteFolder: string;
	};

	// Pomodoro
	pomodoroInitialDuration: number;
	pomodoroAutoSelectNextTask: boolean;
	pomodoroAutoStopTaskOnEndTime: boolean;
	pomodoroAutoStopTaskOnDurationComplete: boolean;
	pomodoroAutoClearTaskOnStop: boolean;
	pomodoroNotifyOnTaskStart: boolean;
	pomodoroNotifyOnDurationComplete: boolean;
	pomodoroTimerStyle: "circle" | "rectangle";
	pomodoroTaskVisibleProperties: string[];
	activePomodoroSessions: ActivePomodoroSession[];
	pomodoroStoreNewEntryForPause: boolean;

	// Inline Tasks Tab
	taskPropertyFormat: taskPropertyFormatOptions;
	scanForAllFormat: boolean;
	preDefinedNote: string;
	archivedTasksFilePath: string;
	showFrontmatterTagsOnCards: boolean;
	/** @deprecated Migrate to SupportedPropertiesConfig.hidePropertyInNotesForInlineTasks. */
	propertiesHiddenInNotes?: DEFAULT_TASK_CACHE_KEYS[];

	// Task Notes Tab
	taskNoteIdentifierTag: string;
	autoAddActivity: boolean;
	activityUsername: string;
	activityUserIcon: string;
	activityUserColor: string;
	taskNoteDefaultLocation: string;
	archivedTBNotesFolderPath: string;
	/** @deprecated Migrate to taskProperties. */
	frontmatterFormatting?: FrontmatterFormattingInterface[];

	// Automations
	boundTaskCompletionToChildTasks: boolean;
	/** @deprecated - 2.0.0 - Users can now directly set the initial values inside {@link taskProperties} */
	autoAddUniversalDate?: boolean;
	/** @deprecated - 2.0.0 - Users can now directly set the initial values inside {@link taskProperties} */
	autoAddCreatedDate?: boolean;
	autoAddCompletedDate: boolean;
	autoAddCancelledDate: boolean;
	autoSkipMissedRecurringInstances: boolean;
	// Plugins Compatibility
	compatiblePlugins: {
		dailyNotesPlugin: boolean;
		dayPlannerPlugin: boolean;
		tasksPlugin: boolean;
		reminderPlugin: boolean;
		quickAddPlugin: boolean;
	};
	dailyNotesPluginComp: boolean; // TODO : Remove this duplicate
	quickAddPluginDefaultChoice: string;

	// Formats
	universalDate: string;
	dateFormat: string;
	dateTimeFormat: string;
	defaultStartTime: string;
	firstDayOfWeek?: string;
	// TODO : Below 3 settings not implemented yet
	ignoreFileNameDates: boolean;
	taskcompletedInLocalTime: boolean;
	taskcompletedShowUtcOffset: boolean;

	// Experimental Tab
	experimentalFeatures: boolean;

	// Other Caching Settings
	uniqueIdCounter: number; // Counter to generate unique IDs for tasks. This will keep track of the last used ID.
	dragAutoScrollEdgePercent: number;
	notificationService: NotificationService;
	reminderDelivery: boolean;
	showSystemNotification: boolean;
	keepSystemNotificationOnScreen: boolean;
	actions: TaskBoardAction[];
	searchQuery?: string;
	lastViewHistory: {
		taskId?: string;
		/**
		 * To store the .taskboard file path which was viewed last time.
		 *
		 * @deprecated - This is no longer required as we can directly update the {@link taskBoardFilesRegistry}.
		 * And from the {@file TaskBoardFileManager.ts} there are helper functions which can get and set the
		 * last viewed board file object.
		 */
		boardFilePath?: string;
		/**
		 * To open the same tab which user viwed last time.
		 *
		 * @deprecated - The setting tab has been modified to use the new {@link getSettingDefinitions}.
		 * The section will be now rendered as pages and not as tabs.
		 */
		settingTab?: number;
	};
	// New settings introduced in 2.x.x series
	taskBoardFilesRegistry: taskBoardFilesRegistryType;
	enableDragnDropTouch: boolean;
	filtersWarehouse: Filter[];
	// scanVaultAtStartup: boolean; - @deprecated v1.9.0 - A better approach has been used using showModifiedFilesNotice feature.
}

export interface LegacyTaskPropertySettings {
	defaultProperties?: SupportedPropertiesConfig[];
	customProperties?: SupportedPropertiesConfig[];
}

// Define the interface for GlobalSettings based on your JSON structure
export interface PluginDataJson {
	version: string;
	data: globalSettingsData;
}

const DEFAULT_TASK_PROPERTIES_PRESENTATION: SupportedPropertiesConfig[] = [
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.ID,
		id: DEFAULT_TASK_CACHE_KEYS.ID,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.ID],
		desc: "An incremental numeric id to uniquely identify a task across the vault.",
		type: PropertyTypeConfig.numeric,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.idSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.ID],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 1,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Title,
		id: DEFAULT_TASK_CACHE_KEYS.Title,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Title],
		desc: "A short summary about the task.",
		type: PropertyTypeConfig.text,
		emoji: "", // There is no emoji for title
		icon: "", // There is no icon for title
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 2,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Status,
		id: DEFAULT_TASK_CACHE_KEYS.Status,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Status],
		desc: "The current state of the task, whether is pending, in-progress or completed.",
		type: PropertyTypeConfig.text,
		emoji: "", // There is no emoji for status
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.Status],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 3,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Priority,
		id: DEFAULT_TASK_CACHE_KEYS.Priority,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Priority],
		desc: "To rank different tasks in your queue based on their urgency.",
		type: PropertyTypeConfig.text,
		emoji: "", // There is no emoji for priority, each value will have its own emoji
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.Priority],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 4,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Tags,
		id: DEFAULT_TASK_CACHE_KEYS.Tags,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Tags],
		desc: "To add context to the tasks, add multiple tags as list.",
		type: PropertyTypeConfig.list,
		emoji: "", // There is no emoji for tags
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.Tags],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 5,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Time,
		id: DEFAULT_TASK_CACHE_KEYS.Time,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Time],
		desc: "Add a start and end time seperated by hyphen(-).",
		type: PropertyTypeConfig.time,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.time,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.Time],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 6,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Duration,
		id: DEFAULT_TASK_CACHE_KEYS.Duration,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Duration],
		desc: "While using the start-date-time and duration format to provide time estimate value for the task, use this property to add time estimate for the task in minutes.",
		type: PropertyTypeConfig.numeric,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.duration,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.Duration],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: 60, // 1 hour default value
		rank: 7,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Reminder,
		id: DEFAULT_TASK_CACHE_KEYS.Reminder,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Reminder],
		desc: "A date-time value when a reminder notification should be sent.",
		type: PropertyTypeConfig.dateTime,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.reminder,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.Reminder],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 8,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.CreatedDate,
		id: DEFAULT_TASK_CACHE_KEYS.CreatedDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.CreatedDate],
		desc: "A date-time value when the task was created.",
		type: PropertyTypeConfig.date,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.createdDateSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.CreatedDate
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 9,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.StartDate,
		id: DEFAULT_TASK_CACHE_KEYS.StartDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.StartDate],
		desc: "A date-time value from when user should or can start working on the task.",
		type: PropertyTypeConfig.date,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.startDateSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.StartDate
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 10,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.EndDate,
		id: DEFAULT_TASK_CACHE_KEYS.EndDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.EndDate],
		desc: "The last day of the task's planned range.",
		type: PropertyTypeConfig.date,
		emoji: "🔚",
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.EndDate],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 10.5,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.ScheduledDate,
		id: DEFAULT_TASK_CACHE_KEYS.ScheduledDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.ScheduledDate],
		desc: "A date-time value when this task should be actually worked on.",
		type: PropertyTypeConfig.date,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.scheduledDateSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.ScheduledDate
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 11,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.DueDate,
		id: DEFAULT_TASK_CACHE_KEYS.DueDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.DueDate],
		desc: "A date-time value which is the last date/time for this task to be completed.",
		type: PropertyTypeConfig.date,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.dueDateSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.DueDate],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 12,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.CompletedDate,
		id: DEFAULT_TASK_CACHE_KEYS.CompletedDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.CompletedDate],
		desc: "A date-time value when the task will be marked as finished/completed.",
		type: PropertyTypeConfig.dateTime,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.doneDateSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.CompletedDate
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 13,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.CancelledDate,
		id: DEFAULT_TASK_CACHE_KEYS.CancelledDate,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.CancelledDate],
		desc: "A date-time value when the task will be marked as cancelled.",
		type: PropertyTypeConfig.dateTime,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.cancelledDateSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.CancelledDate
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 14,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.BlockedByTasks,
		id: DEFAULT_TASK_CACHE_KEYS.BlockedByTasks,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks],
		desc: "Task IDs that must be completed before this task.",
		type: PropertyTypeConfig.list,
		emoji: TASKS_PLUGIN_DEFAULT_SYMBOLS.dependsOnSymbol,
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.BlockedByTasks
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 15,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.FilePath,
		id: DEFAULT_TASK_CACHE_KEYS.FilePath,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.FilePath],
		desc: "Incase of inline-task, this will be the filepath from where the task-note was created. Only applicable for inline-task to task-note conversion.",
		type: PropertyTypeConfig.text,
		emoji: "",
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[DEFAULT_TASK_CACHE_KEYS.FilePath],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 16,
	},
	{
		default: true,
		key: DEFAULT_TASK_CACHE_KEYS.Recurrence,
		id: DEFAULT_TASK_CACHE_KEYS.Recurrence,
		name: taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.Recurrence],
		desc: "A repeat rule for task notes.",
		type: PropertyTypeConfig.text,
		emoji: "",
		icon: TASK_PROPERTIES_TO_ICON_MAPPING[
			DEFAULT_TASK_CACHE_KEYS.Recurrence
		],
		hidePropertyInNotesForInlineTasks: false,
		defaultValue: "",
		rank: 17,
	},
];

const DEFAULT_CUSTOM_STATUSES_PRESENTATION: CustomStatus[] = [
	{
		symbol: defaultTaskStatuses.todo,
		name: "Todo",
		nextStatusSymbol: defaultTaskStatuses.done,
		availableAsCommand: false,
		type: statusTypeNames.TODO,
		lucideIcon: "",
	},
	{
		symbol: defaultTaskStatuses.scheduled,
		name: "Ready to start",
		nextStatusSymbol: defaultTaskStatuses.done,
		availableAsCommand: false,
		type: statusTypeNames.TODO,
		lucideIcon: "",
	},
	{
		symbol: defaultTaskStatuses.question,
		name: "In Review",
		nextStatusSymbol: defaultTaskStatuses.done,
		availableAsCommand: false,
		type: statusTypeNames.TODO,
		lucideIcon: "",
	},
	{
		symbol: defaultTaskStatuses.inprogress,
		name: "In Progress",
		nextStatusSymbol: defaultTaskStatuses.done,
		availableAsCommand: true,
		type: statusTypeNames.IN_PROGRESS,
		lucideIcon: "",
	},
	{
		symbol: defaultTaskStatuses.done,
		name: "Done",
		nextStatusSymbol: defaultTaskStatuses.todo,
		availableAsCommand: true,
		type: statusTypeNames.DONE,
		lucideIcon: "",
	},
	{
		symbol: defaultTaskStatuses.checked,
		name: "Completed",
		nextStatusSymbol: defaultTaskStatuses.todo,
		availableAsCommand: true,
		type: statusTypeNames.DONE,
		lucideIcon: "",
	},
	{
		symbol: defaultTaskStatuses.dropped,
		name: "Cancelled",
		nextStatusSymbol: defaultTaskStatuses.done,
		availableAsCommand: true,
		type: statusTypeNames.CANCELLED,
		lucideIcon: "",
	},
];

const DEFAULT_CUSTOM_PRIORITIES_PRESENTATION: CustomPriority[] = [
	{
		rank: 1,
		name: priorityNames[1],
		emoji: priorityEmojis[1],
		lucideIcon: "",
		color: "rgb(220,38,38)",
		desc: "This is the highest priority. Tasks with this priority should be complete before all other tasks.",
	},
	{
		rank: 2,
		name: priorityNames[2],
		emoji: priorityEmojis[2],
		lucideIcon: "",
		color: "rgb(213, 31, 174)",
		desc: "A high priority, but not the highest.",
	},
	{
		rank: 3,
		name: priorityNames[3],
		emoji: priorityEmojis[3],
		lucideIcon: "",
		color: "rgb(220, 217, 43)",
		desc: "A medium priority for tasks which needs an attention.",
	},
	{
		rank: 4,
		name: priorityNames[4],
		emoji: priorityEmojis[4],
		lucideIcon: "",
		color: "rgb(12, 161, 187)",
		desc: "Tasks with this priority can be completed the last.",
	},
	{
		rank: 5,
		name: priorityNames[5],
		emoji: priorityEmojis[5],
		lucideIcon: "",
		color: "rgb(22, 88, 187)",
		desc: "Tasks with this priority are least important tasks.",
	},
];

/**
 * Converts settings from before the supported-properties configuration was
 * introduced, preserving customized frontmatter keys, order, and hidden fields.
 */
export function migrateLegacyPropertySettings(
	settings: globalSettingsData,
	previousData:
		| (Partial<globalSettingsData> & LegacyTaskPropertySettings)
		| undefined,
): void {
	const oldFormatting = previousData?.frontmatterFormatting ?? [];
	const builtInKeys = new Set(
		DEFAULT_TASK_PROPERTIES_PRESENTATION.map((property) => property.key),
	);
	const hasUnifiedProperties =
		(previousData?.taskProperties?.length ?? 0) > 0 ||
		(!previousData?.defaultProperties?.length &&
			!previousData?.customProperties?.length);
	const savedProperties = hasUnifiedProperties
		? [...(previousData?.taskProperties ?? [])]
		: [
				...(previousData?.defaultProperties ?? []).map((property) => ({
					...property,
					default: true,
				})),
				...(previousData?.customProperties ?? []).map((property) => ({
					...property,
					default: false,
				})),
			];
	if (hasUnifiedProperties) {
		const existingKeys = new Set(
			savedProperties.flatMap((property) => [property.key, property.id]),
		);
		let rank =
			Math.max(0, ...savedProperties.map((property) => property.rank)) +
			1;
		for (const property of previousData?.customProperties ?? []) {
			if (existingKeys.has(property.key) || existingKeys.has(property.id))
				continue;
			savedProperties.push({
				...property,
				default: false,
				rank: rank++,
			});
			existingKeys.add(property.key);
			existingKeys.add(property.id);
		}
	}
	const configuredProperties = savedProperties.map((property) => {
		// A short-lived version renamed the cache key; retain its configured YAML key.
		const key =
			property.key === "blockedByTasks" && property.default !== false
				? DEFAULT_TASK_CACHE_KEYS.BlockedByTasks
				: property.key;
		const oldLabel = [
			"Depends on",
			"Child tasks",
			"Blocked by tasks",
		].includes(property.name);
		return {
			...property,
			key,
			...(key === String(DEFAULT_TASK_CACHE_KEYS.BlockedByTasks) &&
				oldLabel && {
					name: taskItemKeyToNameMapping[
						DEFAULT_TASK_CACHE_KEYS.BlockedByTasks
					],
					desc: "Task IDs that must be completed before this task.",
				}),
			default: property.default ?? builtInKeys.has(key),
		};
	});
	const savedByKey = new Map(
		configuredProperties.map((property) => [property.key, property]),
	);
	const nextRank =
		Math.max(0, ...configuredProperties.map((property) => property.rank)) +
		1;

	const defaultProperties = DEFAULT_TASK_PROPERTIES_PRESENTATION.map(
		(defaultProperty, index) => {
			const legacy = oldFormatting.find(
				(item) => item.taskItemKey === defaultProperty.key,
			);
			const configured = savedByKey.get(defaultProperty.key);
			const legacyName = legacy?.property;
			const propertyName =
				defaultProperty.key ===
					String(DEFAULT_TASK_CACHE_KEYS.BlockedByTasks) &&
				["Depends on", "Child tasks"].includes(legacyName ?? "")
					? defaultProperty.name
					: legacyName;
			return {
				...defaultProperty,
				...(legacy && {
					id: legacy.key,
					rank: legacy.index + 1,
					name: propertyName || defaultProperty.name,
				}),
				...configured,
				default: true,
				...(!configured &&
					hasUnifiedProperties && {
						rank: nextRank + index,
					}),
			};
		},
	);
	const customProperties = configuredProperties
		.filter(
			(property) => !property.default && !builtInKeys.has(property.key),
		)
		.sort((a, b) => a.rank - b.rank);

	settings.taskProperties = [...defaultProperties, ...customProperties];
	if (!hasUnifiedProperties) {
		settings.taskProperties
			.slice()
			.sort((a, b) => a.rank - b.rank)
			.forEach((property, index) => {
				property.rank = index + 1;
			});
	}

	for (const property of [...settings.taskProperties]) {
		if (
			previousData?.propertiesHiddenInNotes?.includes(
				property.key as DEFAULT_TASK_CACHE_KEYS,
			)
		) {
			property.hidePropertyInNotesForInlineTasks = true;
		}
	}

	delete settings.frontmatterFormatting;
	delete settings.propertiesHiddenInNotes;
	const legacySettings = settings as globalSettingsData &
		LegacyTaskPropertySettings;
	delete legacySettings.defaultProperties;
	delete legacySettings.customProperties;
}

export function getPropertiesHiddenInNotes(
	taskProperties: SupportedPropertiesConfig[],
): DEFAULT_TASK_CACHE_KEYS[] {
	const knownKeys = new Set<string>(Object.values(DEFAULT_TASK_CACHE_KEYS));
	return Array.from(
		new Set(
			taskProperties
				.filter(
					(property) =>
						property.hidePropertyInNotesForInlineTasks &&
						knownKeys.has(property.key),
				)
				.map((property) => property.key as DEFAULT_TASK_CACHE_KEYS),
		),
	);
}

export function getHiddenPropertyConfigs(
	taskProperties: SupportedPropertiesConfig[],
): SupportedPropertiesConfig[] {
	return taskProperties.filter(
		(property) => property.hidePropertyInNotesForInlineTasks,
	);
}

export const langCodes: { [key: string]: string } = {
	en: "English",
	ar: "العربية",
	cs: "čeština",
	da: "Dansk",
	de: "Deutsch",
	es: "Español",
	fr: "français",
	hi: "हिन्दी",
	id: "Bahasa Indonesia",
	it: "Italiano",
	ja: "日本語",
	ko: "한국어",
	nl: "Nederlands",
	no: "Norsk",
	pl: "język polski",
	pt: "Português",
	ro: "Română",
	ru: "Русский",
	sq: "Shqip",
	tr: "Türkçe",
	uk: "Українська",
	"pt-BR": "Portugues do Brasil",
	zh: "简体中文",
	"zh-TW": "繁體中文",
};

/**
 * @note There are hardcoded ids present in this data
 * If you are changing the below configs, make sure the ids of
 * two different objects are different.
 */
export const DEFAULT_SETTINGS: PluginDataJson = {
	version: "", // Keep this empty only. Change the version number in the runOnPluginUpdate function inside main.ts file whenever you will going to release a new version.
	data: {
		lang: "en",
		openOnStartup: false,
		scanFilters: {
			files: {
				polarity: 3,
				values: [],
			},
			folders: {
				polarity: 3,
				values: [],
			},
			frontmatter: {
				polarity: 3,
				values: [],
			},
			tags: {
				polarity: 3,
				values: [],
			},
		},
		firstDayOfWeek: "Mon",
		showTaskWithoutMetadata: true,
		ignoreFileNameDates: false,
		taskPropertyFormat: taskPropertyFormatOptions.tasksPlugin,
		dailyNotesPluginComp: false,
		dateFormat: DEFAULT_DATE_FORMAT,
		dateTimeFormat: DEFAULT_DATE_TIME_FORMAT,
		defaultStartTime: "",
		taskcompletedInLocalTime: true,
		taskcompletedShowUtcOffset: false,
		autoAddCompletedDate: false,
		autoAddCancelledDate: false,
		autoSkipMissedRecurringInstances: false,
		showModifiedFilesNotice: false,
		scanMode: scanModeOptions.AUTOMATIC,
		columnWidth: "300px",
		taskListPropertiesOnNewLine: true,
		taskCardStyle: taskCardStyleNames.EMOJI,
		showVerticalScroll: true,
		dragAutoScrollEdgePercent: 20,
		tagColors: [
			{
				name: "bug",
				color: "rgba(255, 0, 0, 0.55)",
				priority: 1,
			},
			{
				name: "important",
				color: "rgba(246, 255, 0, 0.53)",
				priority: 2,
			},
			{
				name: "wip",
				color: "rgba(0, 255, 0, 0.53)",
				priority: 3,
			},
			{
				name: "review",
				color: "rgba(0, 0, 255, 0.49)",
				priority: 4,
			},
		],
		editButtonAction: EditButtonMode.Modal,
		cardDoubleClickAction: EditButtonMode.None,
		universalDate: DEFAULT_TASK_CACHE_KEYS.DueDate,
		tagColorsType: TagColorType.TagText,
		customStatuses: DEFAULT_CUSTOM_STATUSES_PRESENTATION,
		customPriorities: DEFAULT_CUSTOM_PRIORITIES_PRESENTATION,
		compatiblePlugins: {
			dailyNotesPlugin: false,
			dayPlannerPlugin: false,
			tasksPlugin: false,
			reminderPlugin: false,
			quickAddPlugin: false,
		},
		taskNoteIdentifierTag: "taskNote",
		autoAddActivity: false,
		activityUsername: "",
		activityUserIcon: "user",
		activityUserColor: "#777777",
		preDefinedNote: "Meta/Task_Board/New_Tasks.md",
		archivedTasksFilePath: "",
		taskNoteDefaultLocation: "Meta/Task_Board/Task_Notes",
		archivedTBNotesFolderPath: "Meta/Task_Board/Archived_Task_Notes",
		quickAddPluginDefaultChoice: "",
		showFrontmatterTagsOnCards: false,
		tasksCacheFilePath: "",
		notificationService: NotificationService.None,
		reminderDelivery: true,
		showSystemNotification: false,
		keepSystemNotificationOnScreen: false,
		actions: [
			{
				enabled: true,
				trigger: "Complete",
				type: "move",
				targetColumn: "Completed",
			},
		],
		autoAddUniqueID: false,
		uniqueIdCounter: 0, // Counter to generate unique IDs for tasks. This will keep track of the last used ID. --- IGNORE ---
		experimentalFeatures: false,
		safeGuardFeature: true,
		lastViewHistory: {
			boardFilePath: FRESH_INSTALL_BOARD[3103563481].filePath,
			settingTab: 0,
		},
		boundTaskCompletionToChildTasks: false,
		mapView: {
			background: mapViewBackgrounVariantTypes.none,
			mapOrientation: mapViewNodeMapOrientation.horizontal,
			arrowDirection: mapViewArrowDirection.childToParent,
			animatedEdges: true,
			scrollAction: mapViewScrollAction.zoom,
			showMinimap: true,
			renderVisibleNodes: false,
			edgeType: mapViewEdgeType.bezier,
		},
		calendarView: {
			newTaskType: CalendarNewItem.AskEveryTime,
			calendarShowRecurringOccurrences: false,
			calendarShowCompletedTasks: true,
			calendarShowAllDayRow: true,
			calendarTimeDisplay: "assigned",
			autoConvertEventToNote: false,
			syncEventNoteContent: false,
			newNoteFolder: "Meta/Task_Board/Task_Notes/Google_Events",
		},
		taskBoardFilesRegistry: FRESH_INSTALL_BOARD,
		enableDragnDropTouch: false,
		filtersWarehouse: [],
		ribbonIconAction: RibbonIconActions.allBoardsMenu,
		taskProperties: DEFAULT_TASK_PROPERTIES_PRESENTATION,
		ganttStartProperty: DEFAULT_TASK_CACHE_KEYS.StartDate,
		ganttEndProperty: DEFAULT_TASK_CACHE_KEYS.EndDate,
		dateHumanReadable: false,
		scanForAllFormat: false,
		usePipeToSeparateProperties: false,
		taskEditorVisibleProperties: [
			DEFAULT_TASK_CACHE_KEYS.Status,
			DEFAULT_TASK_CACHE_KEYS.Priority,
			DEFAULT_TASK_CACHE_KEYS.Time,
			DEFAULT_TASK_CACHE_KEYS.Reminder,
			DEFAULT_TASK_CACHE_KEYS.StartDate,
			DEFAULT_TASK_CACHE_KEYS.ScheduledDate,
			DEFAULT_TASK_CACHE_KEYS.DueDate,
			DEFAULT_TASK_CACHE_KEYS.Recurrence,
			DEFAULT_TASK_CACHE_KEYS.Tags,
		],
		timeEstimateProperty: TimeEstimatePropertyTypes.StartAndEndTime,
		taskEditorDefaultTaskType: TaskTypes.InlineTask,
		pomodoroInitialDuration: 60,
		pomodoroAutoSelectNextTask: true,
		pomodoroAutoStopTaskOnDurationComplete: false,
		pomodoroAutoStopTaskOnEndTime: false,
		pomodoroAutoClearTaskOnStop: false,
		pomodoroNotifyOnTaskStart: false,
		pomodoroNotifyOnDurationComplete: false,
		pomodoroTimerStyle: "circle",
		pomodoroTaskVisibleProperties: ESSENTIAL_VISIBLE_TASK_PROPERTIES,
		pomodoroStoreNewEntryForPause: false,
		activePomodoroSessions: [],
	},
};

// -----------------------------------------
//        DEPRECATED
// -----------------------------------------

/**
 * Default task properties and their frontmatter key mapping.
 *
 * @deprecated - Do not use this, as the {@link FrontmatterFormattingInterface} has been deprecated.
 */
const DEFAULT_FRONTMATTER_FORMATTING: FrontmatterFormattingInterface[] = [
	{
		index: 0,
		property: taskItemKeyToNameMapping.id,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.id,
		taskItemKey: "id",
	},
	{
		index: 1,
		property: taskItemKeyToNameMapping.title,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.title,
		taskItemKey: "title",
	},
	{
		index: 2,
		property: taskItemKeyToNameMapping.status,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.status,
		taskItemKey: "status",
	},
	{
		index: 3,
		property: taskItemKeyToNameMapping.priority,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.priority,
		taskItemKey: "priority",
	},
	{
		index: 4,
		property: taskItemKeyToNameMapping.tags,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.tags,
		taskItemKey: "tags",
	},
	{
		index: 5,
		property: taskItemKeyToNameMapping.time,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.time,
		taskItemKey: "time",
	},
	{
		index: 6,
		property: taskItemKeyToNameMapping.reminder,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.reminder,
		taskItemKey: "reminder",
	},
	{
		index: 7,
		property: taskItemKeyToNameMapping.createdDate,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.createdDate,
		taskItemKey: "createdDate",
	},
	{
		index: 8,
		property: taskItemKeyToNameMapping.startDate,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.startDate,
		taskItemKey: "startDate",
	},
	{
		index: 9,
		property: taskItemKeyToNameMapping.scheduledDate,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.scheduledDate,
		taskItemKey: "scheduledDate",
	},
	{
		index: 10,
		property: taskItemKeyToNameMapping.dueDate,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.due,
		taskItemKey: "due",
	},
	{
		index: 11,
		property:
			taskItemKeyToNameMapping[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks],
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.blockedByTasks,
		taskItemKey: DEFAULT_TASK_CACHE_KEYS.BlockedByTasks,
	},
	{
		index: 12,
		property: taskItemKeyToNameMapping.cancelledDate,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.cancelledDate,
		taskItemKey: "cancelledDate",
	},
	{
		index: 13,
		property: taskItemKeyToNameMapping.completedDate,
		key: DEFAULT_TASK_NOTE_FRONTMATTER_KEYS.completedDate,
		taskItemKey: "completedDate",
	},
];

/**
 * Interface for storing the mapping of default supported task properties and their key.
 * The key will be used in the frontmatter for creating task-notes. And the index will
 * be used to keep a fixed order when a specific task properties are added to the task-
 * note.
 *
 * @deprecated - This complete setting has been deprecated in 2.0.0.
 * Use {@link SupportedPropertiesConfig} for the
 * {@link globalSettingsData.taskProperties}.
 */
export interface FrontmatterFormattingInterface {
	index: number;
	property: string;
	key: string;
	taskItemKey: string;
}

/**
 *
 * @param taskProperties
 * @returns
 *
 * @deprecated - This is no longer required as the FrontmatterFormattingInterface has been deprecated.
 */
export function getDefaultPropertyFrontmatterFormatting(
	taskProperties: SupportedPropertiesConfig[],
): FrontmatterFormattingInterface[] {
	return taskProperties
		.filter((property) => property.default)
		.map((property) => ({
			index: property.rank,
			property: property.name,
			key: property.id,
			taskItemKey: property.key,
		}));
}

export interface ActivePomodoroSession {
	taskId: string;
	filePath: string;
	sessionKey: string;
	allowPathFallback?: boolean;
	startedAt?: number;
}
