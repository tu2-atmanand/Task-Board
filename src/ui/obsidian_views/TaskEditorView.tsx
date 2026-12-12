// src/views/TaskEditorView.tsx

import { ItemView, WorkspaceLeaf, normalizePath } from "obsidian";
import { Root, createRoot } from "react-dom/client";
import { StrictMode } from "react";
import { t } from "i18next";
import TaskBoard from "../../../main.js";
import { TaskEditorRC } from "../components/TaskEditorRC.js";
import { DEFAULT_SETTINGS } from "../../interfaces/GlobalSettings.js";
import { EMPTY_TASK_ITEM } from "../../interfaces/Mapping.js";
import type { jsonCacheData } from "../../interfaces/TaskItem.js";
import { taskItem } from "../../interfaces/TaskItem.js";
import { allowedFileExtensionsRegEx } from "../../utils/regular_expressions/MiscelleneousRegExpr.js";
import { getCurrentLocalDateTimeString } from "../../utils/DateTimeCalculations.js";
import { readDataOfVaultFile } from "../../utils/MarkdownFileOperations.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../interfaces/Enums.js";
import { populateInitialValues } from "../../utils/TaskItemUtils.js";
import { getSanitizedTaskContent } from "../../utils/task_line/TaskContentFormatter.js";
import { eventEmitter } from "../../services/EventEmitter.js";
import { findTaskInUpdatedCache, hasTaskCacheChanged } from "../../utils/TaskEditorCacheUtils.js";



export class TaskEditorView extends ItemView {
	plugin: TaskBoard;
	root: Root | null = null;
	viewTypeId: string = "";
	task: taskItem = EMPTY_TASK_ITEM;
	filePath: string;
	taskExists: boolean;
	isEdited: boolean;
	isTaskNote: boolean;
	activeNote: boolean;
	saveTask: (oldTask: taskItem, updatedTask: taskItem, quickAddPluginChoice: string, updatedNoteContent?: string, expectedEditable?: string) => Promise<void>;

	private noteContent = "";
	private editorRenderVersion = 0;
	private hasCacheUpdateNotice = false;
	private freshTaskFromCache: taskItem | null = null;
	private cacheUpdatedListener: ((payload?: jsonCacheData) => void) | null = null;

	constructor(
		plugin: TaskBoard,
		leaf: WorkspaceLeaf,
		viewTypeId: string,
		saveTask: (oldTask: taskItem, updatedTask: taskItem, quickAddPluginChoice: string, updatedNoteContent?: string, expectedEditable?: string) => Promise<void>,
		isTaskNote: boolean,
		activeNote: boolean,
		taskExists: boolean,
		task?: taskItem,
		filePath?: string
	) {
		super(leaf);
		this.app = plugin.app;
		this.plugin = plugin;
		this.viewTypeId = viewTypeId;
		this.filePath = filePath ? filePath : "";
		this.taskExists = taskExists;
		this.saveTask = saveTask;
		if (taskExists && task) {
			this.task = task;
		}
		this.isEdited = false;
		this.isTaskNote = isTaskNote;
		this.activeNote = activeNote;
		this.icon = 'edit';
	}

	getViewType() {
		return this.viewTypeId;
	}

	getDisplayText() {
		return this.taskExists ? t("edit-task") + " - " + this.task[DEFAULT_TASK_CACHE_KEYS.ID] : t("add-new-task");
	}

	async onOpen() {
		const container = this.containerEl.children[1];
		container.setAttribute('data-type', 'task-board-view');

		if (!(await this.prepareTaskState())) return;

		if (!this.root) {
			this.root = createRoot(container);
		}
		this.registerTasksCacheUpdatedListener();
		this.renderEditor();
	}

	/** Applies the same initial task/note preparation used when the view opens. */
	private async prepareTaskState(): Promise<boolean> {
		// If adding a new task (taskExists = false) OR editing a task and the task dont have an id
		// Then, check if user has allowed to auto add ID and assign a new id.
		if (this.plugin.settings.data.autoAddUniqueID && (!this.taskExists || !this.task[DEFAULT_TASK_CACHE_KEYS.ID])) {
			this.task[DEFAULT_TASK_CACHE_KEYS.ID] = this.plugin.vaultScanner.generateTaskId();
			this.task[DEFAULT_TASK_CACHE_KEYS.LegacyID] = this.task[DEFAULT_TASK_CACHE_KEYS.ID];
		}

		// If adding a new task, populate the initial values configured by user.
		if (!this.taskExists) {
			this.task = populateInitialValues(this.plugin, this.task, this.filePath);

			if (!this.isTaskNote) {
				this.task[DEFAULT_TASK_CACHE_KEYS.Title] = getSanitizedTaskContent(this.plugin.settings.data, this.task).split("\n")[0];
			}
		}

		this.noteContent = "";

		// Some processing, if this is a Task-Note
		if (this.isTaskNote) {
			if (this.taskExists) {
				const data = await readDataOfVaultFile(this.plugin, this.filePath, true);

				if (data == null) {
					await this.onClose();
					return false;
				}
				this.noteContent = data;

				if (!this.task[DEFAULT_TASK_CACHE_KEYS.Title]) this.task[DEFAULT_TASK_CACHE_KEYS.Title] = this.filePath.split('/').pop()?.replace(allowedFileExtensionsRegEx, "") ?? "";
			} else {
				this.noteContent = "---\ntitle: \n---\n";

				const defaultLocation = normalizePath(this.plugin.settings.data.taskNoteDefaultLocation || DEFAULT_SETTINGS.data.taskNoteDefaultLocation);
				this.task[DEFAULT_TASK_CACHE_KEYS.Title] = "";

				// Sanitize filename
				const noteName = this.task[DEFAULT_TASK_CACHE_KEYS.Title] || getCurrentLocalDateTimeString();
				const sanitizedName = noteName.replace(/[<>:"/\\|?*]/g, '_');
				this.filePath = normalizePath(`${defaultLocation}/${sanitizedName}.md`);
			}
		} else if (!this.task[DEFAULT_TASK_CACHE_KEYS.Title]) {
			this.task[DEFAULT_TASK_CACHE_KEYS.Title] = "- [ ] ";
		}

		return true;
	}

	private renderEditor(): void {
		const container = this.containerEl.children[1];
		this.root?.render(
			<StrictMode>
				<TaskEditorRC
					key={this.editorRenderVersion}
					plugin={this.plugin}
					root={container as HTMLElement}
					isTaskNote={this.isTaskNote}
					noteContent={this.noteContent}
					task={this.task}
					taskExists={this.taskExists}
					activeNote={this.activeNote}
					filePath={this.filePath}
					cacheUpdateNotice={this.hasCacheUpdateNotice}
					onRefreshFromCache={this.freshTaskFromCache
						? () => { void this.refreshTaskFromCache(); }
						: undefined}
					onSave={async (updatedTask: taskItem, quickAddPluginChoice: string, updatedNoteContent?: string, expectedEditable?: string) => {
						await this.saveTask(this.task, updatedTask, quickAddPluginChoice, updatedNoteContent, expectedEditable);
						this.isEdited = false;
						this.unregisterTasksCacheUpdatedListener();
						// Close the view leaf
						this.app.workspace.detachLeavesOfType(this.viewTypeId);
					}}
					onClose={() => {
						this.isEdited = false;
						this.app.workspace.detachLeavesOfType(this.viewTypeId);
					}}
					setIsEdited={(value: boolean) => { this.isEdited = value; }}
				/>
			</StrictMode>
		);
	}

	/**
	 * Shows the in-component message only when the task opened in this view is
	 * the one that changed in the cache. A fresh copy is kept so the message can
	 * offer a refresh button when the task is still present in the cache.
	 */
	private registerTasksCacheUpdatedListener(): void {
		this.unregisterTasksCacheUpdatedListener();

		this.cacheUpdatedListener = (payload?: jsonCacheData) => {
			if (!this.taskExists) return;

			const cache = payload ?? this.plugin.vaultScanner.tasksCache;
			const freshTask = findTaskInUpdatedCache(cache, this.task);
			if (!hasTaskCacheChanged(this.task, freshTask)) return;

			this.freshTaskFromCache = freshTask ?? null;
			this.hasCacheUpdateNotice = true;
			this.renderEditor();
		};

		eventEmitter.on("TASKS_CACHE_UPDATED", this.cacheUpdatedListener);
	}

	private unregisterTasksCacheUpdatedListener(): void {
		if (!this.cacheUpdatedListener) return;
		eventEmitter.off("TASKS_CACHE_UPDATED", this.cacheUpdatedListener);
		this.cacheUpdatedListener = null;
	}

	/** Remounts the editor with the cached copy captured when the notice appeared. */
	private async refreshTaskFromCache(): Promise<void> {
		if (!this.freshTaskFromCache) return;

		this.task = { ...this.freshTaskFromCache };
		this.freshTaskFromCache = null;
		this.hasCacheUpdateNotice = false;
		this.isEdited = false;
		this.editorRenderVersion += 1;

		if (this.isTaskNote) {
			const data = await readDataOfVaultFile(this.plugin, this.filePath, true);
			this.noteContent = data ?? "";
		}

		this.renderEditor();
	}

	async onClose() {
		// Clean up when view is closed
		this.unregisterTasksCacheUpdatedListener();
		this.root?.unmount();
		this.root = null;
	}
}
