import { readModifiedInstances } from "../../core/managers/Recurrence/Instances.js";
import { projectTaskInstance, recurringNoteFrontmatter } from "../../utils/task_note/TaskNoteUtils.js";
// /src/modal/TaskEditorModal.tsx

import { t } from "i18next";
import { Modal, normalizePath } from "obsidian";
import ReactDOM, { Root } from "react-dom/client";
import TaskBoard from "../../../main.js";
import { TaskEditorRC } from "../components/TaskEditorRC.js";
import { DEFAULT_SETTINGS } from "../../interfaces/GlobalSettings.js";
import { EMPTY_TASK_ITEM } from "../../interfaces/Mapping.js";
import type { jsonCacheData } from "../../interfaces/TaskItem.js";
import { taskItem } from "../../interfaces/TaskItem.js";
import { allowedFileExtensionsRegEx } from "../../utils/regular_expressions/MiscelleneousRegExpr.js";
import { getCurrentLocalDateTimeString } from "../../utils/DateTimeCalculations.js";
import { readDataOfVaultFile } from "../../utils/MarkdownFileOperations.js";
import { getFormattedTaskContent, getSanitizedTaskContent } from "../../utils/task_line/TaskContentFormatter.js";
import { ClosePopupConfrimationModal } from "./ClosePopupConfrimationModal.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../interfaces/Enums.js";
import { populateInitialValues } from "../../utils/TaskItemUtils.js";
import { eventEmitter } from "../../services/EventEmitter.js";
import { findTaskInUpdatedCache, hasTaskCacheChanged } from "../../utils/TaskEditorCacheUtils.js";



// Class component extending Modal for Obsidian
export class TaskEditorModal extends Modal {
	plugin: TaskBoard;
	task: taskItem = { ...EMPTY_TASK_ITEM };
	filePath: string;
	taskExists: boolean;
	isEdited: boolean;
	isTaskNote: boolean;
	activeNote: boolean;
	saveTask: (oldTask: taskItem, updatedTask: taskItem, quickAddPluginChoice: string, updatedNoteContent?: string, expectedEditable?: string) => Promise<void>;

	public waitForClose: Promise<string>;
	private resolvePromise: (input: string) => void = (input: string) => { };
	private rejectPromise: (reason?: unknown) => void = (reason?: unknown) => { };

	private reactRoot: Root | null = null;
	private noteContent = "";
	private editorRenderVersion = 0;
	private hasCacheUpdateNotice = false;
	private freshTaskFromCache: taskItem | null = null;
	private cacheUpdatedListener: ((payload?: jsonCacheData) => void) | null = null;

	constructor(plugin: TaskBoard, saveTask: (oldTask: taskItem, updatedTask: taskItem, quickAddPluginChoice: string, updatedNoteContent?: string, expectedEditable?: string) => Promise<void>, isTaskNote: boolean, activeNote: boolean, taskExists: boolean, task?: taskItem, filePath?: string) {
		super(plugin.app);
		this.plugin = plugin;
		this.filePath = filePath ? filePath : "";
		this.taskExists = taskExists;
		this.saveTask = saveTask;
		this.task = task ? { ...task } : { ...EMPTY_TASK_ITEM };
		this.isEdited = false;
		this.isTaskNote = isTaskNote;
		this.activeNote = activeNote;

		this.waitForClose = new Promise<string>((resolve, reject) => {
			this.resolvePromise = resolve;
			this.rejectPromise = reject;
		});
	}

	async onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		this.containerEl.setAttribute('modal-type', 'task-board-edit-task');
		this.modalEl.setAttribute('modal-type', 'task-board-edit-task');
		this.modalEl.addClass('task-board-task-editor-modal');
		contentEl.setAttribute('modal-type', 'task-board-edit-task');

		if (!this.reactRoot) {
			this.reactRoot = ReactDOM.createRoot(this.contentEl);
		}

		this.setTitle(this.taskExists ? t("edit-task") : t("add-new-task"));
		if (!(await this.prepareTaskState())) return;
		this.registerTasksCacheUpdatedListener();
		this.renderEditor();
	}

	/** Applies the same initial task/note preparation used when the editor opens. */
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
					this.onClose();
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
		this.reactRoot?.render(<TaskEditorRC
			key={this.editorRenderVersion}
			plugin={this.plugin}
			root={this.contentEl}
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
				const formattedContent = await getFormattedTaskContent(updatedTask);
				await this.saveTask(this.task, updatedTask, quickAddPluginChoice, updatedNoteContent, expectedEditable);
				this.isEdited = false;
				this.unregisterTasksCacheUpdatedListener();
				this.resolvePromise(formattedContent);
				this.close();
			}}
			onClose={() => this.close()}
			setIsEdited={(value: boolean) => { this.isEdited = value; }}
		/>);
	}

	/**
	 * Shows the in-component message only when the task opened in this modal is
	 * the one that changed in the cache. A fresh copy is kept so the message can
	 * offer a refresh button when the task is still present in the cache.
	 */
	private registerTasksCacheUpdatedListener(): void {
		this.unregisterTasksCacheUpdatedListener();

		this.cacheUpdatedListener = (payload?: jsonCacheData) => {
			if (!this.taskExists) return;

			const cache = payload ?? this.plugin.vaultScanner.tasksCache;
			const baseTask = findTaskInUpdatedCache(cache, this.task);
			const instance = this.task.recurrenceInstance;
			const freshTask = baseTask && instance
				? projectTaskInstance(this.plugin, baseTask, instance, readModifiedInstances(recurringNoteFrontmatter(this.plugin, baseTask)).get(instance))
				: baseTask;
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

	handleCloseAttempt() {
		// Open confirmation modal
		const mssg = t("edit-task-modal-close-confirm-mssg");
		const closeConfirmModal = new ClosePopupConfrimationModal(this.app, {
			app: this.app,
			mssg,
			onDiscard: () => {
				this.isEdited = false;
				this.resolvePromise("");
				this.close();
			},
			onGoBack: () => {
				// Do nothing
			}
		});
		closeConfirmModal.open();
	}

	onClose() {
		const { contentEl } = this;
		this.unregisterTasksCacheUpdatedListener();
		this.reactRoot?.unmount();
		this.reactRoot = null;
		contentEl.empty();
	}

	public close(): void {
		if (this.isEdited) {
			this.handleCloseAttempt();
		} else {
			this.modalEl.addClass("slide-out");
			this.resolvePromise("");
			this.onClose();
			super.close();
		}
	}
}
