import { splitTaskNoteActivity } from "../../utils/task_note/TaskNoteActivity.js";
import { occurrenceDay, readModifiedInstances } from "../../core/managers/Recurrence/Instances.js";
// src/services/OpenModals.ts

import { t } from "i18next";
import { App, Menu, normalizePath, Notice, TFile, WorkspaceLeaf } from "obsidian";
import TaskBoard from "../../../main.js";
import { Board } from "../../interfaces/BoardConfigs.js";
import { VIEW_TYPE_ADD_OR_EDIT_TASK } from "../../interfaces/Constants.js";
import { VaultScannnerFilters } from "../../interfaces/GlobalSettings.js";
import { taskItem, UpdateTaskEventData } from "../../interfaces/TaskItem.js";
import { bugReporterManagerInsatance } from "../../core/managers/BugReporter.js";
import { TaskEditorView } from "../obsidian_views/TaskEditorView.js";
import { getCurrentLocalDateTimeString } from "../../utils/DateTimeCalculations.js";
import { writeTaskNoteContent } from "../../utils/task_note/TaskNoteActivityWrites.js";
import {
	getFormattedTaskContent,
	addIdToTaskContent,
} from "../../utils/task_line/TaskContentFormatter.js";
import {
	addTaskInNote,
	updateTaskInFile,
} from "../../utils/task_line/TaskLineUtils.js";
import { projectTaskInstance, recurringNoteFrontmatter, saveTaskInstance, updateFrontmatterInMarkdownFile } from "../../utils/task_note/TaskNoteUtils.js";
import { CommunityPlugins } from "../../services/CommunityPlugins.js";
import { eventEmitter } from "../../services/EventEmitter.js";
import { createFolderRecursively } from "../../services/FileSystem.js";
import { BoardConfigureModal } from "./BoardConfigModal.js";
import { BoardsExplorerModal } from "./BoardsExplorer.js";
import { BugReporterModal } from "./BugReporterModal.js";
import { DatePickerModal } from "./date_picker/DatePickerModal.js";
import { DiffContentCompareModal } from "./DiffContentCompareModal.js";
import { ScanFilterModal } from "./ScanFilterModal.js";
import { ScanVaultModal } from "./ScanVaultModal.js";
import { TaskEditorModal } from "./TaskEditorModal.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../interfaces/Enums.js";

// Function to open the BoardConfigModal
export const openBoardConfigModal = (
	plugin: TaskBoard,
	currentBoardData: Board,
	currentViewIndex: number,
	onSave: (updatedBoard: Board) => void,
) => {
	new BoardConfigureModal(
		plugin,
		currentBoardData,
		currentViewIndex,
		onSave,
	).open();
};

// Function to open the ScanVaultModal
export const openScanVaultModal = (plugin: TaskBoard) => {
	new ScanVaultModal(plugin).open();
};

// Function to open the BoardsExplorerModal
export const openBoardsExplorerModal = (plugin: TaskBoard) => {
	const boardsRegistry = plugin.settings.data.taskBoardFilesRegistry || {};

	const onBoardSelect = (boardId: string, filePath: string) => {
		eventEmitter.emit("OPEN_BOARD", {
			layout: "tab",
			filePath: filePath,
			duplicate: false,
		});
	};

	new BoardsExplorerModal(plugin, boardsRegistry, onBoardSelect).open();
};

export const openAddNewTaskInCurrentFileModal = (
	plugin: TaskBoard,
	activeFile: TFile,
	cursorPosition?: { line: number; ch: number },
) => {
	const AddTaskModal = new TaskEditorModal(
		plugin,
		async (
			oldTask: taskItem,
			newTask: taskItem,
			quickAddPluginChoice: string,
		) => {
			void addTaskInNote(plugin, newTask, true, cursorPosition).then(
				(newId) => {
					plugin.realTimeScanner
						.processAllUpdatedFiles(
							newTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
						)
						.catch((error) => {
							bugReporterManagerInsatance.addToLogs(
								217,
								String(error),
								"OpenModals.ts/openAddNewTaskInCurrentFileModal",
							);
						});
				},
			);

			// DEPRECATED : See notes from //src/utils/TaskItemCacheOperations.ts file
			// if (
			// 	activeFile &&
			// 	scanFilterForFilesNFolders(activeFile, scanFilters) &&
			// 	scanFilterForTags(newTask.tags, scanFilters)
			// ) {
			// 	addTaskInJson(plugin, newTask);
			// }

			// @todo - I dont think I need to emit this here, since the processAllUpdatedFiles function will refresh the file and then it will emit this same signal anyways. And, until that, we dont have to refresh the view at all.
			eventEmitter.emit("SOFT_REFRESH");
			cursorPosition = undefined;
		},
		false,
		true,
		false,
		undefined,
		activeFile.path,
	);
	AddTaskModal.open();
	return true;
};

export const openAddNewTaskModal = (
	plugin: TaskBoard,
	activeFile?: TFile,
	initialTask?: taskItem,
) => {
	const preDefinedNoteFile = plugin.app.vault.getAbstractFileByPath(
		plugin.settings.data.preDefinedNote,
	);
	const activeTFile = activeFile ? activeFile : preDefinedNoteFile;
	const AddTaskModal = new TaskEditorModal(
		plugin,
		async (
			oldTask: taskItem,
			newTask: taskItem,
			quickAddPluginChoice: string,
		) => {
			const communityPlugins = new CommunityPlugins(plugin);
			if (communityPlugins.isQuickAddPluginIntegrationEnabled()) {
				// Call the API of QuickAdd plugin and pass the formatted content.
				let completeTask = await getFormattedTaskContent(newTask);
				const { formattedTaskContent } = await addIdToTaskContent(
					plugin,
					completeTask,
				);
				completeTask = formattedTaskContent;

				await communityPlugins.quickAddPlugin?.api.executeChoice(
					quickAddPluginChoice,
					{
						value: completeTask + "\n",
					},
				);
			} else {
				await addTaskInNote(plugin, newTask, false).then((newId) => {
					plugin.realTimeScanner
						.processAllUpdatedFiles(
							newTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
						)
						.catch((error) => {
							bugReporterManagerInsatance.addToLogs(
								217,
								String(error),
								"OpenModals.ts/openAddNewTaskModal",
							);
						});
				});
			}

			// DEPRECATED : See notes from //src/utils/TaskItemCacheOperations.ts file
			// if (
			// 	activeTFile instanceof TFile &&
			// 	scanFilterForFilesNFolders(activeTFile, scanFilters) &&
			// 	scanFilterForTags(newTask.tags, scanFilters)
			// ) {
			// 	addTaskInJson(plugin, newTask);
			// }

			// @todo - I dont think I need to emit this here, since the processAllUpdatedFiles function will refresh the file and then it will emit this same signal anyways. And, until that, we dont have to refresh the view at all.
			eventEmitter.emit("SOFT_REFRESH");
		},
		false,
		false,
		false,
		initialTask,
		activeTFile
			? activeTFile.path
			: normalizePath(plugin.settings.data.preDefinedNote),
	);
	AddTaskModal.open();
};

export const openAddNewTaskNoteModal = (plugin: TaskBoard, initialTask?: taskItem) => {
	const AddTaskModal = new TaskEditorModal(
		plugin,
		async (
			oldTask: taskItem,
			newTask: taskItem,
			quickAddPluginChoice: string,
			noteContent?: string,
		) => {
			if (!noteContent) {
				bugReporterManagerInsatance.showNotice(
					178,
					"There was an issue with generating the content for the note. Hence, not proceeding with creating the note for the task you entered.",
					`Generated content for note : ${noteContent}`,
					"OpenModals.ts/openAddNewTaskNoteModal",
				);
			} else {
				// If noteContent is provided, it means user wants to save this task as a TaskNote.
				// Create the note content with frontmatter
				try {
					// Create or update the file
					const existingFile = plugin.app.vault.getFileByPath(
						newTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
					);
					if (!existingFile) {
						// Check if the directory exists, create if not
						const parts =
							newTask[DEFAULT_TASK_CACHE_KEYS.FilePath].split(
								"/",
							);
						if (parts.length > 1) {
							const dirPath = parts.slice(0, -1).join("/").trim();
							if (
								!(await plugin.app.vault.adapter.exists(
									dirPath,
								))
							) {
								await createFolderRecursively(
									plugin.app,
									dirPath,
								);
							}

							// Required for Obsidian to create the folder and index it.
							await sleep(200);
						}

						await plugin.app.vault
							.create(
								newTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
								noteContent,
							)
							.then(() => {
								// This is required to rescan the updated file and refresh the board.
								plugin.realTimeScanner.onFileModified(
									newTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
								);
								window.setTimeout(() => {
									// TODO : Is 1 seconds really required ?
									plugin.realTimeScanner
										.processAllUpdatedFiles()
										.catch((error) => {
											bugReporterManagerInsatance.addToLogs(
												217,
												String(error),
												"OpenModals.ts/openAddNewTaskNoteModal",
											);
										});
								}, 1000);
							});
					} else {
						const newName = getCurrentLocalDateTimeString();
						const parts =
							newTask[DEFAULT_TASK_CACHE_KEYS.FilePath].split(
								"/",
							);
						const dirPath = parts.slice(0, -1).join("/").trim();
						const newPath = normalizePath(
							`${dirPath}/${newName}.md`,
						);
						new Notice(
							t("file-note-already-exists") +
								t(
									"creating a new file with the current timestamp as note name :",
								) +
								` ${newName}.md`,
							10000,
						);
						await plugin.app.vault
							.create(newPath, noteContent)
							.then(() => {
								// This is required to rescan the updated file and refresh the board.
								plugin.realTimeScanner.onFileModified(
									`Copy-${newTask[DEFAULT_TASK_CACHE_KEYS.FilePath]}`,
								);

								window.setTimeout(() => {
									plugin.realTimeScanner
										.processAllUpdatedFiles()
										.catch((error) => {
											bugReporterManagerInsatance.addToLogs(
												217,
												String(error),
												"OpenModals.ts/openAddNewTaskNoteModal",
											);
										});
								}, 1000);
							});
					}
				} catch (error) {
					bugReporterManagerInsatance.addToLogs(
						149,
						String(error),
						"OpenModals.ts/openAddNewTaskNoteModal/callback()",
					);
					new Notice(t("error-creating-task-note"), 5000);
				}
			}

			// @todo - I dont think I need to emit this here, since the processAllUpdatedFiles function will refresh the file and then it will emit this same signal anyways. And, until that, we dont have to refresh the view at all.
			eventEmitter.emit("SOFT_REFRESH");
		},
		true,
		false,
		false,
		initialTask,
		"",
	);
	AddTaskModal.open();
};

export const openEditTaskModal = (
	plugin: TaskBoard,
	existingTask: taskItem,
) => {
	const EditTaskModal = new TaskEditorModal(
		plugin,
		async (oldTask: taskItem, updatedTask: taskItem) => {
			let eventData: UpdateTaskEventData = {
				taskID: existingTask[DEFAULT_TASK_CACHE_KEYS.ID],
				state: true,
			};
			eventEmitter.emit("UPDATE_TASK", eventData);

			updatedTask[DEFAULT_TASK_CACHE_KEYS.FilePath] =
				existingTask[DEFAULT_TASK_CACHE_KEYS.FilePath];
			// Update the task in the file and JSON
			updateTaskInFile(plugin, updatedTask, oldTask)
				.then((newId) => {
					plugin.realTimeScanner
						.processAllUpdatedFiles(
							updatedTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
							existingTask[DEFAULT_TASK_CACHE_KEYS.ID],
						)
						.catch((error) => {
							bugReporterManagerInsatance.addToLogs(
								217,
								String(error),
								"OpenModals.ts/openEditTaskModal",
							);
						});
				})
				.catch((error) => {
					// No need to handle here, the function already handles this.
				});

			// DEPRECATED : See notes from //src/utils/TaskItemCacheOperations.ts file
			// updateTaskInJson(plugin, updatedTask);

			// setTasks((prevTasks) =>
			// 	prevTasks.map((task) =>
			// 		task.id === updatedTask.id ? { ...task, ...updatedTask } : task
			// 	)
			// );
			// NOTE : The eventEmitter.emit("SOFT_REFRESH") is being sent from function, because if i add that here, then all the things are getting executed parallely instead of sequential.
		},
		false,
		false,
		true,
		existingTask,
		existingTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
	);
	EditTaskModal.open();
};

export function chooseRecurringTaskEdit(
	plugin: TaskBoard, task: taskItem, openSeries: (base: taskItem) => void,
): boolean {
	if (!task.recurrence) return false;
	const { Pending, Completed } = plugin.vaultScanner.tasksCache;
	const base = [...(Pending[task.filePath] ?? []), ...(Completed[task.filePath] ?? [])]
		.find(candidate => candidate.recurrence) ?? task;
	const instance = task.recurrenceInstance ?? occurrenceDay(plugin.settings.data, base);
	if (!instance) return false;
	const menu = new Menu();
	menu.addItem(item => item.setTitle("Edit this instance").setIcon("calendar").onClick(() => {
		const row = readModifiedInstances(recurringNoteFrontmatter(plugin, base)).get(instance);
		openTaskNoteEditor(plugin, projectTaskInstance(plugin, base, instance, row));
	}));
	menu.addItem(item => item.setTitle("Edit all instances").setIcon("calendar-range")
		.onClick(() => openSeries({ ...base, recurrenceInstance: undefined })));
	const doc = activeDocument;
	menu.showAtPosition({ x: doc.documentElement.clientWidth / 2, y: doc.documentElement.clientHeight / 2 }, doc);
	return true;
}

export const openEditTaskNoteModal = (plugin: TaskBoard, existingTask: taskItem) => {
	if (!chooseRecurringTaskEdit(plugin, existingTask, task => openTaskNoteEditor(plugin, task))) {
		openTaskNoteEditor(plugin, existingTask);
	}
};

function openTaskNoteEditor(plugin: TaskBoard, existingTask: taskItem) {
	const EditTaskModal = new TaskEditorModal(
		plugin,
		async (
			oldTask: taskItem,
			updatedTask: taskItem,
			quickAddPluginChoice: string,
			newTaskContent: string | undefined,
			expectedNote?: string,
		) => {
			let eventData: UpdateTaskEventData = {
				taskID: existingTask[DEFAULT_TASK_CACHE_KEYS.ID],
				state: true,
			};
			eventEmitter.emit("UPDATE_TASK", eventData);
			try {
				if (existingTask.recurrenceInstance) {
					await saveTaskInstance(plugin, oldTask, updatedTask, expectedNote !== undefined && newTaskContent
						? { expectedNote, activity: splitTaskNoteActivity(newTaskContent).activity } : undefined);
					return;
				}
				if (!newTaskContent) {
					// Update frontmatter with task properties
					await updateFrontmatterInMarkdownFile(
						plugin,
						updatedTask,
					).then(() => {
						window.setTimeout(() => {
							// TODO : Is 1 sec really required ?
							// This is required to rescan the updated file and refresh the board.
							plugin.realTimeScanner
								.processAllUpdatedFiles(
									updatedTask[
										DEFAULT_TASK_CACHE_KEYS.FilePath
									],
									existingTask[DEFAULT_TASK_CACHE_KEYS.ID],
								)
								.catch((error) => {
									bugReporterManagerInsatance.addToLogs(
										217,
										String(error),
										"OpenModals.ts/openEditTaskNoteModal",
									);
								});
						}, 1000);
					});
				} else {
					await writeTaskNoteContent(
						plugin,
						updatedTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
						newTaskContent,
						expectedNote,
					).then(() => {
						window.setTimeout(() => {
							// TODO : Is 1 sec really required ?
							// This is required to rescan the updated file and refresh the board.
							plugin.realTimeScanner
								.processAllUpdatedFiles(
									updatedTask[
										DEFAULT_TASK_CACHE_KEYS.FilePath
									],
									existingTask[DEFAULT_TASK_CACHE_KEYS.ID],
								)
								.catch((error) => {
									bugReporterManagerInsatance.addToLogs(
										217,
										String(error),
										"OpenModals.ts/openEditTaskNoteModal",
									);
								});
						}, 1000);
					});
				}

				// setTimeout(() => {
				// 	// This event emmitter will stop any loading animation of ongoing task-card.
				// 	// eventData.state = false;
				// 	eventEmitter.emit("UPDATE_TASK");
				// }, 500);
			} catch (error) {
				bugReporterManagerInsatance.showNotice(
					41,
					"Error updating task note",
					error as string,
					"TaskNoteEventHandlers.ts/handleTaskNoteEdit",
				);
				throw error;
			}
		},
		true,
		false,
		true,
		existingTask,
		existingTask[DEFAULT_TASK_CACHE_KEYS.FilePath],
	);
	EditTaskModal.open();
};

/**
 * Open an Obsidian notice first to indicate a bug has been encountered and then allows user to
 * open the Bug reporter modal.
 * @param plugin - The plugin instance
 * @param message - The short message of the bug, shown to the user.
 * @param bugContent - The detailed information related to the bug.
 * @param context - The location where the bug was generated and some other context.
 *
 * @deprecated v1.9.0
 */
export const bugReporter = (
	plugin: TaskBoard,
	id: number,
	message: string,
	bugContent: string,
	context: string,
) => {
	// const leaves = plugin.app.workspace.getLeavesOfType(VIEW_TYPE_TASKBOARD);
	// if (leaves.length > 0) {
	// 	const firstLeaf = leaves.at(0);
	// 	if (firstLeaf) {
	// 		const actionButton = firstLeaf.view.addAction("Report Bug", "Open Bug Reporter", "bug");
	// 		actionButton.addEventListener("click", () => {
	// 			bugReportModal.open();
	// 		});
	// 	}
	// }

	// const bugReportNotice = new Notice(
	// 	"Task board encountered an issue while completing the bug. Please click on this message and report the bug. Right-click to dismiss.",
	// 	0
	// );

	// bugReportNotice.noticeEl.oncontextmenu = () => {
	// 	// Perform an action here
	// };

	// bugReportNotice.messageEl.oncontextmenu = () => {
	// 	bugReportNotice.hide();
	// };

	// bugReportNotice.messageEl.oncontextmenu = () => {
	// 	bugReportModal.open();
	// 	bugReportNotice.hide();
	// };

	// Anotehr method to open the bug reporter modal

	const bugReportNotice = new Notice(
		createFragment((f) => {
			f.createDiv("bugReportNotice", (el) => {
				el.createEl("p", {
					text: t("bug-report-notice-message"),
				});
				el.createEl("button", {
					text: t("show-error"),
					cls: "reportBugButton",
					onclick: () => {
						const bugReportModal = new BugReporterModal(
							plugin,
							id,
							message,
							bugContent,
							context,
						);
						bugReportModal.open();
						el.hide();
					},
				});
				el.createEl("button", {
					text: t("ignore-this-bug"),
					cls: "ignoreBugButton",
					onclick: () => {
						el.hide();
					},
				});
			});
		}),
		0,
	);

	bugReportNotice.messageEl.onClickEvent((e) => {
		if (!(e.target instanceof HTMLButtonElement)) {
			e.stopPropagation();
			e.preventDefault();
			e.stopImmediatePropagation();
		}
	});

	// ------- Working Code --------
	// const bugReportNotice = new Notice(
	// 	"Task board encountered an issue while completing the bug. Please click on this message and report the bug. Right-click to dismiss.",
	// 	0
	// );
	// bugReportNotice.messageEl.oncontextmenu = () => {
	// 	const bugReportModal = new BugReporterModal(
	// 		plugin.app,
	// 		message,
	// 		bugContent,
	// 		context
	// 	);
	// 	bugReportModal.open();

	// 	bugReportNotice.hide();
	// };

	// bugReportNotice.messageEl.onclick = () => {
	// 	bugReportNotice.hide();
	// };
};

/**
 * Opens a modal to compare the task content in the cache and the edited task content in the file.
 * @param {Taskboard} plugin - The taskboard plugin
 * @param {string} cachedTaskContent - The task content in the cache
 * @param {string} EditedTaskContent - The task content user has edited in the modal
 * @param {string} taskContentFromFile - The task content which is right now present in the file
 * @param {(which: "old" | "new") => void} onSelect - The function to call when the user selects one of the options
 */
export const openDiffContentCompareModal = (
	plugin: TaskBoard,
	cachedTaskContent: string,
	EditedTaskContent: string,
	taskContentFromFile: string,
	onSelect: (which: "old" | "new") => void,
) => {
	const contentMismatchNotice = new Notice(
		createFragment((f) => {
			f.createDiv("bugReportNotice", (el) => {
				el.createEl("h5", {
					text: t("task-board") + " " + t("safe-guard"),
				});
				el.createEl("p", {
					text: t("content-mismatch-notice-message"),
				});
				el.createEl("button", {
					text: t("show-conflicts"),
					cls: "reportBugButton",
					onclick: () => {
						const modal = new DiffContentCompareModal(
							plugin,
							cachedTaskContent,
							EditedTaskContent,
							taskContentFromFile,
							onSelect,
						);
						modal.open();
						el.hide();
					},
				});
			});
		}),
		0,
	);

	contentMismatchNotice.messageEl.onClickEvent((e) => {
		if (!(e.target instanceof HTMLButtonElement)) {
			e.stopPropagation();
			e.preventDefault();
			e.stopImmediatePropagation();
		}
	});
};

// export const openTaskBoardActionsModal = (
// 	plugin: TaskBoard,
// 	activeBoardData: Board,
// ) => {
// 	const actionModal = new TaskBoardActionsModal(
// 		plugin,
// 		activeBoardData.columns,
// 	);
// 	actionModal.open();
// };

export const openScanFiltersModal = (
	plugin: TaskBoard,
	filterType: keyof VaultScannnerFilters,
	onSave: (scanFilters: string[]) => void,
) => {
	new ScanFilterModal(plugin, filterType, (newValues) => {
		onSave(newValues);
	}).open();
};

/**
 * Open TaskEditor as a view in a new leaf (tab or popout window)
 * This allows the task editor to be used in tabs alongside other content
 *
 * @param plugin - The TaskBoard plugin instance
 * @param saveTask - Callback function to handle task saving
 * @param isTaskNote - Whether this is a task note
 * @param activeNote - Whether the active note should be used
 * @param taskExists - Whether editing an existing task
 * @param task - Optional task to edit
 * @param filePath - Optional file path for the task
 * @param location - Where to open the view: "tab" (new tab), "split" (split pane), or "window" (popout window)
 * @returns Promise resolving to the WorkspaceLeaf or null
 *
 * @example
 * // Open in a new tab for editing an existing task
 * openTaskEditorView(
 *   plugin,
 *   (updatedTask, quickAddChoice, noteContent) => {
 *     // Handle task update
 *     updateTaskInFile(plugin, updatedTask);
 *   },
 *   false,
 *   false,
 *   true,
 *   existingTask,
 *   "path/to/file.md",
 *   "tab"
 * );
 *
 * @example
 * // Open in a popout window for creating a new task
 * openTaskEditorView(
 *   plugin,
 *   (newTask, quickAddChoice, noteContent) => {
 *     // Handle new task creation
 *     addTaskInNote(plugin, newTask, false);
 *   },
 *   false,
 *   false,
 *   false,
 *   undefined,
 *   "path/to/file.md",
 *   "window"
 * );
 */
export const openEditTaskView = async (
	plugin: TaskBoard,
	isTaskNote: boolean,
	activeNote: boolean,
	taskExists: boolean,
	task: taskItem,
	filePath: string,
	location: "tab" | "split" | "window" = "tab",
): Promise<WorkspaceLeaf | null> => {
	const { workspace } = plugin.app;

	const taskId = task[DEFAULT_TASK_CACHE_KEYS.LegacyID]
		? task[DEFAULT_TASK_CACHE_KEYS.LegacyID]
		: task[DEFAULT_TASK_CACHE_KEYS.ID];
	const viewTypeId = `${VIEW_TYPE_ADD_OR_EDIT_TASK}-${taskId}`;

	const leaves = workspace.getLeavesOfType(viewTypeId);
	const matchLeaf = leaves.find((leaf) => {
		// const viewEphemeralState = leaf.getEphemeralState();
		// console.log("empheral states of : ", viewEphemeralState);

		const customView = leaf.view as TaskEditorView;
		const leafTaskId = customView?.task[DEFAULT_TASK_CACHE_KEYS.LegacyID]
			? customView.task[DEFAULT_TASK_CACHE_KEYS.LegacyID]
			: customView?.task[DEFAULT_TASK_CACHE_KEYS.ID];

		return taskId === leafTaskId;
	});

	if (matchLeaf) {
		// Set the view on the leaf
		// await matchLeaf.setViewState(
		// 	{
		// 		type: VIEW_TYPE_ADD_OR_EDIT_TASK,
		// 		active: true,
		// 	},
		// 	{ viewTaskId: taskId }
		// );

		matchLeaf.setEphemeralState({ viewTaskId: taskId });

		// Reveal the leaf
		await workspace.revealLeaf(matchLeaf);

		return leaves[0];
	} else {
		// Detach any existing TaskEditor views
		// workspace.detachLeavesOfType(VIEW_TYPE_ADD_OR_EDIT_TASK);

		let leaf: WorkspaceLeaf | null = null;

		if (location === "window") {
			// Open in a new popout window
			leaf = workspace.getLeaf("window");
		} else if (location === "split") {
			// Open in a split pane
			leaf = workspace.getLeaf("split");
		} else {
			// Open in a new tab
			leaf = workspace.getLeaf("tab");
		}

		if (leaf) {
			try {
				// For the first time after the plugin has loaded, a new view will be registered only if this openEditTaskView has been called. If any error occurs then eter the 'catch' body and simply replace the old view of the leaf with the new view created.

				// Register TaskEditor view (can be opened in tabs or popout windows)
				plugin.registerView(viewTypeId, (leaf) => {
					leaf.setEphemeralState({
						viewTaskId: taskId,
					});

					return new TaskEditorView(
						plugin,
						leaf,
						viewTypeId,
						async (
							oldTask,
							updatedTask,
							quickAddPluginChoice,
							updatedNoteContent,
							expectedNote,
						) => {
							if (isTaskNote && oldTask.recurrenceInstance) {
								await saveTaskInstance(plugin, oldTask, updatedTask, expectedNote !== undefined && updatedNoteContent
									? { expectedNote, activity: splitTaskNoteActivity(updatedNoteContent).activity } : undefined);
								return;
							}
							if (!isTaskNote) {
								// Update the task in the file and JSON
								await updateTaskInFile(
									plugin,
									updatedTask,
									oldTask,
								).then((newId) => {
									plugin.realTimeScanner
										.processAllUpdatedFiles(
											updatedTask[
												DEFAULT_TASK_CACHE_KEYS.FilePath
											],
										)
										.catch((error) => {
											bugReporterManagerInsatance.addToLogs(
												217,
												String(error),
												"OpenModals.ts/openEditTaskView",
											);
										});
								});
							} else {
								if (!updatedNoteContent) {
									// Update frontmatter with task properties
									await updateFrontmatterInMarkdownFile(
										plugin,
										updatedTask,
									).then(() => {
										window.setTimeout(() => {
											// TODO : Is 1 sec really required ?
											// This is required to rescan the updated file and refresh the board.
											plugin.realTimeScanner
												.processAllUpdatedFiles(
													updatedTask[
														DEFAULT_TASK_CACHE_KEYS
															.FilePath
													],
												)
												.catch((error) => {
													bugReporterManagerInsatance.addToLogs(
														217,
														String(error),
														"OpenModals.ts/openEditTaskView",
													);
												});
										}, 1000);
									});
								} else {
									await writeTaskNoteContent(
										plugin,
										updatedTask[
											DEFAULT_TASK_CACHE_KEYS.FilePath
										],
										updatedNoteContent,
										expectedNote,
									).then(() => {
										window.setTimeout(() => {
											// TODO : Is 1 sec really required ?
											// This is required to rescan the updated file and refresh the board.
											plugin.realTimeScanner
												.processAllUpdatedFiles(
													updatedTask[
														DEFAULT_TASK_CACHE_KEYS
															.FilePath
													],
												)
												.catch((error) => {
													bugReporterManagerInsatance.addToLogs(
														217,
														String(error),
														"OpenModals.ts/openEditTaskView",
													);
												});
										}, 1000);
									});
								}
							}
						},
						isTaskNote,
						activeNote,
						taskExists,
						task,
						filePath,
					);
				});
			} catch {
				const view = new TaskEditorView(
					plugin,
					leaf,
					viewTypeId,
					async (
						oldTask,
						updatedTask,
						quickAddPluginChoice,
						updatedNoteContent,
						expectedNote,
					) => {
					if (isTaskNote && oldTask.recurrenceInstance) {
						await saveTaskInstance(plugin, oldTask, updatedTask, expectedNote !== undefined && updatedNoteContent
							? { expectedNote, activity: splitTaskNoteActivity(updatedNoteContent).activity } : undefined);
						return;
					}
					if (!isTaskNote) {
							// Update the task in the file and JSON
							void updateTaskInFile(
								plugin,
								updatedTask,
								oldTask,
							).then((newId) => {
								plugin.realTimeScanner
									.processAllUpdatedFiles(
										updatedTask[
											DEFAULT_TASK_CACHE_KEYS.FilePath
										],
									)
									.catch((error) => {
										bugReporterManagerInsatance.addToLogs(
											217,
											String(error),
											"OpenModals.ts/openEditTaskView",
										);
									});
							});
						} else {
							if (!updatedNoteContent) {
								// Update frontmatter with task properties
								await updateFrontmatterInMarkdownFile(
									plugin,
									updatedTask,
								).then(() => {
									window.setTimeout(() => {
										// This delay is required to rescan the updated file and refresh the board.
										plugin.realTimeScanner
											.processAllUpdatedFiles(
												updatedTask[
													DEFAULT_TASK_CACHE_KEYS
														.FilePath
												],
											)
											.catch((error) => {
												bugReporterManagerInsatance.addToLogs(
													217,
													String(error),
													"OpenModals.ts/openEditTaskView",
												);
											});
									}, 1000);
								});
							} else {
								await writeTaskNoteContent(
									plugin,
									updatedTask[
										DEFAULT_TASK_CACHE_KEYS.FilePath
									],
									updatedNoteContent,
									expectedNote,
								).then(() => {
									window.setTimeout(() => {
										// This delay is required to rescan the updated file and refresh the board.
										plugin.realTimeScanner
											.processAllUpdatedFiles(
												updatedTask[
													DEFAULT_TASK_CACHE_KEYS
														.FilePath
												],
											)
											.catch((error) => {
												bugReporterManagerInsatance.addToLogs(
													217,
													String(error),
													"OpenModals.ts/openEditTaskView",
												);
											});
									}, 1000);
								});
							}
						}
					},
					isTaskNote,
					activeNote,
					taskExists,
					task,
					filePath,
				);

				// Replace the leaf's view with our configured view
				// This is a workaround since registerView creates a default instance
				// (leaf as any).view = view;
				await view.onOpen();
			}

			// Set the view on the leaf
			await leaf.setViewState({
				type: viewTypeId,
				active: true,
			});
			leaf.setEphemeralState({
				viewTaskId: taskId,
			});

			// Reveal the leaf
			await workspace.revealLeaf(leaf);
		}
		return leaf;
	}
};

export const openDateInputModal = async (
	plugin: TaskBoard,
	dateName: string,
	onSelect: (newDate: string) => void,
	initialValue?: string,
) => {
	const datePicker = new DatePickerModal(plugin, dateName, initialValue);
	datePicker.onDateSelected = (date: string) => {
		// newTask[dateType] = date;
		// updateTaskItemDate(plugin, newTask, dateType, date);
		onSelect(date);
	};

	datePicker.open();
};
