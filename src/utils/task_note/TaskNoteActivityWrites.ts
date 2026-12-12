import { parseYaml, stringifyYaml, type TFile } from "obsidian";
import type TaskBoard from "../../../main.js";
import {
	activityChanges, activityMetadata, appendActivityActions, attachActivity,
	noteParts, splitTaskNoteActivity,
} from "./TaskNoteActivity.js";

function properties(yaml: string | undefined): Record<string, unknown> {
	if (!yaml?.trim()) return {};
	const value: unknown = parseYaml(yaml);
	if (value == null) return {};
	if (typeof value !== "object" || Array.isArray(value)) throw new Error("Task note properties must be a YAML mapping.");
	return value as Record<string, unknown>;
}

/** Compare persisted properties and description, and keep the latest saved Activity. */
export function auditTaskNoteWrite(plugin: TaskBoard, current: string, draft: string) {
	const { editable, activity } = splitTaskNoteActivity(current);
	if (!activity) return draft;
	const before = noteParts(editable);
	const next = splitTaskNoteActivity(draft).editable;
	const after = noteParts(next);
	const actions = activityChanges(properties(before.yaml), properties(after.yaml), before.body, after.body, activityMetadata(plugin.settings.data));
	return attachActivity(next, appendActivityActions(activity, actions));
}

export async function writeTaskNoteContent(plugin: TaskBoard, path: string, draft: string, expectedEditable?: string) {
	const file = plugin.app.vault.getFileByPath(path);
	if (!file) throw new Error(`Task note not found: ${path}`);
	await plugin.app.vault.process(file, current => {
		const { editable, activity } = splitTaskNoteActivity(current);
		if (activity && expectedEditable !== undefined && editable.trimEnd() !== expectedEditable.trimEnd()) {
			throw new Error("The task note changed while this editor was open. Reload it before saving.");
		}
		if (!activity && expectedEditable !== undefined) {
			throw new Error("Activity was removed while this editor was open. Reload the task note before saving.");
		}
		return auditTaskNoteWrite(plugin, current, draft);
	});
}

/** Preserve Obsidian's usual frontmatter API for notes without activity. */
export async function processTaskNoteFrontmatter<T extends object>(plugin: TaskBoard, file: TFile, update: (frontmatter: T) => void) {
	const current = await plugin.app.vault.read(file);
	if (!splitTaskNoteActivity(current).activity) {
		await plugin.app.fileManager.processFrontMatter(file, update);
		return;
	}
	await plugin.app.vault.process(file, content => {
		const { editable } = splitTaskNoteActivity(content);
		const { yaml, body } = noteParts(editable);
		const data = properties(yaml);
		update(data as T);
		const serialized = stringifyYaml(data);
		return auditTaskNoteWrite(plugin, content, `---\n${serialized.trimEnd()}\n---\n${body}`);
	});
}

export async function updateTaskNoteActivity(plugin: TaskBoard, path: string, update: (activity: string, content: string) => string) {
	const file = plugin.app.vault.getFileByPath(path);
	if (!file) throw new Error(`Task note not found: ${path}`);
	let result = "";
	await plugin.app.vault.process(file, content => {
		const { editable, activity } = splitTaskNoteActivity(content);
		const updated = update(activity, content);
		if (activity) {
			result = updated;
			return updated === activity ? content : attachActivity(editable, updated);
		}
		result = splitTaskNoteActivity(updated).activity;
		return updated;
	});
	return result;
}
