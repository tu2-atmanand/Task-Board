// /src/utils/TaskEditorCacheUtils.ts

import { DEFAULT_TASK_CACHE_KEYS } from "../interfaces/Enums.js";
import type { jsonCacheData, taskItem } from "../interfaces/TaskItem.js";

/**
 * Returns every task currently held in the plugin cache.
 */
export const getAllTasksFromCache = (cache?: jsonCacheData): taskItem[] => [
	...Object.values(cache?.Pending ?? {}),
	...Object.values(cache?.Completed ?? {}),
].flat();

/**
 * Finds the current editor task inside the updated cache.
 *
 * The legacy ID is preferred because it remains stable across title edits.
 * When the task has no legacy ID, the title is used as the fallback lookup.
 * Returning undefined means the task could not be found in the new cache.
 */
export const findTaskInUpdatedCache = (
	cache: jsonCacheData | undefined,
	currentTask: taskItem,
): taskItem | undefined => {
	const allTasks = getAllTasksFromCache(cache);
	const legacyId = currentTask[DEFAULT_TASK_CACHE_KEYS.LegacyID];

	if (legacyId !== undefined && String(legacyId).trim() !== "") {
		return allTasks.find((candidate) => {
			const candidateLegacyId = candidate[DEFAULT_TASK_CACHE_KEYS.LegacyID];
			return candidateLegacyId !== undefined &&
				String(candidateLegacyId) === String(legacyId);
		});
	}

	const title = currentTask[DEFAULT_TASK_CACHE_KEYS.Title];
	if (!title) return undefined;

	return allTasks.find((candidate) =>
		candidate[DEFAULT_TASK_CACHE_KEYS.Title] === title,
	);
};

/**
 * Compares the editor's task data with the cached copy.
 * `TaskLocation` is ignored because a line shift alone does not make the
 * editor content stale.
 */
export const hasTaskCacheChanged = (
	currentTask: taskItem,
	updatedTask: taskItem | undefined,
): boolean => {
	if (!updatedTask) return true;

	const normalize = (task: taskItem): string => {
		const comparableEntries = Object.entries(task)
			.filter(([key]) => key !== String(DEFAULT_TASK_CACHE_KEYS.TaskLocation))
			.sort(([left], [right]) => left.localeCompare(right));
		return JSON.stringify(comparableEntries);
	};

	return normalize(currentTask) !== normalize(updatedTask);
};
