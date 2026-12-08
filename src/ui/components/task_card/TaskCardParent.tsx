// Shared task-card component.

import { FaEdit, FaTrash } from 'react-icons/fa';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Component, Notice, Platform, Menu, TFile, MenuItem, setIcon } from 'obsidian';
import { ChevronDown, EllipsisVertical, Grip } from 'lucide-react';
import { isToday, isBefore, isAfter, startOfDay, compareAsc } from 'date-fns';
import { DEFAULT_DATE_FORMAT } from '../../../interfaces/Constants.js';
import { DEFAULT_TASK_CACHE_KEYS, TagColorType, EditButtonMode, UniversalDateOptions, PropertyTypeConfig, viewTypeNames, colTypeNames, taskCardStyleNames, getAllUIVisibleTaskProperties } from '../../../interfaces/Enums.js';
import type { globalSettingsData } from '../../../interfaces/GlobalSettings.js';
import { UpdateTaskEventData, taskItem } from '../../../interfaces/TaskItem.js';
import { bugReporterManagerInsatance } from '../../../core/managers/BugReporter.js';
import { currentDragDataPayload, dragDropTasksManagerInsatance } from '../../../core/managers/DragDropTasksManager.js';
import { DateTimePickerModal } from '../../modals/date_time_picker/DateTimePickerModal.js';
import { showTextInputModal } from '../../modals/TextInputModal.js';
import { TaskRegularExpressions, TASKS_PLUGIN_DEFAULT_SYMBOLS } from '../../../utils/regular_expressions/TasksPluginRegularExpr.js';
import { eventEmitter } from '../../../services/EventEmitter.js';
import { hookMarkdownLinkMouseEventHandlers, markdownButtonHoverPreviewEvent } from '../../../services/MarkdownHoverPreview.js';
import { MarkdownUIRenderer } from '../../../services/MarkdownUIRenderer.js';
import { openDateInputModal } from '../../modals/OpenModals.js';
import { compareTwoTags, matchTagsWithWildcards, verifySubtasksAndBlockedByTasksAreComplete } from '../../../core/algorithms/ScanningFilterer.js';
import { isTaskCompleted, isTaskLine, extractCheckboxSymbol, checkboxStateSwitcher, getObsidianIndentationSetting } from '../../../utils/CheckBoxUtils.js';
import { formatDateStringAsPerSettings, formatDateTimeAsPerSettings, getLocalDateFromDateOnlyEpoch, getUniversalDateFromTask } from '../../../utils/DateTimeCalculations.js';
import { getAllTaskTags, getCustomStatusOptionsForDropdown, getPriorityOptionsForDropdown, getStatusNameFromStatusSymbol, normalizeTaskItem } from '../../../utils/TaskItemUtils.js';
import { cleanTaskTitleLegacy, dedentTaskBodyLines, isTaskTitleWithoutText } from '../../../utils/task_line/TaskContentFormatter.js';
import { handleCheckboxChange, handleDeleteTask, handleSubTasksChange } from '../../../utils/task_line/TaskLineEventHandlers.js';
import { handleTaskNoteStatusChange, handleTaskNoteBodyChange } from '../../../utils/task_note/TaskNoteEventHandlers.js';
import { isTaskNotePresentInTags } from '../../../utils/task_note/TaskNoteUtils.js';
import { updateRGBAOpacity } from '../../../utils/UIHelpers.js';
import { handleEditTask, updateTaskItemStatus, updateTaskItemPriority, updateTaskItemDate, updateTaskItemReminder } from '../../../utils/UserTaskEvents.js';
import { t } from '../../../utils/lang/helper.js';
import type { TaskCardProps } from './index.js';
import { renderBasesStyleFooter, renderBasesStyleHeader } from './BasesStyle.js';
import { renderEmojiStyleFooter, renderEmojiStyleHeader } from './EmojiStyle.js';
import { renderIconStyleFooter, renderIconStyleHeader } from './IconStyle.js';
import type { TaskCardHeaderOptions } from './TaskCardHeader.js';
import { normalizeTaskIconValue } from '../../modals/icon_picker/index.js';
import { TASK_PROPERTIES_TO_ICON_MAPPING } from '../../../interfaces/Icons.js';

/**
 * Whether the description section of a task should start expanded on the board.
 * A task whose title is empty or only a time is meaningless without its body,
 * hence such descriptions are expanded by default to avoid showing only the time.
 * 
 * @deprecated - This functionality was implemented which I dont remember now. 
 * This function calls the {@linkcleanTaskTitleLegacy} which is very expensive 
 * function. Hence, for now disabling this functionality. A better approach is 
 * required to implement this functionality. Or user can simply toggle the description 
 * section to be enabled all the time.
 * 
 * @param task - The task item to check.
 * @returns True when the task has description lines and no meaningful title.
 */
const shouldExpandTaskDescription = (
	task: taskItem,
	usePipeSymboltoSeparate: boolean,
	globalSettings: globalSettingsData,
): boolean => {
	const hasDescriptionLines = task[DEFAULT_TASK_CACHE_KEYS.Body]?.some(
		(line) => line.trim() !== "" && !isTaskLine(line),
	);
	return (
		!!hasDescriptionLines &&
		isTaskTitleWithoutText(
			task,
			usePipeSymboltoSeparate,
			globalSettings,
		)
	);
};


const noFocusSubscription = () => () => { };

function TaskFocusProgress({ plugin, path }: { plugin: TaskCardProps["plugin"]; path: string }) {
	const sessions = plugin.pomodoroSessions;
	const snapshot = () => {
		const manager = sessions?.active(path);
		if (!manager) return "";
		const remaining = manager.remaining();
		const minutes = Math.ceil(remaining / 60);
		return `${minutes}:${manager.state.duration}:${manager.state.runningSince === undefined}:${remaining < 0}`;
	};
	const value = useSyncExternalStore(sessions?.subscribe ?? noFocusSubscription, snapshot);
	if (!value) return null;
	const [minutes, duration, paused, overtime] = value.split(":");
	const progress = overtime === "true" ? 100 : Math.max(0, Math.min(100, (1 - Number(minutes) * 60 / Number(duration)) * 100));
	return <div className={`tb-pomodoro-circle is-rectangle tb-task-focus ${paused === "true" ? "paused" : ""}`} style={{ "--progress": progress } as React.CSSProperties}>
		<span>{overtime === "true" ? `+ ${Math.abs(Number(minutes))} min` : `${minutes} min left`}{paused === "true" ? " · Paused" : ""}</span>
	</div>;
}

const TaskCardParent: React.FC<TaskCardProps> = (props) => {
	const {
		dataAttributeIndex,
		plugin,
		parentComponent,
		activeBoardID,
		activeViewIndex,
		activeViewType,
		propertiesVisibleInUI,
		kanbanViewData,
		columnIndex,
		swimlaneData,
	} = props;
	const task = normalizeTaskItem(props.task);
	const globalSettings = plugin.settings.data;
	const taskNoteIdentifierTag = plugin.settings.data.taskNoteIdentifierTag;
	const isTaskNote = isTaskNotePresentInTags(taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags]);
	const isThistaskCompleted = isTaskNote ? isTaskCompleted(task[DEFAULT_TASK_CACHE_KEYS.Status], true, plugin.settings) : isTaskCompleted(task[DEFAULT_TASK_CACHE_KEYS.Title], false, plugin.settings)
	const columnData = columnIndex !== undefined && kanbanViewData ? kanbanViewData.columns[columnIndex - 1] : undefined;
	const propertiesVisibleInUIsafe = propertiesVisibleInUI ?? getAllUIVisibleTaskProperties(globalSettings.taskProperties);
	const showDescriptionSection = propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.Description);

	const [isChecked, setIsChecked] = useState(isThistaskCompleted);
	const [cardLoadingAnimation, setCardLoadingAnimation] = useState(false);
	const [showSubtasks, setShowSubtasks] = useState(propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.SubTasks));
	useEffect(() => {
		if (propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.SubTasks)) {
			setShowSubtasks(true);
		} else {
			setShowSubtasks(false);
		}
	}, [propertiesVisibleInUIsafe]);

	const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(
		// () => !showDescriptionSection && shouldExpandTaskDescription(task),
		showDescriptionSection
	);
	useEffect(() => {
		if (showDescriptionSection) {
			setIsDescriptionExpanded(false);
			return;
		}
		// if (shouldExpandTaskDescription(task, globalSettings.usePipeToSeparateProperties)) setIsDescriptionExpanded(true);
	}, [task[DEFAULT_TASK_CACHE_KEYS.ID], task[DEFAULT_TASK_CACHE_KEYS.Title], task[DEFAULT_TASK_CACHE_KEYS.Body]?.join("\n"), showDescriptionSection]);

	const [universalDate, setUniversalDate] = useState(() => getUniversalDateFromTask(task, globalSettings.universalDate));
	useEffect(() => {
		setUniversalDate(getUniversalDateFromTask(task, globalSettings.universalDate));
	}, [task]);


	// const handleTaskInteraction = useCallback(
	// 	(task: taskItem, type: string) => {
	// 		if (type === "edit") handleEditTask(plugin, task);
	// 		else if (type === "delete") handleDeleteTask(plugin, task);
	// 		else if (type === "checkbox") handleCheckboxChange(plugin, task);
	// 	},
	// 	[handleEditTask, handleDeleteTask, handleCheckboxChange, plugin]
	// );
	const taskIdKey = task[DEFAULT_TASK_CACHE_KEYS.ID]; // for rendering unique title

	// const componentRef = useRef<Component | null>(null);
	// useEffect(() => {
	// 	// Initialize TaskBoardView Component on mount
	// 	componentRef.current = plugin.view;
	// }, []);

	// Ref to access the DOM element of the task item
	const taskItemRef = useRef<HTMLDivElement>(null);

	// ========================================
	// COMPONENT-LOCAL REFS FOR DESCRIPTION
	// ========================================
	const taskTitleRendererRef = useRef<HTMLDivElement | null>(null);
	const subtaskTextRefs = useRef<Map<string, HTMLDivElement>>(new Map());
	const descriptionRef = useRef<HTMLDivElement | null>(null);
	// const descriptionContentRefExpanded = useRef<HTMLDivElement | null>(null);
	// const descriptionContentRefCollapsed = useRef<HTMLDivElement | null>(null);
	const taskItemBodyDescriptionRef = useRef<{ [key: string]: HTMLDivElement | null }>({});

	// useEffect(() => {
	// 	if (taskTitleRendererRef.current && componentRef.current) {
	// 		const titleElement = taskTitleRendererRef.current[taskIdKey];

	// 		console.log("Task titleElement :", titleElement, "\nTask title content :", task.title);

	// 		if (titleElement && task.title !== "") {
	// 			let cleanedTitle = cleanTaskTitleLegacy(task);
	// 			// NOTE : This search method is not working smoothly, hence using the first approach in file TaskBoardViewContainer.tsx
	// 			// const searchQuery = plugin.settings.data.searchQuery || '';
	// 			// if (searchQuery) {
	// 			// 	const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// 			// 	const regex = new RegExp(`(${escapedQuery})`, "gi");
	// 			// 	cleanedTitle = searchQuery ? cleanedTitle.replace(regex, `<mark style="background: #FFF3A3A6;">$1</mark>`) : cleanedTitle;
	// 			// }

	// 			titleElement.empty();
	// 			// Call the MarkdownUIRenderer to render the description
	// 			console.log("Obsidian Renderer : Will render following task : ", cleanedTitle);
	// MarkdownUIRenderer.strictRender(
	// 	plugin.app,
	// 	cleanedTitle,
	// 	titleElement,
	// 	task.filePath,
	// 	componentRef.current
	// );

	// hookMarkdownLinkMouseEventHandlers(plugin.app, plugin, titleElement, task.filePath, task.filePath);
	// 		}
	// 	}
	// }, [task.title, task.filePath]);

	// ========================================
	// MAIN TITLE RENDERING WITH STABLE useEffect
	// ========================================
	useEffect(() => {
		const el = taskTitleRendererRef.current;
		// if (!el || !componentRef.current) return;
		if (!el) return;

		try {
			if (task[DEFAULT_TASK_CACHE_KEYS.Title] === "") return;

			const cleanedTitle = isTaskNote
				? task[DEFAULT_TASK_CACHE_KEYS.Title]
				: cleanTaskTitleLegacy(
					task,
					globalSettings.usePipeToSeparateProperties,
					globalSettings,
				);

			void MarkdownUIRenderer.strictRender(
				plugin.app,
				cleanedTitle,
				el,
				task[DEFAULT_TASK_CACHE_KEYS.FilePath],
				parentComponent
			);

			hookMarkdownLinkMouseEventHandlers(plugin.app, plugin, el, task[DEFAULT_TASK_CACHE_KEYS.FilePath], task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
		} catch (err) {
			bugReporterManagerInsatance.addToLogs(
				122,
				String(err),
				"TaskCardParent.tsx/Main title rendering useEffect",
			);
		}
	}, [task[DEFAULT_TASK_CACHE_KEYS.ID], task[DEFAULT_TASK_CACHE_KEYS.Title], task[DEFAULT_TASK_CACHE_KEYS.FilePath]]);

	// useEffect(() => {
	// 	const allSubTasks = task.body.filter(line => isTaskLine(line.trim()));
	// 	// Render subtasks after componentRef is initialized
	// 	allSubTasks.forEach((subtaskText, index) => {
	// 		const uniqueKey = `${task.id}-${index}`;
	// 		const element = subtaskTextRefs.current[uniqueKey];
	// 		const match = subtaskText.match(TaskRegularExpressions.taskRegex);
	// let strippedSubtaskText = match ? match?.length >= 5 ? match[4].trim() : subtaskText.trim() : subtaskText.trim();

	// 		if (element && strippedSubtaskText !== "") {
	// 			// console.log("renderSubTasks : This useEffect should only run when subTask updates | Calling rendered with:\n", subtaskText);
	// 			element.empty(); // Clear previous content

	// 			// NOTE : This search method is not working smoothly, hence using the first approach in file TaskBoardViewContainer.tsx
	// 			// const searchQuery = plugin.settings.data.searchQuery || '';
	// 			// if (searchQuery) {
	// 			// 	const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// 			// 	const regex = new RegExp(`(${escapedQuery})`, "gi");
	// 			// 	strippedSubtaskText = searchQuery ? strippedSubtaskText.replace(regex, `<mark style="background: #FFF3A3A6;">$1</mark>`) : strippedSubtaskText;
	// 			// }

	// MarkdownUIRenderer.safeRender(
	// 	plugin.app,
	// 	strippedSubtaskText,
	// 	element,
	// 	task.filePath,
	// 	componentRef.current
	// );

	// 			hookMarkdownLinkMouseEventHandlers(plugin.app, plugin, element, task.filePath, task.filePath);
	// 		}
	// 	});
	// }, [task.body, task.filePath]);

	// ========================================
	// SUBTASKS RENDERING WITH STABLE useEffect
	// ========================================
	useEffect(() => {
		// if (!componentRef.current) return;

		const allSubTasks = task[DEFAULT_TASK_CACHE_KEYS.Body].filter(line => isTaskLine(line.trim()));
		for (const [index, subtaskText] of allSubTasks.entries()) {

			const uniqueKey = `${task[DEFAULT_TASK_CACHE_KEYS.ID]}-${index}`;
			const element = subtaskTextRefs.current.get(uniqueKey);
			if (!element) continue;

			try {
				const match = subtaskText.match(TaskRegularExpressions.taskRegex);
				let strippedSubtaskText = match ? match?.length >= 5 ? match[4].trim() : subtaskText.trim() : subtaskText.trim();
				void MarkdownUIRenderer.safeRender(
					plugin.app,
					strippedSubtaskText,
					element,
					task[DEFAULT_TASK_CACHE_KEYS.FilePath],
					parentComponent
				);

				hookMarkdownLinkMouseEventHandlers(plugin.app, plugin, element, task[DEFAULT_TASK_CACHE_KEYS.FilePath], task[DEFAULT_TASK_CACHE_KEYS.FilePath]);

			} catch (err) {
				bugReporterManagerInsatance.addToLogs(
					123,
					String(err),
					"TaskCardParent.tsx/Sub-tasks rendering useEffect",
				);
			}
		}
	}, [task[DEFAULT_TASK_CACHE_KEYS.ID], task[DEFAULT_TASK_CACHE_KEYS.Body], task[DEFAULT_TASK_CACHE_KEYS.FilePath]]);


	// ========================================
	// DESCRIPTION RENDERING WITH STABLE useLayoutEffect
	// ========================================
	useEffect(() => {
		const uniqueKey = `${taskIdKey}-desc`;
		const container = taskItemBodyDescriptionRef.current[uniqueKey];
		// const container =
		// 	showDescriptionSection
		// 		? descriptionContentRefExpanded.current
		// 		: descriptionContentRefCollapsed.current;


		if (!container) return;

		let descriptionContent = dedentTaskBodyLines(
			task[DEFAULT_TASK_CACHE_KEYS.Body]?.filter((line) => !isTaskLine(line)) ?? [],
		).join("\n").trim();

		if (!descriptionContent) {
			container.empty();
			return;
		}

		container.empty();

		void MarkdownUIRenderer.strictRender(
			plugin.app,
			descriptionContent,
			container,
			task[DEFAULT_TASK_CACHE_KEYS.FilePath],
			parentComponent
		);

		hookMarkdownLinkMouseEventHandlers(
			plugin.app,
			plugin,
			container,
			task[DEFAULT_TASK_CACHE_KEYS.FilePath],
			task[DEFAULT_TASK_CACHE_KEYS.FilePath]
		);
	}, [
		task[DEFAULT_TASK_CACHE_KEYS.Body]?.join("\n"),
		showDescriptionSection,
		isDescriptionExpanded
	]);

	// ========================================
	// RENDER DESCRIPTION SECTION (NO MEMO, NO DOM MANIPULATION)
	// ========================================
	const renderDescriptionSection = () => {
		// const uniqueKey = `${taskIdKey}-desc`;
		// const descElement = taskItemBodyDescriptionRef.current[uniqueKey];
		const descriptionContent = dedentTaskBodyLines(
			task[DEFAULT_TASK_CACHE_KEYS.Body] ? task[DEFAULT_TASK_CACHE_KEYS.Body].filter((line) => !isTaskLine(line)) : [],
		)
			.join("\n")
			.trim();

		if (!descriptionContent) return null;

		if (showDescriptionSection) {
			return (
				<div className="taskItemBodyDescriptionSection">
					<div
						className={`taskItemBodyDescription${isDescriptionExpanded ? '' : '-collapsed'}`}
						ref={descriptionRef}
					>
						<div
							className='taskItemBodyDescriptionRenderer'
							ref={(el) => { taskItemBodyDescriptionRef.current[`${task[DEFAULT_TASK_CACHE_KEYS.ID]}-desc`] = el; }}
						/>
					</div>
				</div>
			);
		}
		return null;
	};

	const toggleDescription = () => {
		const status = isDescriptionExpanded;
		setIsDescriptionExpanded((prev) => !prev);

		if (!status) {
			renderDescriptionSection();
			if (descriptionRef.current) {
				descriptionRef.current.style.height = `${descriptionRef.current.scrollHeight}px`;
				descriptionRef.current.toggleClass('tb_opacity_1', true);
			}
		} else {
			if (descriptionRef.current) {
				descriptionRef.current.style.height = `0`;
				descriptionRef.current.toggleClass('tb_opacity_0', true);
			}
			const uniqueKey = `${task[DEFAULT_TASK_CACHE_KEYS.ID]}-desc`;
			const descElement = taskItemBodyDescriptionRef.current[uniqueKey];
			descElement?.empty();
		}
	};

	// const renderDescriptionByDefault = () => {
	// 	if (showDescriptionSection) {
	// 		await renderTaskDescriptionWithObsidianAPI();
	// 		return true;
	// 	} else {
	// 		return false;
	// 	}
	// };

	// ========================================
	// ALL UTIL FUNCTIONS
	// ========================================

	const getColorIndicator = useCallback(() => {
		// Return grey if there's no universal date
		if (universalDate === undefined) {
			return 'grey';
		}

		const universalDateProperty = plugin.vaultScanner.universalDatePropertyConfig;
		// const isDateOnlyProperty =
		// 	universalDateProperty?.type === PropertyTypeConfig.date;

		// const parsedTaskDate = isDateOnlyProperty
		// 	? getLocalDateFromDateOnlyEpoch(universalDate)
		// 	: new Date(universalDate);

		if (Number.isNaN(universalDate)) {
			return 'grey'; // Invalid date, return grey
		}

		// Set to start of day for accurate date comparison
		const taskDateAtStartOfDay = startOfDay(universalDate);
		const today = startOfDay(new Date());

		// Check if the task date is today
		if (isToday(taskDateAtStartOfDay)) {
			// If there's a time component, use it for more detailed color indication
			if (task[DEFAULT_TASK_CACHE_KEYS.Time] && task[DEFAULT_TASK_CACHE_KEYS.Time].trim() !== "") {
				try {
					const [startStr, endStr] = task[DEFAULT_TASK_CACHE_KEYS.Time].includes('-') ? task[DEFAULT_TASK_CACHE_KEYS.Time].split('-') : [task[DEFAULT_TASK_CACHE_KEYS.Time], task[DEFAULT_TASK_CACHE_KEYS.Time]];
					const [startHours, startMinutes] = startStr.includes(':') ?
						startStr.trim().split(':').map(Number) :
						[parseInt(startStr.trim()), 0];
					const [endHours, endMinutes] = endStr.includes(':') ?
						endStr.trim().split(':').map(Number) :
						[parseInt(endStr.trim()), 0];

					const startTime = new Date(today);
					startTime.setHours(startHours, startMinutes, 0, 0);

					const endTime = new Date(today);
					endTime.setHours(endHours, endMinutes, 0, 0);

					const now = new Date();

					if (compareAsc(now, startTime) < 0) {
						// Not started yet
						return 'var(--color-yellow)';
					} else if (compareAsc(now, startTime) >= 0 && compareAsc(now, endTime) <= 0) {
						// In progress
						return 'var(--color-blue)';
					} else if (compareAsc(now, endTime) > 0) {
						// Past due
						return '#f23a3ab8';
					}
				} catch (error) {
					console.warn("[Task board] : Error while fetching correct color for the due indicator bar for tasks scheduled for today : ", error);
					// If time parsing fails, return yellow for "due today"
					return 'var(--color-yellow)';
				}
			} else {
				// Due today but no time info
				return 'var(--color-yellow)';
			}
		} else if (isAfter(taskDateAtStartOfDay, today)) {
			// Due in future
			return 'green';
		} else if (isBefore(taskDateAtStartOfDay, today)) {
			// Past due
			return '#f23a3ab8';
		} else {
			return 'grey'; // No due date or comparison failed
		}
	}, [universalDate, task[DEFAULT_TASK_CACHE_KEYS.Time], plugin.settings.data.dateFormat, globalSettings.universalDate, globalSettings.taskProperties]);

	// Function to get the card background color based on tags
	function getCardBgBasedOnTag(): string | undefined {
		const allTags = getAllTaskTags(task);

		if (globalSettings.tagColorsType === TagColorType.CardBg) {

			const tagColors = plugin.settings.data.tagColors;

			if (!Array.isArray(tagColors) || tagColors.length === 0) {
				return undefined;
			}

			// Prepare a map for faster lookup
			const tagColorMap = new Map(tagColors.map((t) => [t.name.toLowerCase(), t]));

			let highestPriorityTag: { name: string; color: string; priority: number } | undefined = undefined;

			for (const rawTag of allTags) {
				const tagName = rawTag.toLowerCase();
				let tagData = tagColorMap.get(tagName);

				if (!tagData) {
					tagColorMap.forEach((tagColor, tagNameKey, mapValue) => {
						const result = matchTagsWithWildcards(tagNameKey, tagName || '');
						// Return the first match found
						if (result) tagData = tagColor;
					});
				}

				if (tagData) {
					if (
						!highestPriorityTag ||
						(tagData.priority) < (highestPriorityTag.priority)
					) {
						highestPriorityTag = tagData;
					}
				}
			}

			// const getOpacityValue = (color: string): number => {
			// 	const rgbaMatch = color.match(/rgba?\((\d+), (\d+), (\d+)(, (\d+(\.\d+)?))?\)/);
			// 	if (rgbaMatch) {
			// 		const opacity = rgbaMatch[5] ? parseFloat(rgbaMatch[5]) : 1;
			// 		return opacity;
			// 	}
			// 	return 1;
			// };

			// if (highestPriorityTag && getOpacityValue(highestPriorityTag.color) > 0.2) {
			// 	return updateRGBAOpacity(highestPriorityTag.color, 0.2);
			// }

			return highestPriorityTag?.color;
		}

		return undefined;
	}

	// ========================================
	// ALL EVENTS HANDLING
	// ========================================

	useEffect(() => {
		const setCardLoading = (eventData: UpdateTaskEventData) => {
			// console.log("Refreshing the animation of only following ID :", eventData.taskID, "\nWith state :", eventData.state, "\nCurrent task ID :", task.legacyId, taskIdKey, "\nCondition :", eventData.taskID !== taskIdKey);
			if (!eventData || !eventData?.taskID) setCardLoadingAnimation(false);

			// Only update this specific task's loading state
			if (eventData.taskID !== taskIdKey) return;

			setCardLoadingAnimation(eventData.state);
		};
		eventEmitter.on("UPDATE_TASK", setCardLoading);
		return () => eventEmitter.off("UPDATE_TASK", setCardLoading);
	}, [taskIdKey]);

	// Function to handle the main checkbox click
	const handleMainCheckBoxClick = async () => {
		// Prevent repeated clicks while card is loading
		if (cardLoadingAnimation) return;

		setCardLoadingAnimation(true);
		setIsChecked(true);
		// const eventData: UpdateTaskEventData = { taskID: taskIdKey, state: true };
		// eventEmitter.emit("UPDATE_TASK", eventData); // Trigger animation

		const condition = await verifySubtasksAndBlockedByTasksAreComplete(plugin, task);
		if (condition || isThistaskCompleted) {
			// if (isTaskNotePresentInTags(taskNoteIdentifierTag, task.tags)) {
			// 	handleTaskNoteStatusChange(plugin, task);
			// } else {
			// 	handleCheckboxChange(plugin, task);
			// }

			const isTaskNote = isTaskNotePresentInTags(taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags]);

			// The task update functions trigger a re-render, but we should ensure
			// the loading state is reset in case the component instance is reused.
			try {
				// Route to appropriate handler based on task type
				if (isTaskNote) {
					await handleTaskNoteStatusChange(plugin, task);
				} else {
					handleCheckboxChange(plugin, task);
				}
			} catch (error) {
				bugReporterManagerInsatance.addToLogs(
					124,
					String(error),
					"TaskCardParent.tsx/handleMainCheckBoxClick",
				);
			}

			// The component might be unmounted by the time this runs, but this is a safeguard.
			// The event-based system should ideally handle the final state.
			// A short delay can prevent a flicker if the re-render is immediate, hence providing 1 second.
			window.setTimeout(() => {
				setCardLoadingAnimation(false);
				// const isTaskCompletedNow = isTaskNote
				// 	? isTaskCompleted(task.status, true, plugin.settings)
				// 	: isTaskCompleted(task.title, false, plugin.settings);
				// console.log("IsTaskNOte :", isTaskNote, "\nIsTaskCompletedNow : ", isTaskCompletedNow);
				// setIsChecked(isTaskCompletedNow);
			}, 2000);

		} else {
			new Notice(t("complete-blocked-by-tasks-and-subtasks-first"), 5000);
			// Reset loading state immediately because we didn't proceed
			setCardLoadingAnimation(false);
			// const isTaskCompletedNow = isTaskNote
			// 	? isTaskCompleted(task.status, true, plugin.settings)
			// 	: isTaskCompleted(task.title, false, plugin.settings);
			setIsChecked(isThistaskCompleted);
		}
	};

	const handleMainTaskDelete = () => {
		handleDeleteTask(plugin, task, isTaskNotePresentInTags(taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags]));
	}

	// Function to handle the checkbox toggle inside the task body
	const handleSubtaskCheckboxChange = (subTaskLine: string, isCompleted: boolean) => {
		const updatedBody = task[DEFAULT_TASK_CACHE_KEYS.Body].map((line, idx) => {
			if (line === subTaskLine) {
				// Toggle the checkbox status only for the specific line

				const symbol = extractCheckboxSymbol(line);
				const nextStatus = checkboxStateSwitcher(globalSettings.customStatuses, symbol);

				return line.replace(`[${symbol}]`, `[${nextStatus.newSymbol}]`);
			}
			return line;
		});

		// Update the task with the modified body content
		const updatedTask: taskItem = { ...task, body: updatedBody };

		setCardLoadingAnimation(true);

		try {
			if (!isTaskNotePresentInTags(taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags])) {
				// onSubTasksChange(updatedTask); // Notify parent of the change
				handleSubTasksChange(plugin, task, updatedTask);
			} else {
				// If it's a task note, open the note for editing
				void handleTaskNoteBodyChange(plugin, task, updatedTask);
			}
		} finally {
			// The component might be unmounted by the time this runs, but this is a safeguard.
			// The event-based system should ideally handle the final state.
			// A short delay can prevent a flicker if the re-render is immediate, hence providing 1 second.
			window.setTimeout(() => setCardLoadingAnimation(false), 2000);
		}
	};

	const handleMouseEnter = (event: React.MouseEvent) => {
		const element = activeDocument.getElementById('taskItemFooterBtns');
		if (element && event.ctrlKey) {
			markdownButtonHoverPreviewEvent(plugin.app, event, task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
		}
	};

	const onEditButtonClicked = (event: React.MouseEvent) => {
		const settingOption = plugin.settings.data.editButtonAction;
		if (settingOption !== EditButtonMode.NoteInHover) {
			handleEditTask(plugin, task, settingOption);
		} else {
			event.ctrlKey = true;
			markdownButtonHoverPreviewEvent(plugin.app, event, task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
			event.ctrlKey = false;
		}
	}

	const handleDoubleClickOnCard = (event: React.MouseEvent) => {
		const settingOption = plugin.settings.data.cardDoubleClickAction;
		if (settingOption === EditButtonMode.None) return;

		if (settingOption !== EditButtonMode.NoteInHover) {
			handleEditTask(plugin, task, settingOption);
		} else {
			event.ctrlKey = true;
			markdownButtonHoverPreviewEvent(plugin.app, event, task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
			event.ctrlKey = false;
		}
	}

	const handleOpenBlockedByTaskModal = async (event: React.MouseEvent, blockedByTaskId: string) => {
		event.stopPropagation();
		try {
			const blockedByTask = await plugin.vaultScanner.getTaskFromID(blockedByTaskId);
			if (!blockedByTask) {
				bugReporterManagerInsatance.showNotice(5, `Task with ID ${blockedByTaskId} not found in the cache. Please try to search for the task in its source note and try scanning that single note again using the file menu option. If issue still persists after refreshing the board, kindly report this bug to the developer.`, "ERROR : Blocked by task not found in the cache", "TaskCardParent.tsx/handleOpenBlockedByTaskModal");
				return;
			}

			const settingOption = plugin.settings.data.editButtonAction;
			if (settingOption !== EditButtonMode.NoteInHover) {
				handleEditTask(plugin, blockedByTask, settingOption);
			} else {
				event.ctrlKey = true;
				markdownButtonHoverPreviewEvent(plugin.app, event, blockedByTask[DEFAULT_TASK_CACHE_KEYS.FilePath]);
				event.ctrlKey = false;
			}
		} catch (error) {
			bugReporterManagerInsatance.showNotice(6, "Error opening blocked by task", String(error), "TaskCardParent.tsx/handleOpenBlockedByTaskModal");
		}
	}

	const handleMenuButtonClicked = (event: React.MouseEvent) => {
		event.stopPropagation();

		const taskItemMenu = new Menu();
		const sessions = plugin.pomodoroSessions;
		if (isTaskNote && sessions) {
			const focus = sessions.active(task.filePath);
			taskItemMenu.addItem(item => item.setTitle(focus ? "Stop focus" : "Start focus").setIcon(focus ? "square" : "play").onClick(async () => {
				const active = sessions.active(task.filePath);
				if (focus) await focus.stop();
				else if (!active) {
					const manager = sessions.forTask(task.filePath);
					await manager.start(task.filePath);
					sessions.release(manager);
				}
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
			const statusMenu = item.setSubmenu()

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

			// Optional: Add visual separator groups if using grouped mode
			if (statusOptions.type === 'grouped') {
				// Rebuild menu with group separators (requires clearing and re-adding)
				// Note: Obsidian Menu API doesn't natively support optgroups, 
				// so this is a visual workaround using disabled items
			}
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

		// Tags editor modal - TODO : It doesnt make sense to build another modal specifically changing the tags, when the TaskEditorModal can itself do this.
		// taskItemMenu.addItem((item) => {
		// 	item.setTitle(t("tags"));
		// 	item.setIcon("tag");
		// 	item.onClick(() => {
		// 		const modal = new EditTagsModal(plugin, task.tags || [], (newTags: string[]) => {
		// 			updateTaskItemTags(plugin, task, task, newTags.map((tg) => (tg.startsWith('#') ? tg : `#${tg}`)));
		// 		});
		// 		modal.open();
		// 	});
		// });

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

		// taskItemMenu.addItem((it) => {
		// 	it.setIcon(TASK_PROPERTIES_TO_ICON_MAPPING.startDate)
		// 	it.setTitle(t("start-date"));
		// 	it.onClick(() => {
		// 		void openDateInputModal(plugin, t("start"), (newDate: string) => {
		// 			updateTaskItemDate(plugin, task, task, DEFAULT_TASK_CACHE_KEYS.StartDate, newDate);
		// 		},
		// 			task[DEFAULT_TASK_CACHE_KEYS.StartDate] === undefined
		// 				? ""
		// 				: formatDateStringAsPerSettings(
		// 					task[DEFAULT_TASK_CACHE_KEYS.StartDate],
		// 					globalSettings.dateFormat,
		// 				),
		// 		)
		// 	});
		// });
		// taskItemMenu.addItem((it) => {
		// 	it.setIcon("calendar-clock")
		// 	it.setTitle(t("scheduled-date"));
		// 	it.onClick(() => {
		// 		void openDateInputModal(plugin, t("scheduled"), (newDate: string) => {
		// 			updateTaskItemDate(plugin, task, task, DEFAULT_TASK_CACHE_KEYS.ScheduledDate, newDate);
		// 		},
		// 			task[DEFAULT_TASK_CACHE_KEYS.ScheduledDate] === undefined
		// 				? ""
		// 				: formatDateStringAsPerSettings(
		// 					task[DEFAULT_TASK_CACHE_KEYS.ScheduledDate],
		// 					globalSettings.dateFormat,
		// 				),
		// 		)
		// 	});
		// });
		// taskItemMenu.addItem((it) => {
		// 	it.setIcon("calendar")
		// 	it.setTitle(t("due-date"));
		// 	it.onClick(() => {
		// 		void openDateInputModal(plugin, t("due"), (newDate: string) => {
		// 			updateTaskItemDate(plugin, task, task, DEFAULT_TASK_CACHE_KEYS.DueDate, newDate);
		// 		},
		// 			task[DEFAULT_TASK_CACHE_KEYS.DueDate] === undefined
		// 				? ""
		// 				: formatDateStringAsPerSettings(
		// 					task[DEFAULT_TASK_CACHE_KEYS.DueDate],
		// 					globalSettings.dateFormat,
		// 				),
		// 		)
		// 	});
		// });

		// // Reminder item - open prompt for date/time
		// taskItemMenu.addItem((item) => {
		// 	item.setIcon("clock");
		// 	item.setTitle(t("reminder"));
		// 	item.onClick(() => {
		// 		const reminder = task[DEFAULT_TASK_CACHE_KEYS.Reminder];
		// 		const modal = new DateTimePickerModal(
		// 			plugin,
		// 			t("reminder"),
		// 			reminder === undefined
		// 				? ""
		// 				: formatDateTimeAsPerSettings(
		// 					reminder,
		// 					globalSettings.dateTimeFormat,
		// 				),
		// 		);
		// 		modal.onDateTimeSelected = (dateTime) => { // e.g., "2024-01-15T14:30" or "14:30"
		// 			updateTaskItemReminder(plugin, task, task, dateTime);
		// 		};
		// 		modal.open();
		// 	});
		// });

		taskItemMenu.addSeparator();

		taskItemMenu.addItem((item) => {
			item.setTitle(t("task-actions"));
			item.setIsLabel(true);
		});
		taskItemMenu.addItem((item) => {
			item.setIcon("copy");
			item.setTitle(t("copy-task-title"));
			item.onClick(() => {
				try {
					void navigator.clipboard.writeText(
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
						"TaskCardParent.tsx/handleMenuButtonClicked/copy-task-title",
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
						"TaskCardParent.tsx/handleMenuButtonClicked/more-note-actions",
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
								"TaskCardParent.tsx/handleMenuButtonClicked/renaming",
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
								"TaskCardParent.tsx/handleMenuButtonClicked/renaming/trashFile",
							);
						})
					});
				});
			}
		});

		// Use native event if available (React event has nativeEvent property)
		taskItemMenu.showAtMouseEvent(
			(event instanceof MouseEvent ? event : event.nativeEvent)
		);
	}

	// Handlers for drag and drop
	const handleDragStart = useCallback((e: React.DragEvent<HTMLDivElement>) => {
		// prevent column drag from also starting
		e.stopPropagation();

		if (!columnData) {
			e.preventDefault();
			bugReporterManagerInsatance.addToLogs(91, `Column data : undefined`, "TaskCardParent.tsx/handleDragStart");
			return;
		}
		try {
			const el = taskItemRef.current as HTMLDivElement;
			const payload: currentDragDataPayload = {
				task,
				taskIndex: String(dataAttributeIndex),
				sourceColumnData: columnData,
				currentViewIndex: activeViewIndex,
				currentBoardID: activeBoardID,
				swimlaneData: swimlaneData
			};
			// Delegate to manager for standardized behavior (sets current payload and dims element)
			dragDropTasksManagerInsatance.handleDragStartEvent(e.nativeEvent, el, payload);
		} catch (err) {
			// fallback minimal behavior
			// try {
			// 	e.dataTransfer.setData('application/json', JSON.stringify({ task, sourceColumnData: columnData }));
			// 	e.dataTransfer.effectAllowed = 'move';
			// } catch (ex) {/* ignore */ }
			bugReporterManagerInsatance.addToLogs(
				126,
				String(err),
				"TaskCardParent.tsx/handleDragStart",
			);
		}
	}, [task, columnData]);

	const handleDragEnd = useCallback(() => {
		// Clear manager drag payload and any styling on columns/task-items
		dragDropTasksManagerInsatance.clearAllDragStyling();
		dragDropTasksManagerInsatance.clearCurrentDragData();
	}, []);

	// Set up touch event handlers for touch devices
	useEffect(() => {
		const el = taskItemRef.current;
		if (!el || !columnData) return () => { };

		const payload: currentDragDataPayload = {
			task,
			taskIndex: String(dataAttributeIndex),
			sourceColumnData: columnData,
			currentViewIndex: activeViewIndex,
			currentBoardID: activeBoardID,
			swimlaneData: swimlaneData,
		};

		return dragDropTasksManagerInsatance.setupCardTouchHandlers(el, payload);
	}, [
		task,
		dataAttributeIndex,
		columnData,
		activeViewIndex,
		activeBoardID,
		swimlaneData
	]);

	// ========================================
	// ALL RENDERING CODE
	// ========================================

	const renderColoredCustomStatusIcon = () => {
		const customStatus = globalSettings.customStatuses?.find(
			(status) => status.symbol === task[DEFAULT_TASK_CACHE_KEYS.Status],
		);
		const icon = normalizeTaskIconValue(customStatus?.lucideIcon);

		if (!customStatus || (!icon && !cardLoadingAnimation)) return null;

		return (
			<span
				key={cardLoadingAnimation ? "loading" : "status-icon"}
				className="taskItemCustomStatusIcon"
				aria-label={customStatus.name}
				style={{ color: customStatus.color }}
				ref={(element) => {
					if (element && icon && !cardLoadingAnimation) setIcon(element, icon);
				}}
			>
				{cardLoadingAnimation && <span className="taskItemCustomStatusSpinner" aria-hidden="true" />}
			</span>
		);
	};

	const renderHeader = () => {
		const options: TaskCardHeaderOptions = {
			task,
			globalSettings,
			propertiesVisibleInUI: propertiesVisibleInUIsafe,
			activeViewType,
			kanbanViewData,
			columnData,
		};

		return (
			<div
				className="taskItemHeader"
				ref={(header) => {
					if (!header) return;
					try {
						switch (globalSettings.taskCardStyle) {
							case taskCardStyleNames.EMOJI:
								renderEmojiStyleHeader(header, options);
								break;
							case taskCardStyleNames.ICONS:
								renderIconStyleHeader(header, options);
								break;
							default:
								renderBasesStyleHeader(header, options);
						}
					} catch (error) {
						bugReporterManagerInsatance.addToLogs(
							7,
							String(error),
							"TaskCardParent.tsx/renderHeader",
						);
					}
				}}
			/>
		);
	};

	// Render sub-tasks and remaining body separately
	const renderSubTasks = () => {
		try {
			const body = task[DEFAULT_TASK_CACHE_KEYS.Body] ?? [];
			if (body.length === 0) return null;

			const allSubTasks = body.filter(line => TaskRegularExpressions.taskRegex.test(line));
			// console.log("renderSubTasks : allSubTasks :", allSubTasks);
			// if (allSubTasks.length === 0) return null;

			const total = allSubTasks.length;
			const completed = allSubTasks.filter(line => isTaskCompleted(line, false, plugin.settings)).length;

			const showSubTaskSummaryBar = propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.SubTasksMinimized);

			return (
				<>
					{showSubTaskSummaryBar && total > 0 && (
						<div className="subtask-summary-container">
							{/* Progress bar */}
							<div className="subtask-progress-bar-wrapper">
								<div className="subtask-progress-bar-bg">
									<div
										className="subtask-progress-bar-fill"
										style={{
											width: `${(completed / total) * 100}%`,
										}}
									/>
								</div>
								<span className="subtask-progress-count">
									[{completed}/{total}]
								</span>

								{/* Expand/collapse toggle */}
								<span
									className={`subtask-toggle-icon ${showSubtasks ? 'rotated' : ''}`}
									onClick={() => setShowSubtasks((prev) => !prev)}
								>
									<ChevronDown size={18} style={{ verticalAlign: 'middle' }} />
								</span>
							</div>
						</div>
					)}
					<div className={showSubtasks ? 'taskItemBodySubtaskSection-show' : 'taskItemBodySubtaskSection-hide'}>
						{allSubTasks.map((line, index) => {
							// console.log("renderSubTasks : This uses memo, so only run when the subTask state variable updates... | Value of isSubTask :", isSubTask);
							const isSubTaskCompleted = isTaskCompleted(line, false, plugin.settings);

							// Calculate padding based on the number of tabs
							const tabString = getObsidianIndentationSetting(plugin);
							const tabMatch = line.match(new RegExp(`^(${tabString})+`));
							const tabMatchInTitle = task[DEFAULT_TASK_CACHE_KEYS.Title].match(new RegExp(`^(${tabString})+`));
							const titleTabs = tabMatchInTitle && tabMatchInTitle[0] ? tabMatchInTitle[0].length / tabString.length : 0;
							const numTabs = tabMatch && tabMatch[0] ? tabMatch[0].length / tabString.length : 0;
							const numOfTabs = isTaskNote ? numTabs + 1 : numTabs;
							const paddingLeft = numOfTabs > 1 ? `${(numOfTabs - titleTabs - 1) * 15}px` : '0px';

							// Create a unique key for this subtask based on task.id and index
							const uniqueKey = `${task[DEFAULT_TASK_CACHE_KEYS.ID]}-${index}`;

							return (
								<div
									className="taskItemBodySubtaskItem"
									key={uniqueKey}
									style={{ paddingInlineStart: paddingLeft }}
									id={uniqueKey} // Assign a unique ID for each subtask element
								>
									<input
										type="checkbox"
										className="taskItemBodySubtaskItemCheckbox"
										checked={isSubTaskCompleted}
										onChange={() => handleSubtaskCheckboxChange(line, isSubTaskCompleted)}
										onDoubleClick={(e) => {
											e.preventDefault();
										}}
									/>
									{/* Render each subtask separately */}
									<div
										className={isSubTaskCompleted ? `subtaskTextRenderer subtaskTextRenderer-checked` : `subtaskTextRenderer`}
										ref={(el) => {
											if (el) {
												subtaskTextRefs.current.set(uniqueKey, el);
											} else {
												subtaskTextRefs.current.delete(uniqueKey);
											}
										}}
									/>
								</div>
							);
						})}
					</div>
				</>
			);

		} catch (error) {
			bugReporterManagerInsatance.addToLogs(8, error as string, "TaskCardParent.tsx/renderSubTasks");
			return null;
		}
	};

	// Render Footer based on the settings
	const renderFooter = () => {
		try {
			const component = { parentComponent, cardLoadingAnimation, propertiesVisibleInUI: propertiesVisibleInUIsafe };
			switch (globalSettings.taskCardStyle) {
				case taskCardStyleNames.EMOJI:
					return renderEmojiStyleFooter(component, task, globalSettings);
				case taskCardStyleNames.ICONS:
					return renderIconStyleFooter(component, task, globalSettings);
				default:
					return renderBasesStyleFooter(component, task, globalSettings);
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(9, error as string, "TaskCardParent.tsx/renderFooter");
			return null;
		}
	};

	// State to hold blocked by tasks data
	const [blockedByTasksData, setBlockedByTasksData] = useState<Record<string, taskItem | undefined>>({});

	// Effect to load blocked by tasks asynchronously
	useEffect(() => {
		if (task?.[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks] && task[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks].length > 0) {
			const loadBlockedByTasks = () => {
				const blockedByTasksMap: Record<string, taskItem | undefined> = {};
				void Promise.all((task?.[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks] ?? []).map(async (dependsOnId) => {
					const blockedByTask = await plugin.vaultScanner.getTaskFromID(dependsOnId);
					blockedByTasksMap[dependsOnId] = blockedByTask;
				}));
				setBlockedByTasksData(blockedByTasksMap);
			};
			void loadBlockedByTasks();
		} else {
			setBlockedByTasksData({});
		}
	}, [task[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks]]);

	const renderBlockedByTasks = () => {
		try {
			// Render only if the last viewed history is Kanban and there are blocked by tasks
			if (activeViewType === viewTypeNames.kanban && task?.[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks] && task[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks].length > 0) {
				return (
					<div className="taskItemChildTasksSection">
						{/* Placeholder for future blocked by tasks rendering */}
						<div className="taskItemChildTasks">
							{task?.[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks] && task?.[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks].map((dependsOnId) => {
								const blockedByTask = blockedByTasksData[dependsOnId];
								if (!blockedByTask) return null; // Skip if blocked by task not found in cache

								const isThisATaskNote = isTaskNotePresentInTags(taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags]);
								// Render each blocked by task with a link to open it in the modal
								const isBlockedByTaskCompleted = isThisATaskNote ? isTaskCompleted(blockedByTask[DEFAULT_TASK_CACHE_KEYS.Status], true, plugin.settings) : isTaskCompleted(blockedByTask[DEFAULT_TASK_CACHE_KEYS.Status], false, plugin.settings);
								const depTaskTitle = blockedByTask[DEFAULT_TASK_CACHE_KEYS.Title] || `There was an error fetching the task with ID: ${dependsOnId}`;

								// Simple version just showing the ID and a symbol
								return (
									<div key={`${task[DEFAULT_TASK_CACHE_KEYS.ID]}-dep-${dependsOnId}`} className="taskItemChildTask">
										<div className='taskItemChildTaskContent' onClick={(event) => void handleOpenBlockedByTaskModal(event, dependsOnId)}>
											<span className='taskItemChildTaskSymbol' role="img" aria-label={t("blocked-by-task")}>{isBlockedByTaskCompleted ? TASKS_PLUGIN_DEFAULT_SYMBOLS.dependsOnCompletedSymbol : TASKS_PLUGIN_DEFAULT_SYMBOLS.dependsOnSymbol}</span>
											<span
												className={`taskItemChildTaskTitleText${isBlockedByTaskCompleted ? '-completed' : ''}`}
												aria-label={depTaskTitle.slice(6)}
											>
												{cleanTaskTitleLegacy(
													blockedByTask,
													globalSettings.usePipeToSeparateProperties,
													globalSettings,
												)}
											</span></div>
									</div>
								)
							})}
						</div>
					</div >);
			} else {
				return null;
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(10, error as string, "TaskCardParent.tsx/renderBlockedByTasks");
			return null;
		}
	};

	// Memoize the render functions to prevent unnecessary re-renders
	const memoizedRenderHeader = useMemo(() => renderHeader(), [propertiesVisibleInUIsafe, task, globalSettings.taskCardStyle, globalSettings.taskProperties, globalSettings.tagColors, globalSettings.tagColorsType, activeViewType, kanbanViewData, columnData]);
	const memoizedRenderSubTasks = useMemo(() => renderSubTasks(), [propertiesVisibleInUIsafe, task[DEFAULT_TASK_CACHE_KEYS.Body], showSubtasks]);
	const memoizedRenderBlockedByTasks = useMemo(() => renderBlockedByTasks(), [task[DEFAULT_TASK_CACHE_KEYS.BlockedByTasks], blockedByTasksData]);
	// const memoizedRenderFooter = useMemo(() => renderFooter(), [plugin.settings.data.showFooter, task.completed, universalDate, task.time]);

	const isCardDraggable = (Platform.isDesktopApp || dragDropTasksManagerInsatance.shouldEnableTouchDrag()) && activeViewType === viewTypeNames.kanban;

	// ========================================
	// RETURN STATEMENT
	// ========================================
	return (
		<div className='taskItemContainer'>
			<div
				ref={taskItemRef}
				className={`taskItem ${isThistaskCompleted ? 'completed' : ''}`}
				key={taskIdKey}
				style={{ backgroundColor: getCardBgBasedOnTag() }}
				onDoubleClick={handleDoubleClickOnCard}
				onContextMenu={handleMenuButtonClicked}
				draggable={isCardDraggable}
				onDragStart={handleDragStart}
				onDragEnd={handleDragEnd}
			>
				<div className="colorIndicator" style={{ backgroundColor: getColorIndicator() }} />
				<div className="taskItemMainContent">

					{memoizedRenderHeader}

					{/* Task Content */}
					<div className="taskItemMainBody">
						<div className="taskItemMainBodyTitleNsubTasks">
							{propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.Checkbox) && (
								<input
									id={`${task[DEFAULT_TASK_CACHE_KEYS.ID]}-checkbox`}
									type="checkbox"
									checked={task[DEFAULT_TASK_CACHE_KEYS.Status] === " " ? false : true}
									className={`taskItemCheckbox${cardLoadingAnimation ? '-checked' : ''}`}
									data-task={cardLoadingAnimation ? 'x' : task[DEFAULT_TASK_CACHE_KEYS.Status]}
									dir='auto'
									onChange={() => handleMainCheckBoxClick}
									onClick={(e) => {
										if (cardLoadingAnimation) {
											e.preventDefault();
										}
									}}
									onDoubleClick={(e) => {
										e.preventDefault();
										e.stopPropagation();
									}}
									disabled={cardLoadingAnimation}
									aria-disabled={cardLoadingAnimation}
									aria-busy={cardLoadingAnimation}
									readOnly={cardLoadingAnimation}
								/>
							)}
							{propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.CheckboxIcon) && (
								<div
									id={`${task[DEFAULT_TASK_CACHE_KEYS.ID]}-checkbox`}
									className="taskItemCheckboxIcon"
									onClick={() => handleMainCheckBoxClick()}
									data-busy={cardLoadingAnimation}
									onDoubleClick={(e) => {
										e.preventDefault();
										e.stopPropagation();
									}}
									aria-disabled={cardLoadingAnimation}
									aria-busy={cardLoadingAnimation}
									aria-label={t("toggle-task-status")}
								>
									{renderColoredCustomStatusIcon()}
								</div>
							)}
							<div className="taskItemBodyContent">
								<div className="taskItemTitle" ref={taskTitleRendererRef} />

								{/* Sub-tasks section */}
								{(propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.SubTasks) || propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.SubTasksMinimized)) && (
									<div className="taskItemSubTasksSection">
										{memoizedRenderSubTasks}
									</div>
								)}
							</div>
						</div>

						{showDescriptionSection && (
							<div className='taskItemMainBodyDescriptionSectionVisible'>
								{renderDescriptionSection()}
							</div>
						)}
						{propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.DescriptionMinimized) && (
							<div className="taskItemMainBodyDescription">
								{task[DEFAULT_TASK_CACHE_KEYS.Body].some((line) => line.trim() !== "" && !isTaskLine(line)) && (
									<div
										className='taskItemMainBodyDescriptionSectionToggler'
										onClick={toggleDescription}
									>
										{isDescriptionExpanded ? t("hide-description") : t("show-description")}
									</div>
								)}
								{/* Expandable section */}
								<div className='taskItemMainBodyDescriptionSection'>
									<div
										className={`taskItemBodyDescription${isDescriptionExpanded ? '-expanded' : ''}`}
										ref={descriptionRef}
									>
										<div
											className="taskItemBodyDescriptionRenderer"
											ref={(el) => {
												if (el) {
													const uniqueKey = `${task[DEFAULT_TASK_CACHE_KEYS.ID]}-desc`;
													taskItemBodyDescriptionRef.current[uniqueKey] = el;
												}
											}}
										></div>
									</div>
								</div>
							</div>
						)}

						{propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.BlockedByTasks) && (
							<>
								{memoizedRenderBlockedByTasks}
							</>
						)}
					</div>

					{renderFooter()}

					<div id='taskItemFooterBtns' className="taskItemFooterBtns" onMouseOver={handleMouseEnter}>
						<div className="taskItemiconButton taskItemiconButtonEdit">
							<FaEdit size={16} enableBackground={0} opacity={0.4} onClick={onEditButtonClicked} aria-label={t("edit-task")} />
						</div>
						<div className="taskItemiconButton taskItemiconButtonDelete">
							<FaTrash size={13} enableBackground={0} opacity={0.4} onClick={handleMainTaskDelete} aria-label={t("delete-task")} />
						</div>
					</div>

					{propertiesVisibleInUIsafe.includes(DEFAULT_TASK_CACHE_KEYS.PomodoroProgress) && isTaskNote && <TaskFocusProgress plugin={plugin} path={task.filePath} />}
				</div>
			</div>
		</div>
	);
};

// export default memo(TaskItem, (prevProps, nextProps) => {
// 	return (
// 		prevProps.task.id === nextProps.task.id && // Immutable check
// 		prevProps.task.title === nextProps.task.title &&
// 		prevProps.task.body === nextProps.task.body &&
// 		prevProps.task.due === nextProps.task.due &&
// 		prevProps.task.tags.join(",") === nextProps.task.tags.join(",") &&
// 		prevProps.task.priority === nextProps.task.priority &&
// 		prevProps.task.completed === nextProps.task.completed &&
// 		prevProps.task.filePath === nextProps.task.filePath &&
// 		prevProps.columnIndex === nextProps.columnIndex &&
// 		prevProps.activeBoardSettings === nextProps.activeBoardSettings
// 	);
// });

export default memo(TaskCardParent);
