import { normalizePath, TFile } from "obsidian";
import type TaskBoard from "../../main.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../interfaces/Enums.js";
import type { taskItem, taskItemWithCustomProperties } from "../interfaces/TaskItem.js";
import { createFolderRecursively } from "./FileSystem.js";
import { getCurrentLocalDateTimeString } from "../utils/DateTimeCalculations.js";
import {
	cleanTaskTitleLegacy,
	dedentTaskBodyLines,
} from "../utils/task_line/TaskContentFormatter.js";
import { createYamlFromObject } from "../utils/task_note/FrontmatterOperations.js";
import { formatTaskNoteContent } from "../utils/task_note/TaskNoteUtils.js";
import { bugReporterManagerInsatance } from "../core/managers/BugReporter.js";

export interface CreatedInlineTaskNote {
	file: TFile;
	task: taskItemWithCustomProperties;
}

export async function createTaskNoteFromInlineTask(
	plugin: TaskBoard,
	task: taskItem,
): Promise<CreatedInlineTaskNote> {
	const noteName = getCurrentLocalDateTimeString().replace(
		/[\\/:*?"<>|]/g,
		"_",
	);
	const folder = plugin.settings.data.taskNoteDefaultLocation.trim();
	const folderPath = folder ? normalizePath(folder) : "";
	const basePath = folderPath ? `${folderPath}/${noteName}` : noteName;
	let notePath = normalizePath(`${basePath}.md`);
	let suffix = 1;
	while (plugin.app.vault.getAbstractFileByPath(notePath)) {
		notePath = normalizePath(`${basePath}_${suffix++}.md`);
	}

	if (
		folderPath &&
		!(await createFolderRecursively(plugin.app, folderPath))
	) {
		throw new Error(`Unable to create task note folder: ${folderPath}`);
	}

	const identifierTag = plugin.settings.data.taskNoteIdentifierTag;
	const tags = [...(task.tags ?? [])];
	if (
		identifierTag &&
		!tags.some((tag) => tag.toLowerCase() === identifierTag.toLowerCase())
	) {
		tags.push(identifierTag);
	}
	const noteTask: taskItemWithCustomProperties = {
		...task,
		title: cleanTaskTitleLegacy(
			task,
			plugin.settings.data.usePipeToSeparateProperties,
			plugin.settings.data,
		),
		tags,
		filePath: notePath,
	};
	const idProperty = plugin.settings.data.taskProperties.find(
		(property) =>
			property.key === String(DEFAULT_TASK_CACHE_KEYS.ID),
	);
	const existingIdFrontmatter =
		task.legacyId && idProperty?.id
			? `---\n${createYamlFromObject({ [idProperty.id]: task.legacyId })}---\n`
			: "";
	const formatted = formatTaskNoteContent(
		plugin,
		noteTask,
		existingIdFrontmatter,
	);
	if (!formatted.newContent) {
		throw new Error("Unable to generate task note frontmatter.");
	}

	const body = dedentTaskBodyLines(task.body ?? [])
		.join("\n")
		.trimEnd();
	const noteContent = body
		? `${formatted.newContent.trimEnd()}\n\n${body}\n`
		: `${formatted.newContent.trimEnd()}\n`;
	const file = await plugin.app.vault.create(notePath, noteContent);
	noteTask.body = body ? body.split("\n") : [];
	noteTask.taskLocation.endLine = noteTask.body.length + 1;

	return { file, task: noteTask };
}

export async function replaceInlineTaskWithTaskNoteLink(
	plugin: TaskBoard,
	sourceTask: taskItem,
	taskNotePath: string,
): Promise<void> {
	const sourceFile = plugin.app.vault.getAbstractFileByPath(
		sourceTask.filePath,
	);
	if (!(sourceFile instanceof TFile)) {
		throw new Error(`Source note not found: ${sourceTask.filePath}`);
	}

	const location = sourceTask.taskLocation;
	const startIndex = location.startLine - 1;
	const endIndex = location.endLine - 1;
	if (
		startIndex < 0 ||
		endIndex < startIndex ||
		endIndex - startIndex !== (sourceTask.body?.length ?? 0)
	) {
		throw new Error("The inline task location is no longer valid.");
	}

	const linkPath = taskNotePath.replace(/\.md$/i, "");
	let replaced = false;
	await plugin.app.vault.process(sourceFile, (content) => {
		const lines = content.split("\n");
		const currentTask = plugin.vaultScanner
			.extractInlineTasksFromContent(content, sourceFile.path)
			.find(
				(candidate) =>
					candidate.taskLocation.startLine ===
					location.startLine,
			);
		if (
			!currentTask ||
			currentTask.title.trimEnd() !== sourceTask.title.trimEnd() ||
			JSON.stringify(currentTask.body ?? []) !==
				JSON.stringify(sourceTask.body ?? [])
		) {
			throw new Error("The inline task changed before conversion.");
		}

		const currentStartIndex = currentTask.taskLocation.startLine - 1;
		const currentEndIndex = currentTask.taskLocation.endLine - 1;
		const currentTaskLine = lines[currentStartIndex];
		if (
			currentStartIndex < 0 ||
			currentEndIndex < currentStartIndex ||
			currentEndIndex - currentStartIndex !==
				(currentTask.body?.length ?? 0) ||
			currentTaskLine?.trimEnd() !== currentTask.title.trimEnd()
		) {
			throw new Error("The inline task location is no longer valid.");
		}
		for (let index = 0; index < (currentTask.body?.length ?? 0); index++) {
			if (lines[currentStartIndex + index + 1] !== currentTask.body?.[index]) {
				throw new Error("The inline task body changed before conversion.");
			}
		}

		const indentation = currentTaskLine.match(/^\s*/)?.[0] ?? "";
		lines.splice(
			currentStartIndex,
			currentEndIndex - currentStartIndex + 1,
			`${indentation}- [[${linkPath}]]`,
		);
		replaced = true;
		return lines.join("\n");
	});

	if (!replaced) {
		throw new Error("The inline task could not be replaced.");
	}
	plugin.realTimeScanner.onFileModified(sourceFile);
}

export async function convertInlineTaskToTaskNote(
	plugin: TaskBoard,
	sourceTask: taskItem,
	taskToConvert: taskItem,
): Promise<CreatedInlineTaskNote> {
	const created = await createTaskNoteFromInlineTask(
		plugin,
		taskToConvert,
	);
	try {
		await replaceInlineTaskWithTaskNoteLink(
			plugin,
			sourceTask,
			created.file.path,
		);
	} catch (error) {
		try {
			await plugin.app.vault.delete(created.file);
		} catch (cleanupError) {
			bugReporterManagerInsatance.addToLogs(
				149,
				`Conversion failed: ${String(error)}. Failed to remove the new task note: ${String(cleanupError)}`,
				"InlineTaskNoteConversion/convertInlineTaskToTaskNote",
			);
		}
		throw error;
	}

	return created;
}
