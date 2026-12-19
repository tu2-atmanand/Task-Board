import { splitTaskNoteActivity } from "../../../utils/task_note/TaskNoteActivity.js";
import { writeTaskNoteContent } from "../../../utils/task_note/TaskNoteActivityWrites.js";
import { Component, Notice, View } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown } from "lucide-react";
import { t } from "i18next";
import TaskBoard from "../../../../main.js";
import type { Board, ColumnData, InboxView as InboxViewConfig, TaskBoardViewType } from "../../../interfaces/BoardConfigs.js";
import { colTypeNames, HeaderTruncationOptions, HeaderUITypeOptions, viewTypeNames } from "../../../interfaces/Enums.js";
import {
	taskItem,
	taskItemWithCustomProperties,
	taskJsonMerged,
} from "../../../interfaces/TaskItem.js";
import { ConfigureColumnSortingModal } from "../../modals/ConfigureColumnSortingModal.js";
import { ClosePopupConfrimationModal } from "../../modals/ClosePopupConfrimationModal.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { TaskEditorRC } from "../../components/TaskEditorRC.js";
import LazyColumn from "../KanbanView/LazyColumn.js";
import { isTaskNotePresentInTags, saveTaskInstance, updateFrontmatterInMarkdownFile } from "../../../utils/task_note/TaskNoteUtils.js";
import { readDataOfVaultFile } from "../../../utils/MarkdownFileOperations.js";
import { updateTaskInFile } from "../../../utils/task_line/TaskLineUtils.js";
import { columnSortingAlgorithm } from "../../../core/algorithms/ColumnSortingAlgorithm.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../../interfaces/Enums.js";


interface InboxViewProps {
	plugin: TaskBoard;
	parentComponent: Component | View;
	currentBoardData: Board;
	currentView: TaskBoardViewType;
	currentViewIndex: number;
	filteredTasks: taskJsonMerged;
}

const DEFAULT_LIST_WIDTH = 360;
const MIN_LIST_WIDTH = 220;
const DEFAULT_INBOX_CONFIG: InboxViewConfig = {
	column: {
		id: 0,
		index: 1,
		colType: colTypeNames.undated,
		active: true,
		name: "Inbox",
		sortCriteria: [],
		tasksIdManualOrder: [],
	},
	listWidth: DEFAULT_LIST_WIDTH,
};

const InboxView: React.FC<InboxViewProps> = ({
	plugin,
	parentComponent,
	currentBoardData,
	currentView,
	currentViewIndex,
	filteredTasks,
}) => {
	const [inboxConfig, setInboxConfig] = useState<InboxViewConfig>(() => currentView.inboxView ?? DEFAULT_INBOX_CONFIG);
	const columnData = inboxConfig.column;
	const [listWidth, setListWidth] = useState(inboxConfig?.listWidth ?? DEFAULT_LIST_WIDTH);
	const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(() => filteredTasks.Pending[0]?.[DEFAULT_TASK_CACHE_KEYS.ID] ?? filteredTasks.Completed[0]?.[DEFAULT_TASK_CACHE_KEYS.ID]);
	const [editorTask, setEditorTask] = useState<{ task: taskItem; noteContent: string }>();
	const [editorLoadError, setEditorLoadError] = useState<string>();
	const [editorVersion, setEditorVersion] = useState(0);
	const [isEditorEdited, setIsEditorEdited] = useState(false);
	const editorRootRef = useRef<HTMLDivElement>(null);
	const resizingRef = useRef(false);
	const resizeCleanupRef = useRef<(() => void) | null>(null);
	const migratedViewIdRef = useRef<string>();

	const tasks = useMemo(() => {
		const allTasks = [...filteredTasks.Pending, ...filteredTasks.Completed];
		const sortCriteria = columnData?.sortCriteria ?? [];
		const manualOrder = sortCriteria.some((criteria) => criteria.criteria === "manualOrder");

		if (!sortCriteria.length) return allTasks;
		if (manualOrder) {
			const taskById = new Map(allTasks.map((task) => [task[DEFAULT_TASK_CACHE_KEYS.ID], task]));
			const orderedTasks = (columnData?.tasksIdManualOrder ?? [])
				.map((id) => taskById.get(id))
				.filter(
					(task): task is taskItemWithCustomProperties =>
						task !== undefined,
				);
			const orderedIds = new Set(orderedTasks.map((task) => task[DEFAULT_TASK_CACHE_KEYS.ID]));
			return [...orderedTasks, ...allTasks.filter((task) => !orderedIds.has(task[DEFAULT_TASK_CACHE_KEYS.ID]))];
		}

		return columnSortingAlgorithm(allTasks, sortCriteria, plugin.settings.data);
	}, [filteredTasks, columnData?.sortCriteria, columnData?.tasksIdManualOrder, plugin.settings.data.defaultStartTime]);

	const selectedTask = tasks.find((task) => task[DEFAULT_TASK_CACHE_KEYS.ID] === selectedTaskId);
	const editorSelectedTask = selectedTask ?? (editorTask && editorTask.task[DEFAULT_TASK_CACHE_KEYS.ID] === selectedTaskId ? editorTask.task : undefined);
	const isTaskNote = editorSelectedTask
		? isTaskNotePresentInTags(plugin.settings.data.taskNoteIdentifierTag, editorSelectedTask[DEFAULT_TASK_CACHE_KEYS.Tags] ?? [])
		: false;

	useEffect(() => {
		if (!selectedTaskId || (!isEditorEdited && !tasks.some((task) => task[DEFAULT_TASK_CACHE_KEYS.ID] === selectedTaskId))) {
			setSelectedTaskId(tasks[0]?.[DEFAULT_TASK_CACHE_KEYS.ID]);
		}
	}, [isEditorEdited, selectedTaskId, tasks]);

	useEffect(() => {
		let cancelled = false;
		if (!selectedTask && isEditorEdited) return;
		if (selectedTask && editorTask?.task[DEFAULT_TASK_CACHE_KEYS.ID] === selectedTask[DEFAULT_TASK_CACHE_KEYS.ID]) return;
		setEditorTask(undefined);
		setEditorLoadError(undefined);
		if (!selectedTask) return;

		const loadEditorTask = async () => {
			const noteContent = isTaskNote
				? await readDataOfVaultFile(plugin, selectedTask[DEFAULT_TASK_CACHE_KEYS.FilePath], true)
				: "";
			if (!cancelled) {
				if (isTaskNote && noteContent === null) {
					setEditorLoadError("Unable to load the selected task note.");
					return;
				}
				setEditorTask({ task: selectedTask, noteContent: noteContent ?? "" });
			}
		};

		void loadEditorTask();
		return () => {
			cancelled = true;
		};
	}, [selectedTask?.[DEFAULT_TASK_CACHE_KEYS.ID], isTaskNote, isEditorEdited, editorTask?.task[DEFAULT_TASK_CACHE_KEYS.ID], plugin]);

	useEffect(() => {
		setListWidth(inboxConfig?.listWidth ?? DEFAULT_LIST_WIDTH);
	}, [currentView.viewId, inboxConfig?.listWidth]);

	useEffect(() => {
		setInboxConfig(currentView.inboxView ?? DEFAULT_INBOX_CONFIG);
	}, [currentView.viewId, currentView.inboxView]);

	useEffect(() => () => {
		resizeCleanupRef.current?.();
	}, []);

	const persistInboxView = useCallback(async (updatedInboxConfig: NonNullable<TaskBoardViewType["inboxView"]>) => {
		const updatedBoard: Board = {
			...currentBoardData,
			views: [...currentBoardData.views],
		};
		updatedBoard.views[currentViewIndex] = {
			...updatedBoard.views[currentViewIndex],
			inboxView: updatedInboxConfig,
		};

		try {
			const saved = await plugin.taskBoardFileManager.saveBoard(updatedBoard);
			if (!saved) throw new Error("The board configuration could not be saved.");
			setInboxConfig(updatedInboxConfig);
			setListWidth(updatedInboxConfig.listWidth);
			eventEmitter.emit("REFRESH_BOARD");
		} catch (error) {
			new Notice(`Unable to save Inbox settings: ${String(error)}`);
		}
	}, [currentBoardData, currentViewIndex, plugin]);

	useEffect(() => {
		if (!currentView.inboxView && migratedViewIdRef.current !== currentView.viewId) {
			migratedViewIdRef.current = currentView.viewId;
			void persistInboxView(DEFAULT_INBOX_CONFIG);
		}
	}, [currentView.inboxView, currentView.viewId, persistInboxView]);

	const openSortingModal = () => {
		if (!columnData || !inboxConfig) return;
		new ConfigureColumnSortingModal(
			plugin,
			columnData,
			(updatedColumn: ColumnData) => {
				void persistInboxView({ ...inboxConfig, column: updatedColumn });
			},
			() => undefined,
		).open();
	};

	const handleTaskSelect = (task: taskItem) => {
		if (task[DEFAULT_TASK_CACHE_KEYS.ID] === selectedTaskId) return;
		if (isEditorEdited) {
			new ClosePopupConfrimationModal(plugin.app, {
				app: plugin.app,
				mssg: t("edit-task-modal-close-confirm-mssg"),
				onDiscard: () => {
					setIsEditorEdited(false);
					setSelectedTaskId(task[DEFAULT_TASK_CACHE_KEYS.ID]);
				},
				onGoBack: () => undefined,
			}).open();
			return;
		}
		setSelectedTaskId(task[DEFAULT_TASK_CACHE_KEYS.ID]);
	};

	const saveListWidth = (width: number) => {
		if (!inboxConfig) return;
		void persistInboxView({ ...inboxConfig, listWidth: width });
	};

	const handleResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		resizingRef.current = true;
		const startX = event.clientX;
		const startWidth = listWidth;
		const container = event.currentTarget.parentElement;
		const maxWidth = Math.max(MIN_LIST_WIDTH, (container?.clientWidth ?? 900) - 320);

		const handlePointerMove = (moveEvent: PointerEvent) => {
			if (!resizingRef.current) return;
			setListWidth(Math.min(maxWidth, Math.max(MIN_LIST_WIDTH, startWidth + moveEvent.clientX - startX)));
		};
		const handlePointerUp = (upEvent: PointerEvent) => {
			if (!resizingRef.current) return;
			resizeCleanupRef.current?.();
			const width = Math.min(maxWidth, Math.max(MIN_LIST_WIDTH, startWidth + upEvent.clientX - startX));
			setListWidth(width);
			saveListWidth(width);
		};

		resizeCleanupRef.current = () => {
			resizingRef.current = false;
			window.removeEventListener("pointermove", handlePointerMove);
			window.removeEventListener("pointerup", handlePointerUp);
			resizeCleanupRef.current = null;
		};
		window.addEventListener("pointermove", handlePointerMove);
		window.addEventListener("pointerup", handlePointerUp);
	};

	const handleSaveTask = async (
		updatedTask: taskItem,
		_quickAddPluginChoice: string,
		updatedNoteContent?: string,
		expectedNote?: string,
	) => {
		if (!editorTask) return;
		const taskToSave = { ...updatedTask, filePath: editorTask.task[DEFAULT_TASK_CACHE_KEYS.FilePath] };
		if (isTaskNote) {
			if (editorTask.task.recurrenceInstance) {
				await saveTaskInstance(plugin, editorTask.task, taskToSave, expectedNote !== undefined && updatedNoteContent
					? { expectedNote, activity: splitTaskNoteActivity(updatedNoteContent).activity } : undefined);
			} else if (updatedNoteContent !== undefined) {
				await writeTaskNoteContent(plugin, taskToSave.filePath, updatedNoteContent, expectedNote);
			} else {
				await updateFrontmatterInMarkdownFile(plugin, taskToSave);
			}
		} else {
			await updateTaskInFile(plugin, taskToSave, editorTask.task);
		}
		await plugin.realTimeScanner.processAllUpdatedFiles(taskToSave.filePath);
		setEditorTask({
			task: taskToSave,
			noteContent: isTaskNote ? await readDataOfVaultFile(plugin, taskToSave.filePath, true) ?? editorTask.noteContent : editorTask.noteContent,
		});
		setIsEditorEdited(false);
		setEditorVersion((version) => version + 1);
	};

	return (
		<div className="taskBoardInboxView">
			<section className="taskBoardInboxList" style={{ width: `${listWidth}px` }}>
				<header className="taskBoardInboxListHeader">
					<span className="taskBoardInboxListTitle">{columnData.name}</span>
					<button
						type="button"
						className="taskBoardInboxSortButton"
						aria-label={t("configure-column-sorting")}
						onClick={openSortingModal}
					>
						<ArrowUpDown size={16} />
					</button>
					<span className="taskBoardInboxTaskCount">{tasks.length}</span>
				</header>
				<div className="taskBoardInboxListContent" role="listbox" aria-label="Inbox tasks">
					<LazyColumn
						plugin={plugin}
						parentComponent={parentComponent}
						activeBoardData={currentBoardData}
						currentViewIndex={currentViewIndex}
						kanbanViewData={{
							columns: [columnData],
							showColumnTags: false,
							hideEmptyColumns: false,
							swimlanes: {
								enabled: false,
								hideEmptySwimlanes: false,
								property: "tags",
								sortCriteria: "asc",
								minimized: [],
								maxHeight: "300px",
								headerUIType: HeaderUITypeOptions.horizontal,
								headerTruncation: HeaderTruncationOptions.middle,

							},
						}}
						columnData={columnData}
						tasksForThisColumn={tasks}
						hideColumnHeader
						activeViewType={viewTypeNames.inbox}
						selectedTaskId={selectedTaskId}
						onTaskSelect={handleTaskSelect}
					/>
				</div>
			</section>
			<div
				className="taskBoardInboxResizer"
				role="separator"
				aria-orientation="vertical"
				aria-label="Resize Inbox task list"
				onPointerDown={handleResizeStart}
			/>
			<section className="taskBoardInboxEditor" ref={editorRootRef}>
				{editorTask && editorRootRef.current ? (
					<TaskEditorRC
						key={`${editorTask.task[DEFAULT_TASK_CACHE_KEYS.ID]}-${editorVersion}`}
						plugin={plugin}
						root={editorRootRef.current}
						activeNote={false}
						filePath={editorTask.task[DEFAULT_TASK_CACHE_KEYS.FilePath]}
						isTaskNote={isTaskNote}
						noteContent={editorTask.noteContent}
						task={editorTask.task}
						taskExists
						onSave={handleSaveTask}
						onClose={() => undefined}
						setIsEdited={setIsEditorEdited}
					/>
				) : (
					<div className="taskBoardInboxEditorEmpty">
						{editorLoadError ?? (selectedTask ? "Loading task..." : "Select a task to view and edit it.")}
					</div>
				)}
			</section>
		</div>
	);
};

export default InboxView;
