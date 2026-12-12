import { processTaskNoteFrontmatter } from "./TaskNoteActivityWrites.js";
import { GOOGLE_EVENT_NOTE_KEY, readEventNoteLink } from "../../services/google_calendar/GoogleEventNoteData.js";
import { canOverrideInstanceProperty, occurrenceDateFields, occurrenceOutcome, occurrenceOutcomeDates, occurrenceDay, occurrenceDateValue, readModifiedInstances, universalDateKey, writeModifiedInstances, type ModifiedInstance } from "../../core/managers/Recurrence/Instances.js";
import { readTimeEntries } from "../../core/managers/Pomodoro/TimeEntries.js";
// /src/utils/TaskNoteUtils.ts

import {
	applyOccurrenceAction,
	applyTaskNoteRecurrence,
	type OccurrenceAction,
	previousNoteStatus,
	readRecurrenceAnchor,
	writeRecurrenceAnchor,
} from "../../core/managers/Recurrence/TaskNoteRecurrence.js";
import { Notice, normalizePath } from "obsidian";
import TaskBoard from "../../../main.js";
import {
	PluginDataJson,
	CustomStatus,
	SupportedPropertiesConfig,
} from "../../interfaces/GlobalSettings.js";
import {
	coerceCustomTaskPropertyValue,
	customFrontmatterCache,
	taskItem,
	taskItemWithCustomProperties,
} from "../../interfaces/TaskItem.js";
import { bugReporterManagerInsatance } from "../../core/managers/BugReporter.js";
import {
	extractFrontmatterFromContent,
	getTaskPropertyMarkdownValue,
	updateFrontmatterProperties,
	createYamlFromObject,
	extractFrontmatterTags,
} from "./FrontmatterOperations.js";
import {
	DEFAULT_TASK_CACHE_KEYS,
	DEFAULT_TASK_CACHE_KEYS as Key,
	PropertyTypeConfig,
	statusTypeNames,
} from "../../interfaces/Enums.js";
import {
	getPriorityNumberUsingPriorityName,
	getPriorityNameUsingPriorityNumber,
	getStatusSymbolFromStatusName,
} from "../TaskItemUtils.js";

/**
 * Check if a note is a Task Note by looking for TASK_NOTE_IDENTIFIER_TAG tag in frontmatter
 * @param frontmatter - The frontmatter object from a file
 * @returns boolean - True if the note contains TASK_NOTE_IDENTIFIER_TAG tag
 */
export function isTaskNotePresentInFrontmatter(
	taskNoteIdentifierTag: string,
	frontmatter: Partial<customFrontmatterCache> | undefined,
	tagsPropertyKey: string = DEFAULT_TASK_CACHE_KEYS.Tags,
): boolean {
	const tagValue = frontmatter?.[tagsPropertyKey];
	if (!tagValue) {
		return false;
	}

	let tags: string[] = [];

	if (Array.isArray(tagValue)) {
		tags = tagValue.map((tag: unknown) => String(tag).trim());
	} else if (typeof tagValue === "string") {
		tags = tagValue.split(",").map((tag: string) => tag.trim());
	}

	// Check for TASK_NOTE_IDENTIFIER_TAG tag (with or without #)
	return isTaskNotePresentInTags(taskNoteIdentifierTag, tags);
}

/**
 * Check if a note is a Task Note by looking for #TASK_NOTE_IDENTIFIER_TAG tag in tags
 * @param tags - The tags array from a file
 * @returns boolean - True if the note contains #TASK_NOTE_IDENTIFIER_TAG tag
 */
export function isTaskNotePresentInTags(
	taskNoteIdentifierTag: string,
	tags: string[],
): boolean {
	return tags
		? tags.some((tag) =>
				tag.toLowerCase().includes(taskNoteIdentifierTag.toLowerCase()),
			)
		: false;
}

export function validateFrontmatterValue(
	frontmatter: Partial<customFrontmatterCache>,
	customKey: string,
	valueType: "string" | "number" | "array",
): string | number | string[] | undefined {
	const value = (frontmatter[customKey] as unknown) ?? "";

	if (value && typeof value === valueType) {
		return value as string | number | string[];
	}
	return undefined;
}

/**
 * Extract task note properties from frontmatter
 * @param frontmatter - The frontmatter object
 * @param filePath - The file path
 * @returns Partial taskItem with properties mapped from frontmatter
 */
export function extractTaskNoteProperties(
	frontmatter: Partial<customFrontmatterCache> | undefined,
	settings: PluginDataJson,
): Partial<taskItemWithCustomProperties> {
	if (!frontmatter) {
		return {};
	}

	const taskProperties = settings.data.taskProperties;
	let taskItemData: Partial<taskItemWithCustomProperties> = {};

	const taskPropertiesByKey = taskItemData as Record<string, unknown>;
	for (const property of taskProperties) {
		if (!property.id || !property.key || property.key === String(DEFAULT_TASK_CACHE_KEYS.TimeEntries)) continue;
		const rawValue = frontmatter[property.id];
		if (rawValue === undefined || rawValue === null) continue;

		switch (property.key) {
			case DEFAULT_TASK_CACHE_KEYS.Tags:
				taskPropertiesByKey[property.key] = extractFrontmatterTags(
					frontmatter,
					property.id,
				);
				break;
			case DEFAULT_TASK_CACHE_KEYS.Status:
				if (typeof rawValue === "string") {
					taskPropertiesByKey[property.key] =
						getStatusSymbolFromStatusName(rawValue, settings);
				}
				break;
			case DEFAULT_TASK_CACHE_KEYS.Priority:
				if (
					typeof rawValue === "string" ||
					typeof rawValue === "number"
				) {
					taskPropertiesByKey[property.key] =
						getPriorityNumberUsingPriorityName(
							String(rawValue),
							settings.data.customPriorities ?? [],
						);
				}
				break;
			case DEFAULT_TASK_CACHE_KEYS.Reminder:
				if (Array.isArray(rawValue)) taskPropertiesByKey[property.key] = rawValue;
				else {
					const value = coerceCustomTaskPropertyValue(rawValue, property.type, settings.data.dateTimeFormat, settings.data.dateFormat);
					if (value !== undefined) taskPropertiesByKey[property.key] = value;
				}
				break;
			case DEFAULT_TASK_CACHE_KEYS.Recurrence:
				if (typeof rawValue === "string" && rawValue.trim()) {
					taskItemData[DEFAULT_TASK_CACHE_KEYS.Recurrence] = rawValue.trim();
				}
				break;
			case DEFAULT_TASK_CACHE_KEYS.BlockedByTasks:
				taskPropertiesByKey[property.key] =
					coerceCustomTaskPropertyValue(
						rawValue,
						property.type,
						property.type === PropertyTypeConfig.date
							? settings.data.dateFormat
							: settings.data.dateTimeFormat,
						settings.data.dateFormat,
					) ??
					(typeof rawValue === "string" && rawValue.trim()
						? rawValue.split(",").map((item) => item.trim())
						: undefined);
				break;
			default: {
				const value = coerceCustomTaskPropertyValue(
					rawValue,
					property.type,
					property.type === PropertyTypeConfig.date
						? settings.data.dateFormat
						: settings.data.dateTimeFormat,
					settings.data.dateFormat,
				);
				if (value !== undefined)
					taskPropertiesByKey[property.key] = value;
			}
		}
	}

	const eventLink = readEventNoteLink(frontmatter[GOOGLE_EVENT_NOTE_KEY]);
	if (eventLink) taskItemData.googleCalendarEvent = JSON.stringify(eventLink);
	const timeEntries = readTimeEntries(frontmatter.timeEntries);
	if (timeEntries) taskItemData.timeEntries = timeEntries;
	if (taskItemData[DEFAULT_TASK_CACHE_KEYS.Recurrence]) {
		taskItemData.recurrenceAnchor = readRecurrenceAnchor(frontmatter) ?? "scheduled";
	}
	return taskItemData;
}

export function recurringNoteFrontmatter(plugin: TaskBoard, task: taskItem) {
	const file = plugin.app.vault.getFileByPath(task.filePath);
	return file ? plugin.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
}

export function projectTaskInstance(plugin: TaskBoard, base: taskItem, instance: string, row?: ModifiedInstance): taskItem {
	const settings = plugin.settings.data;
	const key = universalDateKey(settings);
	const projection = { ...base, [key]: occurrenceDateValue(settings, instance, base[key]), recurrenceInstance: instance };
	if (!row) return projection;
	const values = extractTaskNoteProperties(row as customFrontmatterCache, plugin.settings);
	for (const { key, id } of settings.taskProperties) {
		if (!canOverrideInstanceProperty(key) || !canOverrideInstanceProperty(id) || !Object.hasOwn(row, id)) continue;
		projection[key] = values[key];
	}
	if (!isTaskNotePresentInTags(settings.taskNoteIdentifierTag, projection.tags ?? [])) {
		projection.tags = [...(projection.tags ?? []), settings.taskNoteIdentifierTag];
	}
	const outcome = occurrenceOutcome(settings, row);
	if (outcome) {
		const value = occurrenceDateFields(settings, outcome).map(field => row[field]).find(date => date != null);
		const timestamp = value instanceof Date ? +value : typeof value === "string" ? Date.parse(value) : NaN;
		if (Number.isFinite(timestamp)) projection[occurrenceOutcomeDates[outcome]] = timestamp;
	}
	if (outcome === "completed") {
		projection.status = settings.customStatuses.find(status =>
			status.type === statusTypeNames.DONE && status.symbol === projection.status)?.symbol ??
			settings.customStatuses.find(status => status.type === statusTypeNames.DONE)?.symbol ?? "x";
	}
	return projection;
}

export function activeTaskInstance(plugin: TaskBoard, task: taskItem): taskItem {
	if (!task.recurrence || task.recurrenceInstance) return task;
	const instance = occurrenceDay(plugin.settings.data, task);
	if (!instance) return task;
	const row = readModifiedInstances(recurringNoteFrontmatter(plugin, task)).get(instance);
	return row ? projectTaskInstance(plugin, task, instance, row) : task;
}

export async function changeTaskInstanceOutcome(plugin: TaskBoard, task: taskItem, instance: string, action: OccurrenceAction, { advanceSeries = true } = {}) {
	const file = plugin.app.vault.getFileByPath(task.filePath);
	if (!file) throw new Error("The recurring task note could not be found.");
	const settings = plugin.settings.data;
	let instances = new Map<string, ModifiedInstance>();
	await processTaskNoteFrontmatter(plugin, file, (fm: customFrontmatterCache) => {
		const values = extractTaskNoteProperties(fm, plugin.settings);
		const key = universalDateKey(settings);
		const base: taskItem = { ...task, ...values, recurrence: values.recurrence, recurrenceInstance: undefined, [key]: values[key] };
		const update = applyOccurrenceAction(settings, fm, base, instance, action, advanceSeries);
		instances = readModifiedInstances(fm);
		if (update[key] !== base[key]) {
			const property = settings.taskProperties.find(field => field.key === key);
			if (property) fm[property.id] = getTaskPropertyMarkdownValue(plugin, property, update[key]);
			else fm[key] = occurrenceDay(settings, update);
		}
		if (update.recurrence !== base.recurrence) fm[getCustomFrontmatterKey(Key.Recurrence, settings.taskProperties)] = update.recurrence;
	});
	await plugin.vaultScanner.extractTasksFromFiles([file], false);
	return instances;
}

/** Persist only edited occurrence properties; never replace the note body or the series defaults. */
export async function saveTaskInstance(plugin: TaskBoard, original: taskItem, changes: Partial<taskItem>) {
	const instance = original.recurrenceInstance;
	const file = plugin.app.vault.getFileByPath(original.filePath);
	if (!file || !instance) throw new Error("The recurring task instance could not be found.");
	const settings = plugin.settings.data;
	await processTaskNoteFrontmatter(plugin, file, (fm: customFrontmatterCache) => {
		const properties = extractTaskNoteProperties(fm, plugin.settings);
		const base: taskItem = { ...original, ...properties, recurrenceInstance: undefined };
		for (const { key } of settings.taskProperties) if (!Object.hasOwn(properties, key)) base[key] = undefined;
		const universal = universalDateKey(settings);
		const universalField = getCustomFrontmatterKey(universal, settings.taskProperties);
		if (!Object.hasOwn(fm, universalField)) base[universal] = undefined;
		if (!properties.recurrence) throw new Error("This task no longer has a recurrence rule.");
		const instances = readModifiedInstances(fm);
		const previous = instances.get(instance);
		const row: ModifiedInstance = { ...previous, instance };
		const inherited = projectTaskInstance(plugin, base, instance);
		const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
		let changed = false;
		for (const property of settings.taskProperties) {
			const { key, id } = property;
			if (!id || !canOverrideInstanceProperty(key) || !canOverrideInstanceProperty(id) ||
				key === Key.CompletedDate || !Object.hasOwn(changes, key) || same(original[key], changes[key])) continue;
			changed = true;
			const value = changes[key];
			if (same(value, inherited[key])) delete row[id];
			else if (value === undefined || value === null || value === "") row[id] = null;
			else if (key === Key.Status) row[id] = settings.customStatuses.find(status => status.symbol === value)?.name ?? value;
			else if (key === Key.Priority) row[id] = getPriorityNameUsingPriorityNumber(Number(value), settings.customPriorities ?? []);
			else row[id] = getTaskPropertyMarkdownValue(plugin, property, value);
		}
		if (!changed) return;
		if (Object.keys(row).length > 1) instances.set(instance, row);
		else instances.delete(instance);

		const changedStatus = changes.status !== undefined && changes.status !== original.status;
		const completing = changedStatus && settings.customStatuses.some(status => status.symbol === changes.status && status.type === statusTypeNames.DONE);
		if (completing && !previous?.completedDate && instance === occurrenceDay(settings, base)) {
			writeModifiedInstances(fm, instances);
			const next = applyTaskNoteRecurrence(
				settings, fm, { ...base, status: changes.status ?? base.status },
				previousNoteStatus(settings, fm), base.recurrence, Number(base[universal]),
			);
			if (next && next[universal] !== base[universal]) {
				const property = settings.taskProperties.find(property => property.key === universal);
				if (property) fm[property.id] = getTaskPropertyMarkdownValue(plugin, property, next[universal]);
			}
			if (next && next.recurrence !== base.recurrence) fm[getCustomFrontmatterKey(Key.Recurrence, settings.taskProperties)] = next.recurrence;
			if (next?.status === changes.status) fm[getCustomFrontmatterKey(Key.Status, settings.taskProperties)] = row[getCustomFrontmatterKey(Key.Status, settings.taskProperties)];
			return;
		}
		if (completing && !previous?.completedDate) row.completedDate = new Date().toISOString();
		if (changedStatus && !completing) delete row.completedDate;
		if (Object.keys(row).length > 1) instances.set(instance, row);
		else instances.delete(instance);
		writeModifiedInstances(fm, instances);
	});
	await plugin.vaultScanner.extractTasksFromFiles([file], false);
}

function keepSeriesDates(plugin: TaskBoard, original: customFrontmatterCache, written: Partial<customFrontmatterCache>) {
	const universal = universalDateKey(plugin.settings.data);
	for (const { key, id, type } of plugin.settings.data.taskProperties) {
		if (key === universal || (type !== PropertyTypeConfig.date && type !== PropertyTypeConfig.dateTime)) continue;
		if (Object.hasOwn(original, id)) written[id] = original[id];
		else delete written[id];
	}
}

export function getCustomFrontmatterKey(
	taskItemKey: string,
	taskProperties: SupportedPropertiesConfig[],
): string {
	const property = taskProperties.find(
		(configuredProperty) => configuredProperty.key === taskItemKey,
	);
	return property?.id || taskItemKey;
}

/**
 * Format the entire task note content with updated frontmatter
 * @param plugin - TaskBoard plugin instance
 * @param updatedTask - Task item with updated properties
 * @param oldNoteContent - Existing content of the note
 * @returns string - New content of the note with updated frontmatter
 */
export function formatTaskNoteContent(
	plugin: TaskBoard,
	updatedTask: taskItem,
	oldNoteContent: string,
	save?: { previousTask?: taskItem; occurrenceHistory?: Map<string, ModifiedInstance> },
): {
	task: taskItem;
	newContent: string;
	newFrontmatter: string;
	contentWithoutFrontmatter: string;
} {
	try {
		const existingFrontmatter = extractFrontmatterFromContent(plugin, oldNoteContent) ?? {};
		if (save?.occurrenceHistory) writeModifiedInstances(existingFrontmatter, save.occurrenceHistory);
		const original = { ...existingFrontmatter };
		if (save) {
			const adjusted = applyTaskNoteRecurrence(
				plugin.settings.data,
				existingFrontmatter,
				updatedTask,
				save.previousTask?.[DEFAULT_TASK_CACHE_KEYS.Status],
				save.previousTask?.[DEFAULT_TASK_CACHE_KEYS.Recurrence],
				Number(extractTaskNoteProperties(existingFrontmatter, plugin.settings)[universalDateKey(plugin.settings.data)]) || undefined,
			);
			if (!adjusted) throw new Error("This occurrence has already been completed.");
			updatedTask = adjusted;
		}
		writeRecurrenceAnchor(existingFrontmatter, updatedTask);

		// Update frontmatter properties based on updatedTask
		const updatedFrontmatter = updateFrontmatterProperties(
			plugin,
			existingFrontmatter,
			updatedTask,
		);
		if (original.modifiedInstances !== existingFrontmatter.modifiedInstances) keepSeriesDates(plugin, original, updatedFrontmatter);
		const newFrontmatter = createYamlFromObject(updatedFrontmatter);

		const frontmatterMatch = oldNoteContent.match(/^---\n([\s\S]*?)\n---/);
		const contentWithoutFrontmatter = frontmatterMatch
			? oldNoteContent.replace(frontmatterMatch[0], "")
			: oldNoteContent;
		const newContent = `---\n${newFrontmatter}---${
			contentWithoutFrontmatter || ""
		}`; // I hope the content returned from the stringifyYaml API will always have a newline at the end.
		return { task: updatedTask, newContent, newFrontmatter, contentWithoutFrontmatter };
	} catch (error) {
		bugReporterManagerInsatance.addToLogs(
			157,
			String(error),
			"TaskNoteUtils.ts/formatTaskNoteContent",
		);
		if (save) throw error;
		return {
			task: updatedTask,
			newContent: "",
			newFrontmatter: "",
			contentWithoutFrontmatter: "",
		}; // Return empty content on error
	}
}

/**
 * Update frontmatter properties from task item
 * @param plugin - TaskBoard plugin instance
 * @param task - Task item with updated properties
 * @param forceId (Optional) - Whether to forcefully add ID property in frontmatter
 * @returns The saved task, including any recurrence changes.
 *
 * @error_code 158
 */
export async function updateFrontmatterInMarkdownFile(
	plugin: TaskBoard,
	task: taskItem,
	forceId?: boolean,
): Promise<taskItem | undefined> {
	try {
		if (task.recurrenceInstance) {
			const { Pending, Completed } = plugin.vaultScanner.tasksCache;
			const base = [...(Pending[task.filePath] ?? []), ...(Completed[task.filePath] ?? [])].find(item => item.recurrence);
			if (!base) throw new Error("The recurring task could not be found.");
			const row = readModifiedInstances(recurringNoteFrontmatter(plugin, base)).get(task.recurrenceInstance);
			await saveTaskInstance(plugin, projectTaskInstance(plugin, base, task.recurrenceInstance, row), task);
			return task;
		}
		let savedTask: taskItem | undefined;
		const file = plugin.app.vault.getFileByPath(
			task[DEFAULT_TASK_CACHE_KEYS.FilePath],
		);
		if (!file) {
			throw new Error(
				`File not found: ${task[DEFAULT_TASK_CACHE_KEYS.FilePath]}`,
			);
		}

		// Method 1 - Using Obsidian's filemanager API.
		await processTaskNoteFrontmatter(
			plugin,
			file,
			(existing: customFrontmatterCache) => {
				const settings = plugin.settings.data;
				const original = { ...existing };
				const previousTask = extractTaskNoteProperties(existing, plugin.settings);
				const adjustedTask = isTaskNotePresentInFrontmatter(
					settings.taskNoteIdentifierTag,
					existing,
					getCustomFrontmatterKey(DEFAULT_TASK_CACHE_KEYS.Tags, settings.taskProperties),
				) ? applyTaskNoteRecurrence(
					settings,
					existing,
					task,
					previousNoteStatus(settings, existing),
					previousTask[DEFAULT_TASK_CACHE_KEYS.Recurrence],
					Number(previousTask[universalDateKey(settings)]) || undefined,
				) : task;
				if (!adjustedTask) return;
				savedTask = adjustedTask;
				writeRecurrenceAnchor(existing, adjustedTask);
				const updated = updateFrontmatterProperties(plugin, existing, adjustedTask, forceId);
				if (original.modifiedInstances !== existing.modifiedInstances) {
					keepSeriesDates(plugin, original, updated);
					keepSeriesDates(plugin, original, existing);
				}
				for (const key of Object.keys(updated)) {
					existing[key] = updated[key] as unknown;
				}
			},
		);

		return savedTask;

		// METHOD 2 - Using custom logic

		// const fileContent = await readDataOfVaultFile(plugin, task.filePath);
		// const existingFrontmatter =
		// 	plugin.app.metadataCache.getFileCache(file)?.frontmatter;
		// // const frontmatterMatch = fileContent.match(/^---\n([\s\S]*?)\n---/);

		// if (!existingFrontmatter) {
		// 	// No frontmatter exists, create new one
		// 	const newFrontmatter = createFrontmatterFromTask(plugin, task);
		// 	const newContent = `---\n${newFrontmatter}\n---\n${fileContent}`;
		// 	await writeDataToVaultFile(plugin, task.filePath, newContent);
		// 	return;
		// }

		// // Parse existing frontmatter and update properties
		// const updatedFrontmatter = updateFrontmatterProperties(
		// 	plugin,
		// 	existingFrontmatter,
		// 	task
		// );

		// // Reconstruct the file content with updated frontmatter
		// const frontmatterYaml = createYamlFromObject(updatedFrontmatter);
		// const contentAfterFrontmatter = fileContent.replace(
		// 	/^---\n[\s\S]*?\n---\n/,
		// 	""
		// );
		// const newContent = `---\n${frontmatterYaml}\n---\n${contentAfterFrontmatter}`;

		// await writeDataToVaultFile(plugin, task.filePath, newContent);
	} catch (error) {
		bugReporterManagerInsatance.addToLogs(
			158,
			String(error),
			"TaskNoteUtils.ts/updateFrontmatterInMarkdownFile",
		);
		throw error;
	}
}

/**
 * Delete a task note file
 * @param plugin - TaskBoard plugin instance
 * @param filePath - Path to the file to delete
 */
export async function deleteTaskNote(
	plugin: TaskBoard,
	filePath: string,
): Promise<void> {
	try {
		const file = plugin.app.vault.getFileByPath(filePath);
		if (!file) {
			bugReporterManagerInsatance.showNotice(
				64,
				"There was an issue while deleting the task note.",
				`File not found at path: ${filePath}`,
				"deleteTaskNote",
			);
			return;
		}

		await plugin.app.fileManager.trashFile(file);
		new Notice(`Task note deleted: ${file.name}`);
	} catch (error) {
		bugReporterManagerInsatance.showNotice(
			65,
			"There was an issue while deleting the task note.",
			String(error),
			"deleteTaskNote",
		);
		throw error;
	}
}

/**
 * Archive a task-note by moving it to the archived folder
 * @param plugin - TaskBoard plugin instance
 * @param filePath - Path to the file to archive
 */
export async function archiveTaskNote(
	plugin: TaskBoard,
	filePath: string,
): Promise<void> {
	try {
		const file = plugin.app.vault.getFileByPath(filePath);
		if (!file) {
			bugReporterManagerInsatance.showNotice(
				66,
				"There was an issue while archiving the task note.",
				`File not found at path: ${filePath}`,
				"archiveTaskNote",
			);
			return;
		}

		// Get the archive folder path from settings
		const archiveFolderPath =
			plugin.settings.data.archivedTBNotesFolderPath;

		if (!archiveFolderPath || archiveFolderPath.trim() === "") {
			new Notice("Archive folder path is not configured in settings");
			return;
		}

		// Normalize the archive folder path
		const normalizedArchivePath = normalizePath(archiveFolderPath);

		// Ensure the archive folder exists
		if (!(await plugin.app.vault.adapter.exists(normalizedArchivePath))) {
			await plugin.app.vault.createFolder(normalizedArchivePath);
		}

		// Construct the new file path
		const newFilePath = normalizePath(
			`${normalizedArchivePath}/${file.name}`,
		);

		// Check if a file with the same name already exists in the archive folder
		if (await plugin.app.vault.adapter.exists(newFilePath)) {
			// Add timestamp to make filename unique
			const timestamp = new Date().getTime();
			const nameWithoutExt = file.basename;
			const ext = file.extension;
			const uniqueFilePath = normalizePath(
				`${normalizedArchivePath}/${nameWithoutExt}-${timestamp}.${ext}`,
			);
			await plugin.app.vault.rename(file, uniqueFilePath);
			new Notice(
				`Task note archived as: ${nameWithoutExt}-${timestamp}.${ext}`,
			);
		} else {
			await plugin.app.vault.rename(file, newFilePath);
			new Notice(`Task note archived: ${file.name}`);
		}

		if (plugin.vaultScanner.tasksCache.Pending[filePath])
			delete plugin.vaultScanner.tasksCache.Pending[filePath];

		if (plugin.vaultScanner.tasksCache.Completed[filePath])
			delete plugin.vaultScanner.tasksCache.Completed[filePath];
	} catch (error) {
		bugReporterManagerInsatance.showNotice(
			67,
			"There was an issue while archiving the task note.",
			String(error),
			"archiveTaskNote",
		);
		// throw error;
	}
}
