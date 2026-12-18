import { parseYaml, stringifyYaml, type TFile } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import { isTaskNotePresentInFrontmatter } from "./TaskNoteDetection.js";
import {
	activityChanges, activityMetadata, appendActivityActions, attachActivity, emptyActivity,
	noteParts, splitTaskNoteActivity,
} from "./TaskNoteActivity.js";

function properties(yaml: string | undefined): Record<string, unknown> {
	if (!yaml?.trim()) return {};
	const value: unknown = parseYaml(yaml);
	if (value == null) return {};
	if (typeof value !== "object" || Array.isArray(value)) throw new Error("Task note properties must be a YAML mapping.");
	return value as Record<string, unknown>;
}

export function recordDraftChanges(plugin: TaskBoard, activity: string, before: string, after: string) {
	if (!activity || before === after) return activity;
	const from = noteParts(before);
	const to = noteParts(after);
	return appendActivityActions(activity, activityChanges(
		properties(from.yaml), properties(to.yaml), from.body, to.body, activityMetadata(plugin.settings.data),
	));
}

function isTaskNote(plugin: TaskBoard, content: string) {
	const settings = plugin.settings.data;
	const field = settings.taskProperties.find(property => property.key === Key.Tags)?.id;
	return !!settings.taskNoteIdentifierTag &&
		isTaskNotePresentInFrontmatter(settings.taskNoteIdentifierTag, properties(noteParts(content).yaml), field);
}

/** Audit a direct Task Board write using the values persisted in the same transaction. */
export function auditTaskNoteWrite(plugin: TaskBoard, current: string, draft: string) {
	const { editable, activity } = splitTaskNoteActivity(current);
	if (!activity && (!plugin.settings.data.autoAddActivity || !isTaskNote(plugin, current))) return draft;
	const next = splitTaskNoteActivity(draft).editable;
	const initial = activity || emptyActivity;
	const updated = recordDraftChanges(plugin, initial, editable, next);
	if (!activity && updated === initial) return draft;
	return attachActivity(next, updated);
}

/** A complete editor draft uses optimistic concurrency for both the note and its history. */
export async function writeTaskNoteContent(plugin: TaskBoard, path: string, draft: string, expectedNote?: string) {
	const file = plugin.app.vault.getFileByPath(path);
	if (!file) throw new Error(`Task note not found: ${path}`);
	await plugin.app.vault.process(file, current => {
		if (expectedNote === undefined) return auditTaskNoteWrite(plugin, current, draft);
		if (current !== expectedNote) throw new Error("The task note or its activity changed while this editor was open. Reload it before saving.");
		return draft;
	});
}

export interface FrontmatterActivityDraft {
	expectedNote: string;
	activity: string;
}

/** Preserve Obsidian's native frontmatter API when activity is not needed. */
export async function processTaskNoteFrontmatter<T extends object>(plugin: TaskBoard, file: TFile, update: (frontmatter: T) => void, draft?: FrontmatterActivityDraft) {
	const current = await plugin.app.vault.read(file);
	if (!draft && !splitTaskNoteActivity(current).activity && (!plugin.settings.data.autoAddActivity || !isTaskNote(plugin, current))) {
		await plugin.app.fileManager.processFrontMatter(file, update);
		return;
	}
	await plugin.app.vault.process(file, content => {
		if (draft && content !== draft.expectedNote) {
			throw new Error("The task note or its activity changed while this editor was open. Reload it before saving.");
		}
		const { editable } = splitTaskNoteActivity(content);
		const { yaml, body } = noteParts(editable);
		const data = properties(yaml);
		const before = stringifyYaml(data);
		update(data as T);
		const serialized = stringifyYaml(data);
		if (before === serialized) return draft ? attachActivity(editable, draft.activity) : content;
		const baseline = draft ? attachActivity(editable, draft.activity) : content;
		return auditTaskNoteWrite(plugin, baseline, `---\n${serialized.trimEnd()}\n---\n${body}`);
	});
}
