// /src/utils/JsonFileOperations.ts

import { App } from "obsidian";
import TaskBoard from "../../main.js";
import {
	coerceCustomTaskPropertyValue,
	jsonCacheData,
	taskJsonMerged,
	taskItem,
	taskItemWithCustomProperties,
} from "../interfaces/TaskItem.js";
import { bugReporterManagerInsatance } from "../core/managers/BugReporter.js";
import { createFolderRecursively } from "../services/FileSystem.js";
import {
	DEFAULT_TASK_CACHE_KEYS,
	PropertyTypeConfig,
} from "../interfaces/Enums.js";

// --------------- Operations with data.json ---------------

// Load only the globalSettings part from the data.json
export const loadGlobalSettings = async (plugin: TaskBoard) => {
	try {
		await plugin.loadSettings();
		const globalSettings = plugin.settings.data || {};
		return globalSettings;
	} catch (error) {
		bugReporterManagerInsatance.showNotice(
			68,
			"Failed to load global settings from data.json",
			String(error),
			"JsonFileOperations.ts/loadGlobalSettings",
		);
		return {};
	}
};

/**
 * Loads all boards configurations from the data.json file.
 * @param plugin - Plugin instance.
 * @returns - Returns the board configurations.
 *
 * @deprecated v2.0.0 - The individual board data will stored in their respective files. All laoding and saving of board configurations will be handled by the TaskBOardFileManager.
 */
// export const loadBoardsData = async (plugin: TaskBoard): Promise<Board[]> => {
// 	try {
// 		// Fetch settings via Obsidian's loadData method
// 		await plugin.loadSettings();

// 		const boardConfigs = plugin.settings.data.boardConfigs || [];

// 		return boardConfigs;
// 	} catch (error) {
// 		bugReporterManagerInsatance.showNotice(
// 			69,
// 			"Failed to load board configurations from data.json",
// 			String(error),
// 			"JsonFileOperations.ts/loadBoardsData"
// 		);
// 		throw error;
// 	}
// };

/**
 * Saves the updated boards configurations from the data.json file.
 * @param plugin - Plugin instance.
 * @param updatedBoards - Updated boards configurations list.
 * @returns - Returns the board configurations.
 *
 * @deprecated v2.0.0 - The individual board data will stored in their respective files. All laoding and saving of board configurations will be handled by the TaskBOardFileManager.
 */
// export const saveBoardsData = async (
// 	plugin: TaskBoard,
// 	updatedBoards: Board[]
// ) => {
// 	try {
// 		// Fetch current settings
// 		await plugin.loadSettings();

// 		// Update the boardConfigs in settings
// 		plugin.settings.data.boardConfigs = updatedBoards;

// 		// Save updated settings
// 		await plugin.saveSettings();
// 	} catch (error) {
// 		bugReporterManagerInsatance.showNotice(
// 			70,
// 			"Failed to save board configurations to data.json",
// 			String(error),
// 			"JsonFileOperations.ts/saveBoardsData"
// 		);
// 		throw error;
// 	}
// };

// ------------  Operations with tasks.json ----------------

// load tasks from plugin.vaultScanner.tasksCache
export const loadJsonCacheData = async (
	plugin: TaskBoard,
): Promise<jsonCacheData> => {
	try {
		return plugin.vaultScanner.tasksCache;
	} catch (error) {
		bugReporterManagerInsatance.showNotice(
			71,
			"Failed to load tasks from tasks.json",
			String(error),
			"JsonFileOperations.ts/loadJsonCacheData",
		);
		return {
			VaultName: plugin.app.vault.getName(),
			Modified_at: "INVALID",
			Pending: {},
			Completed: {},
		};
	}
};

// load tasks from disk.
export const loadJsonCacheDataFromDisk = async (
	plugin: TaskBoard,
): Promise<jsonCacheData> => {
	try {
		let path = `${plugin.app.vault.configDir}/plugins/task-board/tasks.json`;
		if (plugin.settings.data.tasksCacheFilePath !== "") {
			path = plugin.settings.data.tasksCacheFilePath;
		}
		const data: string = await plugin.app.vault.adapter.read(path);
		// JSON.parse() is untyped by default, so we narrow it to `unknown`
		// before we cast to the known cache structure used by the plugin.
		const parsedData: unknown = JSON.parse(data);
		const cacheData = parsedData as jsonCacheData;
		const dateProperties = plugin.settings.data.taskProperties.filter(
			(property) =>
				property.type === PropertyTypeConfig.date ||
				property.type === PropertyTypeConfig.dateTime,
		);
		const normalizeCachedTasks = (
			section: Record<string, taskItemWithCustomProperties[]>,
		): Record<string, taskItemWithCustomProperties[]> =>
			Object.fromEntries(
				Object.entries(section ?? {}).map(([filePath, tasks]) => [
					filePath,
					tasks.map((task) => {
						// Keep blocker references from caches written with the temporary key.
						if (task[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks] == null && Array.isArray(task.blockedByTasks)) {
							task[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks] = task.blockedByTasks.filter((id): id is string => typeof id === "string");
						}
						delete task.blockedByTasks;
						for (const property of dateProperties) {
							if (!property.key || task[property.key] == null) {
								continue;
							}
							if (property.key === DEFAULT_TASK_CACHE_KEYS.Reminder && Array.isArray(task[property.key])) continue;
							const convertedValue =
								coerceCustomTaskPropertyValue(
									task[property.key],
									property.type,
									property.type === PropertyTypeConfig.date
										? plugin.settings.data.dateFormat
										: plugin.settings.data.dateTimeFormat,
									plugin.settings.data.dateFormat,
								);
							if (typeof convertedValue === "number") {
								task[property.key] = convertedValue;
							} else {
								delete task[property.key];
							}
						}
						return task;
					}),
				]),
			);
		cacheData.Pending = normalizeCachedTasks(cacheData.Pending);
		cacheData.Completed = normalizeCachedTasks(cacheData.Completed);
		// const allTasks = {
		// 	Pending: cacheData.Pending,
		// 	Completed: cacheData.Completed,
		// 	Notes: cacheData.Notes || [], // Ensure Notes is always an array
		// };
		return cacheData;
	} catch (error) {
		bugReporterManagerInsatance.addToLogs(
			159,
			`No need to worry if this is shown on a fresh install.\n${String(error)}`,
			"TaskNoteUtils.ts/updateFrontmatterInMarkdownFile",
		);
		throw error;
	}
};

// Helper function to clean up the empty entries in tasks.json
// export const dataCleanup = async (
// 	oldTaskData: jsonCacheData
// ): Promise<jsonCacheData> => {
// 	// Function to remove keys with empty arrays from a specified section
// 	const removeEmptyKeys = (section: any) => {
// 		Object.keys(section).forEach((key) => {
// 			console.log(
// 				"Checking key:",
// 				key,
// 				"in section:",
// 				section,
// 				"\nSection[key]:",
// 				section[key]
// 			);
// 			if (Array.isArray(section[key]) && section[key].length === 0) {
// 				delete section[key];
// 			}
// 		});
// 	};

// 	// Remove empty arrays from "Pending" and "Completed" sections
// 	removeEmptyKeys(oldTaskData.Pending);
// 	removeEmptyKeys(oldTaskData.Completed);

// 	return oldTaskData;
// };

// Helper function to write file with retry logic for timeout scenarios
const writeFileWithRetry = async (
	plugin: TaskBoard,
	path: string,
	content: string,
	maxRetries: number = 3,
	baseDelay: number = 1000,
): Promise<void> => {
	for (let attempt = 1; attempt <= maxRetries; attempt++) {
		try {
			await plugin.app.vault.adapter.write(path, content);
			// Log successful recovery if it was a retry
			// if (attempt > 1) {
			// 	console.log(
			// 		`Task Board: File write succeeded on attempt ${attempt}`
			// 	);
			// }
			return; // Success, exit the function
		} catch (error) {
			const errorMessage = String(error);
			const isTimeoutError =
				errorMessage.toLowerCase().includes("timeout") ||
				errorMessage.toLowerCase().includes("timed out");

			// If this is the last attempt or not a timeout error, throw the error
			if (attempt === maxRetries || !isTimeoutError) {
				throw error;
			}

			// Wait with exponential backoff before retry
			const delay = baseDelay * Math.pow(2, attempt - 1);
			bugReporterManagerInsatance.addToLogs(
				177,
				`File write timeout due to following error: ${String(error)}....retrying again...`,
				"TaskItemEventHandlers.ts/writeFileWithRetry",
			);
			await new Promise((resolve) => window.setTimeout(resolve, delay));
		}
	}
};

// Function to write tasks data to disk
export const writeJsonCacheDataToDisk = async (
	plugin: TaskBoard,
	tasksData: jsonCacheData,
): Promise<boolean> => {
	try {
		let path = `${plugin.app.vault.configDir}/plugins/task-board/tasks.json`;
		if (plugin.settings.data.tasksCacheFilePath !== "") {
			path = plugin.settings.data.tasksCacheFilePath;
		}

		// const cleanedTasksData = tasksData; //await dataCleanup(tasksData);

		const optionalTaskKeys = new Set<string>([
			DEFAULT_TASK_CACHE_KEYS.Body,
			DEFAULT_TASK_CACHE_KEYS.Priority,
			DEFAULT_TASK_CACHE_KEYS.Tags,
			DEFAULT_TASK_CACHE_KEYS.FrontMatterTags,
			DEFAULT_TASK_CACHE_KEYS.Time,
			DEFAULT_TASK_CACHE_KEYS.CreatedDate,
			DEFAULT_TASK_CACHE_KEYS.StartDate,
			DEFAULT_TASK_CACHE_KEYS.ScheduledDate,
			DEFAULT_TASK_CACHE_KEYS.DueDate,
			DEFAULT_TASK_CACHE_KEYS.BlockedByTasks,
			DEFAULT_TASK_CACHE_KEYS.Reminder,
			DEFAULT_TASK_CACHE_KEYS.CompletedDate,
			DEFAULT_TASK_CACHE_KEYS.CancelledDate,
			...plugin.settings.data.taskProperties
				.filter((property) => !property.default)
				.map((property) => property.id),
		]);
		const stripEmptyProperties = (
			task: taskItemWithCustomProperties,
		): taskItemWithCustomProperties => {
			const compactTask = { ...task };
			for (const [key, value] of Object.entries(compactTask)) {
				const isEmpty =
					value === undefined ||
					value === null ||
					(typeof value === "string" && value.trim() === "") ||
					(key === DEFAULT_TASK_CACHE_KEYS.Priority && value === 0) ||
					(Array.isArray(value) && value.length === 0);
				if (optionalTaskKeys.has(key) && isEmpty) {
					delete compactTask[key];
				}
			}
			return compactTask;
		};
		const compactTasksData: jsonCacheData = {
			...tasksData,
			Pending: Object.fromEntries(
				Object.entries(tasksData.Pending).map(([filePath, tasks]) => [
					filePath,
					tasks.map(stripEmptyProperties),
				]),
			),
			Completed: Object.fromEntries(
				Object.entries(tasksData.Completed).map(([filePath, tasks]) => [
					filePath,
					tasks.map(stripEmptyProperties),
				]),
			),
		};

		await writeFileWithRetry(
			plugin,
			path,
			JSON.stringify(compactTasksData, null, 4),
		);

		return true;
	} catch (error) {
		const errorMessage = String(error);
		const isTimeoutError =
			errorMessage.toLowerCase().includes("timeout") ||
			errorMessage.toLowerCase().includes("timed out");

		// Provide more specific error message for timeout scenarios
		const userMessage = isTimeoutError
			? "Failed to write tasks to tasks.json file due to file system timeout. This may occur when using external drives that go idle. The operation was retried but still failed."
			: "Failed to write tasks to tasks.json file. Or failed to create the a new file. Maybe write permission is not granted.";

		if (!isTimeoutError) {
			bugReporterManagerInsatance.showNotice(
				72,
				userMessage,
				errorMessage,
				"JsonFileOperations.ts/writeJsonCacheDataFromDisk",
			);
		} else {
			bugReporterManagerInsatance.addToLogs(
				72,
				errorMessage,
				"JsonFileOperations.ts/writeJsonCacheDataFromDisk",
			);
		}

		return false;
	}
};

// Function to move the file from old path to new path
export const moveTasksCacheFileToNewPath = async (
	app: App,
	oldPath: string,
	newPath: string,
): Promise<boolean> => {
	if (
		oldPath === newPath ||
		(newPath !== "" && newPath.endsWith(".json") === false) ||
		(oldPath !== "" && oldPath.endsWith(".json") === false)
	) {
		return true;
	}

	// Check if the directory exists, create if not
	const parts = newPath.split("/");
	if (parts.length > 1) {
		const dirPath = parts.slice(0, -1).join("/").trim();
		if (!(await app.vault.adapter.exists(dirPath))) {
			await createFolderRecursively(app, dirPath);
		}
	}

	if (newPath === "")
		newPath = `${app.vault.configDir}/plugins/task-board/tasks.json`;
	if (oldPath === "")
		oldPath = `${app.vault.configDir}/plugins/task-board/tasks.json`;
	await app.vault.adapter.rename(oldPath, newPath).catch((error) => {
		bugReporterManagerInsatance.showNotice(
			73,
			"Failed to move tasks.json file to new path",
			String(error),
			"JsonFileOperations.ts/moveTasksCacheFileToNewPath",
		);
		return false;
	});

	return true;
};

// Helper function to load tasks from tasks.json and merge them
export const loadTasksAndMerge = async (
	plugin: TaskBoard,
	hardRefresh: boolean,
): Promise<taskJsonMerged> => {
	try {
		let allTasks: jsonCacheData;
		if (hardRefresh) {
			allTasks = await loadJsonCacheDataFromDisk(plugin);
		} else {
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			allTasks = await loadJsonCacheData(plugin);
		}
		// const pendingTasks: taskItem[] = [];
		// const completedTasks: taskItem[] = [];

		// // Separate pending tasks
		// for (const [filePath, tasks] of Object.entries(
		// 	allTasks.Pending || {}
		// )) {
		// 	tasks.forEach((task: any) =>
		// 		pendingTasks.push({ ...task, filePath })
		// 	);
		// }

		// // Separate completed tasks
		// for (const [filePath, tasks] of Object.entries(
		// 	allTasks.Completed || {}
		// )) {
		// 	tasks.forEach((task: any) =>
		// 		completedTasks.push({ ...task, filePath })
		// 	);
		// }

		// const allTasksMerged: taskJsonMerged = {
		// 	Pending: pendingTasks,
		// 	Completed: completedTasks,
		// };

		const mergeTasks = (tasks: typeof allTasks.Pending) =>
			Object.entries(tasks || {}).flatMap(([filePath, tasks]) =>
				tasks.map((task: taskItem) => ({ ...task, filePath })),
			);

		const allTasksMerged: taskJsonMerged = {
			Pending: mergeTasks(allTasks.Pending),
			Completed: mergeTasks(allTasks.Completed),
		};

		return allTasksMerged;
	} catch (error) {
		bugReporterManagerInsatance.addToLogs(
			74,
			String(error),
			"JsonFileOperations.ts/loadTasksAndMerge",
		);
		throw error;
	}
};

// export async function loadTasksProcessed(plugin: TaskBoard) {
// 	return loadTasksAndMerge(plugin)
// 		.then(({ allTasksMerged }) => {
// 			return allTasksMerged; // Ensure it returns the merged tasks
// 		})
// 		.catch((error) => {
// 			// Return an empty taskJsonMerged object to avoid 'undefined'
// 			return { Pending: [], Completed: [] };
// 		});
// }
