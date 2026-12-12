import { processTaskNoteFrontmatter } from "../../utils/task_note/TaskNoteActivityWrites.js";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { customFrontmatterCache, taskItem } from "../../interfaces/TaskItem.js";
import { addIdToTaskContent, cleanTaskTitleLegacy, sanitizeTaskProperty, sanitizeTime } from "../../utils/task_line/TaskContentFormatter.js";
import { getTaskPropertyMarkdownValue } from "../../utils/task_note/FrontmatterOperations.js";
import { extractTaskNoteProperties, isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import { GoogleCalendarError } from "./GoogleOAuth.js";
import { getTaskSchedule, scheduleKey, type TaskSchedule } from "./TaskSchedule.js";

function isNote(plugin: TaskBoard, task: taskItem) {
	return isTaskNotePresentInTags(plugin.settings.data.taskNoteIdentifierTag, task.tags ?? []);
}

export function taskEventTitle(plugin: TaskBoard, task: taskItem) {
	return (isNote(plugin, task) ? task.title.trim() : cleanTaskTitleLegacy(task, plugin.settings.data.usePipeToSeparateProperties, plugin.settings.data))
		|| "Untitled task";
}

function stale(): never {
	throw new GoogleCalendarError("A task changed before it could be synced. Rescan its file and try again.", 409);
}

async function changeLine(plugin: TaskBoard, task: taskItem, next: string, assertCurrent: () => void) {
	const file = plugin.app.vault.getFileByPath(task.filePath);
	if (!file) return stale();
	await plugin.app.vault.process(file, content => {
		assertCurrent();
		const lines = content.split("\n");
		const index = task.taskLocation.startLine - 1;
		const old = lines[index];
		if (old?.trimEnd() !== task.title) return stale();
		lines[index] = next.trimEnd() + old.slice(old.trimEnd().length);
		return lines.join("\n");
	});
}

export async function ensureTaskId(plugin: TaskBoard, task: taskItem, assertCurrent: () => void): Promise<string> {
	if (task.legacyId) return String(task.legacyId);
	const settings = plugin.settings.data;
	if (!settings.taskProperties.some(property => property.key === Key.ID && property.id))
		throw new GoogleCalendarError("Task sync needs the Task Board ID property.", 409);
	let id: string;
	if (isNote(plugin, task)) {
		const file = plugin.app.vault.getFileByPath(task.filePath);
		const property = settings.taskProperties.find(p => p.key === Key.ID);
		if (!file || !property?.id) return stale();
		id = plugin.vaultScanner.generateTaskId();
		await processTaskNoteFrontmatter(plugin, file, (frontmatter: customFrontmatterCache) => {
			assertCurrent();
			const current = extractTaskNoteProperties(frontmatter, plugin.settings);
			if (current[Key.ID] || !isNote(plugin, { ...task, tags: current.tags }) ||
				(current.title || file.basename) !== task.title ||
				scheduleKey(getTaskSchedule(settings, { ...task, ...current, [settings.universalDate]: current[settings.universalDate], time: current.time, duration: current.duration }, false) ?? {}) !==
					scheduleKey(getTaskSchedule(settings, task, false) ?? {})) return stale();
			frontmatter[property.id] = id;
		});
	} else {
		const suffix = await addIdToTaskContent(plugin, task.title, true);
		if (!suffix.newId) return stale();
		id = suffix.newId;
		await changeLine(plugin, task, suffix.formattedTaskContent, assertCurrent);
	}
	const file = plugin.app.vault.getFileByPath(task.filePath);
	if (!file || !await plugin.vaultScanner.extractTasksFromFiles([file], false, true)) return stale();
	return id;
}

/** Update only the linked schedule fields; compare the file contents inside its write transaction. */
export async function applyGoogleSchedule(
	plugin: TaskBoard, task: taskItem, old: TaskSchedule, changes: Partial<taskItem>, expected: string, assertCurrent: () => void,
) {
	const settings = plugin.settings.data;
	if (isNote(plugin, task)) {
		const file = plugin.app.vault.getFileByPath(task.filePath);
		if (!file) return stale();
		await processTaskNoteFrontmatter(plugin, file, (frontmatter: customFrontmatterCache) => {
			assertCurrent();
			const current = extractTaskNoteProperties(frontmatter, plugin.settings);
			const currentSchedule = getTaskSchedule(settings, {
				...task, ...current, [settings.universalDate]: current[settings.universalDate],
				time: current.time, duration: current.duration,
			}, false);
			if (String(current[Key.ID] ?? "") !== String(task.legacyId) || !currentSchedule || scheduleKey(currentSchedule) !== scheduleKey(old)) return stale();
			const next = { ...frontmatter };
			for (const [key, value] of Object.entries(changes)) {
				const property = settings.taskProperties.find(p => p.key === key);
				const stored = property && getTaskPropertyMarkdownValue(plugin, property, value);
				if (!property?.id || stored === undefined) return stale();
				next[property.id] = stored;
			}
			if (scheduleKey(getTaskSchedule(settings, { ...task, ...extractTaskNoteProperties(next, plugin.settings) }, false) ?? {}) !== expected)
				throw new GoogleCalendarError("The task's date and time format cannot represent the Google event schedule.", 409);
			Object.assign(frontmatter, next);
		});
	} else {
		let title = task.title;
		for (const [key, value] of Object.entries(changes)) {
			title = key === Key.Time
				? sanitizeTime(settings, title, String(value))
				: sanitizeTaskProperty(settings, title, key, value);
		}
		if (title === task.title) return stale();
		await changeLine(plugin, task, title, assertCurrent);
	}
	const file = plugin.app.vault.getFileByPath(task.filePath);
	if (!file || !await plugin.vaultScanner.extractTasksFromFiles([file], false, true)) return stale();
}
