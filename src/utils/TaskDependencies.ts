import type TaskBoard from "../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../interfaces/Enums.js";
import type { taskItem } from "../interfaces/TaskItem.js";
import { eventEmitter } from "../services/EventEmitter.js";
import { sanitizeDependsOn } from "./task_line/TaskContentFormatter.js";
import { saveTaskInFile } from "./task_line/TaskLineUtils.js";
import { isTaskNotePresentInTags, updateFrontmatterInMarkdownFile } from "./task_note/TaskNoteUtils.js";

async function saveDependencies(plugin: TaskBoard, target: taskItem, ids: string[]) {
	const settings = plugin.settings.data;
	const updated = { ...target, [Key.BlockedByTasks]: ids };
	eventEmitter.emit("UPDATE_TASK", { taskID: target.id, state: true });
	try {
		if (isTaskNotePresentInTags(settings.taskNoteIdentifierTag, target.tags ?? [])) {
			if (!await updateFrontmatterInMarkdownFile(plugin, updated)) throw new Error("Could not save task note");
		} else {
			updated.title = sanitizeDependsOn(settings, target.title, ids);
			if (updated.title === target.title || !await saveTaskInFile(plugin, updated, target)) {
				throw new Error("Could not save task dependencies");
			}
		}
		await plugin.realTimeScanner.processAllUpdatedFiles(target.filePath);
	} finally {
		eventEmitter.emit("UPDATE_TASK", { taskID: target.id, state: false });
	}
}

export async function addTaskDependency(plugin: TaskBoard, source: taskItem, target: taskItem): Promise<void> {
	if (source === target || (source.id && source.id === target.id && source.filePath === target.filePath)) return;
	const existingId = source.legacyId?.trim();
	const id = existingId || await plugin.vaultScanner.applyIdToTaskItem({ ...source });
	if (!id) throw new Error("Could not assign an ID to the task");
	if (!existingId) await plugin.realTimeScanner.processAllUpdatedFiles(source.filePath);
	const currentIds = target[Key.BlockedByTasks] ?? [];
	if (!currentIds.includes(id)) await saveDependencies(plugin, target, [...currentIds, id]);
}

export async function removeTaskDependency(plugin: TaskBoard, sourceId: string, target: taskItem): Promise<boolean> {
	const currentIds = target[Key.BlockedByTasks] ?? [];
	if (!currentIds.includes(sourceId)) return false;
	await saveDependencies(plugin, target, currentIds.filter((id) => id !== sourceId));
	return true;
}
