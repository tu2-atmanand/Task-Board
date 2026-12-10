import { addRecurringInstanceMenu } from "./RecurringInstanceMenu.js";
import { readEventNoteLink } from "../../services/google_calendar/GoogleEventNoteData.js";
import { googleErrorMessage } from "../../services/google_calendar/GoogleCalendarService.js";
import { Menu, Modal, Notice, Platform, Setting, TFile, type MenuItem } from "obsidian";
import type { MouseEvent } from "react";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS, EditButtonMode, PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { bugReporterManagerInsatance } from "../../core/managers/BugReporter.js";
import { MarkdownUIRenderer } from "../../services/MarkdownUIRenderer.js";
import { formatDateStringAsPerSettings } from "../../utils/DateTimeCalculations.js";
import { getCustomStatusOptionsForDropdown, getPriorityOptionsForDropdown } from "../../utils/TaskItemUtils.js";
import { handleEditTask, updateTaskItemDate, updateTaskItemPriority, updateTaskItemStatus } from "../../utils/UserTaskEvents.js";
import { isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import { cleanTaskTitleLegacy } from "../../utils/task_line/TaskContentFormatter.js";
import { t } from "../../utils/lang/helper.js";
import { openDateInputModal } from "../modals/OpenModals.js";
import { showTextInputModal } from "../modals/TextInputModal.js";

export function showTaskContextMenu(plugin: TaskBoard, task: taskItem, event: MouseEvent<HTMLElement>) {
	event.preventDefault();
	event.stopPropagation();
	const anchor = event.currentTarget;
	const globalSettings = plugin.settings.data;
	const isTaskNote = isTaskNotePresentInTags(globalSettings.taskNoteIdentifierTag, task.tags ?? []);

	const taskItemMenu = new Menu();
	if (isTaskNote) addRecurringInstanceMenu(taskItemMenu, plugin, task);
	const google = plugin.googleCalendar;
	const supportsNoteMapping = isTaskNote && !task.recurrence && !task.recurrenceInstance;
	if (google?.mode === "two-way" && google.ready && (isTaskNote || google.canSync(task))) {
		taskItemMenu.addItem(item => {
			const menu = item.setTitle("Google Calendar").setIcon("calendar").setSubmenu();
			const link = readEventNoteLink(task.googleCalendarEvent);
			if (link) {
				menu.addItem(option => option.setTitle("Remove from Google").setIcon("trash-2")
					.setDisabled(!google.canRemoveEventNote(task)).onClick(() => {
						const modal = new Modal(plugin.app);
						modal.setTitle("Remove this event from Google Calendar?");
						modal.contentEl.createEl("p", { text: "The Google event will be removed. The task note will stay in your vault." });
						new Setting(modal.contentEl).addButton(button => button.setButtonText("Remove from Google").setWarning().onClick(async () => {
							button.setDisabled(true);
							try {
								await google.removeEventNote(task);
								modal.close();
								new Notice("Google event removed. Task note kept.");
							} catch (error) { new Notice(googleErrorMessage(error)); }
							finally { button.setDisabled(false); }
						}));
						modal.open();
					}));
			} else {
				menu.addItem(option => option.setTitle("Sync in Google").setIcon("calendar-sync")
					.setDisabled(supportsNoteMapping ? !google.canExportEventNote(task) : !google.canSync(task))
					.onClick(async () => {
						try {
							if (supportsNoteMapping) await google.exportEventNote(task);
							else await google.syncTask(task);
							new Notice("Task synced with Google Calendar.");
						} catch (error) { new Notice(googleErrorMessage(error)); }
					}));
			}
		});
	}

	const sessions = plugin.pomodoroSessions;
	if (isTaskNote && sessions) {
		const focus = sessions.active(task.filePath);
		taskItemMenu.addItem(item => item.setTitle(focus ? "Stop focus" : "Start focus").setIcon(focus ? "square" : "play").onClick(async () => {
			if (focus) await focus.stop();
			else await sessions.startTask(task.filePath);
		}));
		if (focus) {
			const running = focus.state.runningSince !== undefined;
			taskItemMenu.addItem(item => item.setTitle(running ? "Pause focus" : "Resume focus").setIcon(running ? "pause" : "play").onClick(() => running ? focus.pause() : focus.resume()));
		}
		taskItemMenu.addItem(item => item.setTitle("Open in Pomodoro").setIcon("timer").onClick(() => plugin.openPomodoro(task.filePath)));
		taskItemMenu.addSeparator();
	}

	taskItemMenu.addItem((item) => {
		item.setTitle(t("properties"));
		item.setIsLabel(true);
	});
	taskItemMenu.addItem((item) => {
		item.setIcon("info");
		item.setTitle(t("status"));
		const statusMenu = item.setSubmenu();

		const statusOptions = getCustomStatusOptionsForDropdown(
			plugin.settings.data.customStatuses,
			{ mode: 'flat' } // Context menus don't support optgroups, use flat
		);

		// Handle both output types for future-proofing
		const options = statusOptions.type === 'flat'
			? statusOptions.options
			: statusOptions.groups.flatMap(group => group.options);

		options.forEach((status) => {
			statusMenu.addItem((item) => {
				// Render status with markdown formatting
				void MarkdownUIRenderer.safeRender(
					plugin.app,
					`- [${status.value}] ${status.label}`,
					item.titleEl,
					'',
					null
				);

				item.onClick(() => {
					void updateTaskItemStatus(plugin, task, task, status.value);
				});
			});
		});
	});

	// Priority submenu
	taskItemMenu.addItem((item) => {
		item.setIcon("flag");
		item.setTitle(t("priority"));
		const priMenu = item.setSubmenu();
		const priorityOptions = getPriorityOptionsForDropdown(plugin.settings.data.customPriorities);
		priorityOptions.forEach((p) => {
			priMenu.addItem((it) => {
				it.setTitle(p.text);
				it.onClick(() => updateTaskItemPriority(plugin, task, task, p.value));
			});
		});
	});

	// Default and Custom date type properties
	const menuExcludedProperties = new Set<string>([
		DEFAULT_TASK_CACHE_KEYS.CreatedDate,
		DEFAULT_TASK_CACHE_KEYS.CompletedDate,
		DEFAULT_TASK_CACHE_KEYS.CancelledDate
	]);
	plugin.settings.data.taskProperties
		.filter((property) => !menuExcludedProperties.has(property.key))
		.filter((property) => property.type === PropertyTypeConfig.date || property.type === PropertyTypeConfig.dateTime)
		.sort((first, second) => first.rank - second.rank)
		.forEach((property) => {
			taskItemMenu.addItem((item) => {
				item.setTitle(property.name || property.key);
				if (property.icon) {
					item.setIcon(property.icon);
					if (property.color) {
						item.titleEl.parentElement
							?.querySelector<HTMLElement>(".menu-item-icon")
							?.style.setProperty("color", property.color);
					}
				}
				item.onClick(() => {
					void openDateInputModal(plugin, property.name, (newDate: string) => {
						updateTaskItemDate(plugin, task, task, property.key, newDate);
					},
						task[property.key] === undefined
							? ""
							: formatDateStringAsPerSettings(
								task[property.key] as number ?? "",
								globalSettings.dateFormat,
							),
					)
				});
			});
		});

	taskItemMenu.addSeparator();

	taskItemMenu.addItem((item) => {
		item.setTitle(t("task-actions"));
		item.setIsLabel(true);
	});
	taskItemMenu.addItem((item) => {
		item.setIcon("copy");
		item.setTitle(t("copy-task-title"));
		item.onClick(async () => {
			try {
				const clipboard = anchor.ownerDocument.defaultView?.navigator.clipboard ?? navigator.clipboard;
				await clipboard.writeText(
					cleanTaskTitleLegacy(
						task,
						globalSettings.usePipeToSeparateProperties,
						globalSettings,
					),
				);
				new Notice(t("copy-task-title-successful"));
			} catch (error) {
				bugReporterManagerInsatance.addToLogs(
					125,
					String(error),
					"TaskContextMenu.ts/showTaskContextMenu/copy-task-title",
				);
				new Notice(t("copy-task-title-unsuccessful"));
			}
		});
	});
	taskItemMenu.addItem((item) => {
		item.setIcon("square-pen");
		item.setTitle(t("open-task-editor"));
		item.onClick(() => {
			handleEditTask(plugin, task, EditButtonMode.Modal);
		});
	});

	if (!Platform.isMobile) {
		taskItemMenu.addItem((item) => {
			item.setIcon("square-pen");
			item.setTitle(t("open-task-editor-in"));
			const taskEditorMenu = item.setSubmenu();
			taskEditorMenu.addItem((subItem) => {
				subItem.setIcon("columns-2");
				subItem.setTitle(t("right-split"));
				subItem.onClick(() => handleEditTask(plugin, task, EditButtonMode.ViewInSplitTab));
			});

			taskEditorMenu.addItem((subItem) => {
				subItem.setIcon("picture-in-picture-2");
				subItem.setTitle(t("new-window"));
				subItem.onClick(() => handleEditTask(plugin, task, EditButtonMode.ViewInWindow));
			});
		});
	}

	taskItemMenu.addSeparator();

	taskItemMenu.addItem((item) => {
		item.setTitle(t("note-actions"));
		item.setIsLabel(true);
	});

	taskItemMenu.addItem((item) => {
		item.setIcon("file-input");
		item.setTitle(t("open-note"));
		item.onClick(() => {
			handleEditTask(plugin, task, EditButtonMode.NoteInTab)
		});
	});

	if (!Platform.isMobile) {
		taskItemMenu.addItem((item) => {
			item.setIcon("columns-2");
			item.setTitle(t("open-note-to-right"));
			item.onClick(() => {
				handleEditTask(plugin, task, EditButtonMode.NoteInSplit)
			});
		});
	}

	// Note actions submenu
	taskItemMenu.addItem((item) => {
		item.setIcon("file-text");
		item.setTitle(t("more-note-actions"));

		const submenu = item.setSubmenu();

		// Get the file for the task
		const file = plugin.app.vault.getAbstractFileByPath(task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
		if (file instanceof TFile) {
			// Try to populate with Obsidian's native file menu
			try {
				// Trigger the file-menu event to populate with default actions
				plugin.app.workspace.trigger("file-menu", submenu, file, "file-explorer");
			} catch (error) {
				bugReporterManagerInsatance.addToLogs(
					125,
					String(error),
					"TaskContextMenu.ts/showTaskContextMenu/more-note-actions",
				);
				console.debug("Native file menu not available, using fallback");
			}

			// Add common file actions (these will either supplement or replace the native menu)
			submenu.addItem((subItem: MenuItem) => {
				subItem.setIcon("pencil");
				subItem.setTitle(t("rename-note"));
				subItem.onClick(() => {
					try {
						// Modal-based rename
						const currentName = file.basename;
						void showTextInputModal(plugin.app, {
							title: t("rename-note"),
							placeholder: t("rename-note-placeholder"),
							initialValue: currentName,
						}).then((newName: string | null) => {
							if (newName && newName.trim() !== "" && newName !== currentName) {
								// Ensure the new name has the correct extension
								const extension = file.extension;
								const finalName = newName.endsWith(`.${extension}`)
									? newName
									: `${newName}.${extension}`;

								// Construct the new path
								const newPath = file.parent
									? `${file.parent.path}/${finalName}`
									: finalName;

								// Rename the file
								void plugin.app.vault.rename(file, newPath);
								new Notice("File renamed successfully.");
							}
						})

					} catch (error) {
						new Notice("There was an error while renaming the file.");
						bugReporterManagerInsatance.addToLogs(
							125,
							String(error),
							"TaskContextMenu.ts/showTaskContextMenu/renaming",
						);
					}
				});
			});

			submenu.addItem((subItem: MenuItem) => {
				subItem.setIcon("trash");
				subItem.setTitle(t("delete-note"));
				subItem.onClick(() => {
					void plugin.app.fileManager.trashFile(file).then(() => {
						new Notice("File deleted successfully. Moved to system trash.");
					}).catch((error) => {
						bugReporterManagerInsatance.addToLogs(
							125,
							String(error),
							"TaskContextMenu.ts/showTaskContextMenu/renaming/trashFile",
						);
					})
				});
			});
		}
	});

	if (event.clientX || event.clientY) taskItemMenu.showAtMouseEvent(event.nativeEvent);
	else {
		const rect = anchor.getBoundingClientRect();
		taskItemMenu.showAtPosition({ x: rect.left, y: rect.bottom }, anchor.ownerDocument);
	}
}
