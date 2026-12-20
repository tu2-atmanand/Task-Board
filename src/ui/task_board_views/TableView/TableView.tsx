import { openReminderPicker } from "../../modals/reminder_picker/ReminderPicker.js";
import { showTaskContextMenu } from "../../menus/TaskContextMenu.js";
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TFile, Notice, setIcon } from "obsidian";
import Sortable from "sortablejs";
import { ArrowDown, ArrowUp, CalendarDays, Check, ChevronDown, ChevronRight, Circle, ExternalLink, FileText, GripVertical, MoreVertical, Pencil, Plus, SearchX, Tag, Type, X } from "lucide-react";
import type TaskBoard from "../../../../main.js";
import type { TaskBoardViewType, TableSortRule, TableView as TableViewConfig } from "../../../interfaces/BoardConfigs.js";
import { DEFAULT_TASK_CACHE_KEYS, PropertyTypeConfig, statusTypeNames, taskCardStyleNames } from "../../../interfaces/Enums.js";
import { priorityNames } from "../../../interfaces/Mapping.js";
import { coerceCustomTaskPropertyValue, taskJsonMerged, taskItem } from "../../../interfaces/TaskItem.js";
import { bugReporterManagerInsatance } from "../../../core/managers/BugReporter.js";
import { sessionSeconds } from "../../../core/managers/Pomodoro/TimeEntries.js";
import { sanitizeTags, sanitizeStatus, sanitizePriority, sanitizeTime, sanitizeTaskProperty, sanitizeReminder, cleanTaskTitleLegacy } from "../../../utils/task_line/TaskContentFormatter.js";
import { saveTaskInFile } from "../../../utils/task_line/TaskLineUtils.js";
import { handleTaskNoteBodyChange } from "../../../utils/task_note/TaskNoteEventHandlers.js";
import { isTaskNotePresentInTags, updateFrontmatterInMarkdownFile } from "../../../utils/task_note/TaskNoteUtils.js";
import { TableCellEditor } from "./TableCellEditor.js";
import { booleanOptions, priorityOptions, statusOption } from "../../modals/drop_down/TaskFieldOptions.js";
import { openTaskSelector } from "../../modals/TaskSelectorWithCreateModal.js";
import {
	formatDateStringAsPerSettings,
	formatDateTimeAsPerSettings,
	isDateOnlyEpoch,
	getCurrentLocalDateString,
} from "../../../utils/DateTimeCalculations.js";

import { DatePickerModal } from "../../modals/date_picker/DatePickerModal.js";
import { DateTimePickerModal } from "../../modals/date_time_picker/DateTimePickerModal.js";
import { is12HourTimeFormat, TimePickerModal } from "../../modals/time_picker/index.js";
import { TagPickerModal } from "../../modals/tag_picker/TagPickerModal.js";
import { openEditTaskModal, openEditTaskNoteModal } from "../../modals/OpenModals.js";
import { buildTableEntries, formatTableExport, formatTrackedTime, getTableSortRules, orderTableColumns, sortTableRows, TableValue } from "./TableModel.js";
import { TableSummaryDock } from "./TableSummaryDock.js";
import { TableToolbar } from "./TableToolbar.js";
import { calendarDay, getGanttDateProperties, localToday, resolveGanttDateProperties, writeGanttDay } from "../../../utils/GanttDates.js";
import { clampGanttWidth, GanttDivider } from "./GanttDivider.js";
import { addTaskDependency, removeTaskDependency } from "../../../utils/TaskDependencies.js";
import { TableGantt, type GanttRow } from "./TableGantt.js";
import type { GanttRange } from "./TableGanttModel.js";
import { getTableColumns, getVisibleTableColumns, setTableColumnVisible } from "./TableColumns.js";
import { buildTableHeaderMenu } from "./TableHeaderMenu.js";
import { RecurrencePicker } from "../../../core/managers/Recurrence/Picker.js";
import { describeRule } from "../../../core/managers/Recurrence/Rule.js";
import { renderTaskTagPills } from "../../components/TaskTagPills.js";
import { compareTwoTags } from "../../../core/algorithms/ScanningFilterer.js";
import { isTaskCompleted, isTaskLine } from "../../../utils/CheckBoxUtils.js";
import { TableProgress, type TableProgressValue } from "./TableProgress.js";
import { extractDescription } from "../../../utils/task_line/PropertiesParsing.js";

interface TableViewProps {
	plugin: TaskBoard;
	currentView: TaskBoardViewType;
	filteredAndSearchedTasks: taskJsonMerged;
	toolbarHost: HTMLElement | null;
	onConfigChange: (config: TableViewConfig, visibleProperties?: string[]) => void;
}

type TableColumnKey = string;
const Key = DEFAULT_TASK_CACHE_KEYS;
const EMPTY_CONFIG: TableViewConfig = {};
const INITIAL_ROW_COUNT = 50;
const ROWS_PER_BATCH = 50;
const MIN_COLUMN_WIDTH = 80;
const MAX_COLUMN_WIDTH = 900;
const SERIAL_COLUMN_WIDTH = 42;
const ICON_COLUMN_WIDTH = 52;
const progressColumn = (key: string) => key === "subtasksProgress" || key === "blockedByProgress";
const minimumWidth = (key: string) => progressColumn(key) ? 48 : MIN_COLUMN_WIDTH;
const TableIcon = memo(({ icon }: { icon: string }) => <span aria-hidden="true" className="taskBoardTablePropertyIcon"
	ref={(element) => { if (element) { element.replaceChildren(); setIcon(element, icon.trim().replace(/^lucide-/i, "")); } }} />);
const dateColumns = new Set(["createdDate", "startDate", "endDate", "scheduledDate", "dueDate", "completedDate", "cancelledDate", "reminder"]);
const chipColors: Partial<Record<statusTypeNames, string>> = {
	[statusTypeNames.DONE]: "green", [statusTypeNames.IN_PROGRESS]: "blue",
	[statusTypeNames.ON_HOLD]: "orange", [statusTypeNames.CANCELLED]: "purple",
};

const statusIcons: Partial<Record<statusTypeNames, string>> = {
	[statusTypeNames.DONE]: "circle-check", [statusTypeNames.IN_PROGRESS]: "circle-dashed",
	[statusTypeNames.ON_HOLD]: "circle-pause", [statusTypeNames.CANCELLED]: "circle-x",
};
const priorityIcons = ["minus", "chevrons-up", "arrow-up", "equal", "arrow-down", "chevrons-down"];

const editableColumns = new Set<TableColumnKey>([
	DEFAULT_TASK_CACHE_KEYS.Title,
	DEFAULT_TASK_CACHE_KEYS.Body,
	DEFAULT_TASK_CACHE_KEYS.Status,
	DEFAULT_TASK_CACHE_KEYS.Priority,
	DEFAULT_TASK_CACHE_KEYS.Tags,
	DEFAULT_TASK_CACHE_KEYS.Time,
]);

const taskRowKey = (task: taskItem) => JSON.stringify([task.filePath, task.id, task.taskLocation?.startLine]);

const clampWidth = (width: number, column: string) => Math.max(minimumWidth(column), Math.min(MAX_COLUMN_WIDTH, width));

const defaultColumnWidth = (column: TableColumnKey): number => {
	if (column === "title") return 260;
	if (column === "body") return 220;
	return 150;
};

const TableView: React.FC<TableViewProps> = ({ plugin, currentView, filteredAndSearchedTasks, toolbarHost, onConfigChange }) => {
	const settings = plugin.settings.data;
	const today = localToday();
	const [tableViewData, setTableViewData] = useState(currentView.tableView ?? EMPTY_CONFIG);
	const ganttPaneId = useId();
	const [hoveredTask, setHoveredTask] = useState<string | null>(null);
	const leaveTask = (key: string) => setHoveredTask((current) => current === key ? null : current);
	const [ganttWidthDraft, setGanttWidthDraft] = useState<number | null>(null);
	const [rowLimit, setRowLimit] = useState(INITIAL_ROW_COUNT);
	const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
	const [editingCell, setEditingCell] = useState<{ task: taskItem; column: TableColumnKey; value: string; original: string } | null>(null);
	const [savingTask, setSavingTask] = useState<taskItem | null>(null);
	const editTriggerRef = useRef<HTMLButtonElement | null>(null);
	const tableContainerRef = useRef<HTMLDivElement>(null);
	const headerRowRef = useRef<HTMLTableRowElement>(null);
	const tableViewDataRef = useRef(tableViewData);
	const resizeCleanupRef = useRef<(() => void) | null>(null);
	const properties = useMemo(() => new Map(settings.taskProperties.map((property) => [property.key, property])), [settings.taskProperties]);
	const catalog = useMemo(() => getTableColumns(settings.taskProperties), [settings.taskProperties]);
	const columnKeys = useMemo(() => catalog.map(({ key }) => key), [catalog]);
	const orderedColumns = useMemo(() => orderTableColumns(columnKeys, tableViewData.columnOrder), [columnKeys, tableViewData.columnOrder]);
	const columns = useMemo(() => orderedColumns.map((key) => catalog.find((column) => column.key === key)!), [catalog, orderedColumns]);
	const visibleKeys = useMemo(() => getVisibleTableColumns(currentView, settings.taskProperties, orderedColumns),
		[currentView, settings.taskProperties, orderedColumns]);
	const pinnedKeys = useMemo(() => new Set(tableViewData.pinnedColumns ?? (tableViewData.pinFirstColumn ? visibleKeys.slice(0, 1) : [])),
		[tableViewData.pinnedColumns, tableViewData.pinFirstColumn, visibleKeys]);
	const visibleColumns = useMemo(() => [...visibleKeys.filter((key) => pinnedKeys.has(key)), ...visibleKeys.filter((key) => !pinnedKeys.has(key))], [visibleKeys, pinnedKeys]);
	const finished = useMemo(() => new Set(filteredAndSearchedTasks.Completed), [filteredAndSearchedTasks.Completed]);
	const allTasks = useMemo(() => [...filteredAndSearchedTasks.Pending, ...filteredAndSearchedTasks.Completed], [filteredAndSearchedTasks]);
	const cache = plugin.vaultScanner.tasksCache;
	const cachedTasks = useMemo(() => [...Object.values(cache?.Pending ?? {}), ...Object.values(cache?.Completed ?? {})].flat(),
		[cache, allTasks]);
	const cachedTasksById = useMemo(() => new Map(cachedTasks.map((task) => [task.legacyId || task.id, task])), [cachedTasks]);
	const sortRules = useMemo(() => getTableSortRules(tableViewData, columnKeys), [tableViewData.sortRules, tableViewData.sortColumn, tableViewData.sortDirection, columnKeys]);
	const groups = useMemo(() => [...new Set(tableViewData.groupBy ?? [])].filter((key) => columnKeys.includes(key)).slice(0, 2), [tableViewData.groupBy, columnKeys]);

	useEffect(() => {
		const config = currentView.tableView ?? EMPTY_CONFIG;
		tableViewDataRef.current = config;
		setTableViewData(config);
	}, [currentView.tableView]);

	useEffect(() => () => resizeCleanupRef.current?.(), []);

	const updateTableViewData = useCallback((updates: Partial<TableViewConfig>, save = true) => {
		const config = { ...tableViewDataRef.current, ...updates };
		tableViewDataRef.current = config;
		setTableViewData(config);
		if (save) onConfigChange(config);
	}, [onConfigChange]);

	const reorderVisible = useCallback((order: string[]) => {
		const displayed = new Set(visibleColumns);
		let index = 0;
		updateTableViewData({ columnOrder: orderedColumns.map((key) => displayed.has(key) ? order[index++] : key) });
	}, [orderedColumns, visibleColumns, updateTableViewData]);

	useEffect(() => {
		const headerRow = headerRowRef.current;
		if (!headerRow) return;
		let originalChildren: Element[] = [];
		const sortable = Sortable.create(headerRow, {
			animation: 150,
			direction: "horizontal",
			draggable: "th[data-column-key]",
			handle: ".taskBoardTableDragHandle",
			onChoose: () => { originalChildren = Array.from(headerRow.children); },
			onEnd: () => {
				const order = Array.from(headerRow.querySelectorAll<HTMLTableCellElement>("th[data-column-key]"), (header) => header.dataset.columnKey!);
				order.sort((a, b) => Number(pinnedKeys.has(b)) - Number(pinnedKeys.has(a)));
				// Sortable moves DOM nodes outside React. Restore the rendered order first.
				headerRow.append(...originalChildren);
				if (!order.every((key, index) => key === visibleColumns[index])) reorderVisible(order);
			},
		});
		return () => sortable.destroy();
	}, [visibleColumns, reorderVisible, pinnedKeys]);

	const isTaskNoteFor = useCallback((task: taskItem) =>
		isTaskNotePresentInTags(settings.taskNoteIdentifierTag, task.tags ?? []), [settings.taskNoteIdentifierTag]);

	const getProgress = useMemo(() => {
		const subtasks = new WeakMap<taskItem, TableProgressValue>();
		const blockers = new WeakMap<taskItem, TableProgressValue>();
		return (task: taskItem, column: string): TableProgressValue => {
			const counts = column === "subtasksProgress" ? subtasks : blockers;
			const existing = counts.get(task);
			if (existing) return existing;
			let result: TableProgressValue;
			if (column === "subtasksProgress") {
				const lines = (task.body ?? []).filter((line) => isTaskLine(line.trim()));
				result = { total: lines.length, completed: lines.filter((line) => isTaskCompleted(line, false, plugin.settings)).length };
			} else {
				const blockers = [...new Set(task[Key.BlockedByTasks] ?? [])];
				result = { total: blockers.length, completed: blockers.filter((id) => {
					const blocker = cachedTasksById.get(id);
					return !!blocker && isTaskCompleted(blocker.status, true, plugin.settings);
				}).length };
			}
			counts.set(task, result);
			return result;
		};
	}, [cachedTasksById, plugin.settings, settings.customStatuses]);

	const getCellValue = useCallback((task: taskItem, column: TableColumnKey): TableValue => {
		if (column === "dateModified") {
			const file = plugin.app.vault.getAbstractFileByPath(task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
			return file instanceof TFile ? file.stat.mtime : "";
		}

		if (column === "dueCountdown") {
			const target = tableViewData.countdownTarget ?? "due";
			const dates = (target === "earlier" ? ["scheduledDate", "dueDate"] : [target === "due" ? "dueDate" : "scheduledDate"])
				.flatMap((key) => {
					const value = task[key];
					return typeof value === "number" ? [calendarDay(value, properties.get(key)?.type === PropertyTypeConfig.date)] : [];
				}).filter(Number.isFinite);
			return finished.has(task) || !dates.length ? "" : Math.min(...dates) - today;
		}
		if (column === "trackedTime") {
			const total = task.timeEntries?.[0]?.totalTimeSpent;
			return typeof total === "number" && Number.isFinite(total) ? total : "";
		}

		if (progressColumn(column)) {
			const { completed, total } = getProgress(task, column);
			return total ? completed / total : "";
		}
		if (column === "taskType") return isTaskNoteFor(task) ? "Task note" : "Inline task";
		if (column === "title") return cleanTaskTitleLegacy(task, true, settings);
		if (column === "description") return extractDescription(task.body ?? []).join("\n");
		const value = task[column];
		if (value === undefined || value === null) return "";
		if (Array.isArray(value)) return value.map((item) => typeof item === "string" ? item : JSON.stringify(item)).join(column === "body" ? "\n" : ", ");
		if (typeof value === "object") {
			if (column === "taskLocation" && "startLine" in value && "endLine" in value) {
				return value.startLine > 0 ? `Line ${value.startLine} to ${value.endLine}` : "";
			}
			return JSON.stringify(value);
		}
		return typeof value === "number" && !Number.isFinite(value) ? "" : value;
	}, [plugin, finished, properties, today, settings, tableViewData.countdownTarget, isTaskNoteFor, getProgress]);

	const getDisplayValue = useCallback((task: taskItem, column: TableColumnKey): string => {
		const value = getCellValue(task, column);
		if (value === "") return "";
		if (progressColumn(column)) {
			const { completed, total } = getProgress(task, column);
			return `${completed} / ${total}`;
		}
		if (column === "dueCountdown" && typeof value === "number") return value === 0 ? "Due today" : value < 0 ? `${-value}d overdue` : `In ${value}d`;
		if (column === "trackedTime" && typeof value === "number") return formatTrackedTime(value);
		if (column === "status") return settings.customStatuses.find(({ symbol }) => symbol === value)?.name ?? String(value);
		if (column === "priority") return settings.customPriorities.find(({ rank }) => rank === value)?.name ?? priorityNames[Number(value)] ?? String(value);
		if (column === Key.Reminder && Array.isArray(task.reminder)) return task.reminder.length ? `${task.reminder.length} reminder${task.reminder.length === 1 ? "" : "s"}` : "";
		if (column === Key.Recurrence && typeof value === "string") return describeRule(value) + (task.recurrenceAnchor === "completion" ? " · After completion" : "");
		if (column === "dateModified" && typeof value === "number") return new Date(value).toLocaleString();
		const type = properties.get(column)?.type;
		if (typeof value === "number" && (type === PropertyTypeConfig.date || (!type && dateColumns.has(column)))) {
			return formatDateStringAsPerSettings(value, settings.dateFormat);
		}
		if (typeof value === "number" && type === PropertyTypeConfig.dateTime) return formatDateTimeAsPerSettings(value, settings.dateTimeFormat);
		return String(value);
	}, [getCellValue, settings.customStatuses, settings.customPriorities, settings.dateFormat, settings.dateTimeFormat, properties, getProgress]);

	const sortedTasks = useMemo(() => sortTableRows(allTasks, sortRules, getCellValue), [allTasks, sortRules, getCellValue]);
	const summaryColumns = useMemo(() => visibleColumns.flatMap((key) => {
		const preferred = tableViewData.summaries?.[key];
		const column = catalog.find((item) => item.key === key);
		return preferred && column ? [{ ...column, label: tableViewData.columnStyles?.[key]?.label || column.label, preferred }] : [];
	}), [visibleColumns, tableViewData.summaries, tableViewData.columnStyles, catalog]);
	const hasSummaries = tableViewData.showTotals !== false && summaryColumns.length > 0;
	const entries = useMemo(() => buildTableEntries(sortedTasks, groups, getCellValue, getDisplayValue, collapsed, tableViewData.groupDirections), [sortedTasks, groups, getCellValue, getDisplayValue, collapsed, tableViewData.groupDirections]);
	// Include summaries for hidden rows and collapsed groups, regardless of the loaded row count.
	const summaryEntries = useMemo(() => {
		if (!hasSummaries || !groups.length) return [];
		return collapsed.size ? buildTableEntries(sortedTasks, groups, getCellValue, getDisplayValue, new Set(), tableViewData.groupDirections) : entries;
	}, [hasSummaries, groups, collapsed, entries, sortedTasks, getCellValue, getDisplayValue, tableViewData.groupDirections]);
	const visibleEntries = useMemo(() => entries.slice(0, rowLimit), [entries, rowLimit]);
	const showGantt = tableViewData.showGantt ?? tableViewData.showTimeline ?? false;
	const ganttWidth = ganttWidthDraft ?? clampGanttWidth(tableViewData.ganttWidthPercent);
	const ganttDates = useMemo(() => getGanttDateProperties(settings), [settings.taskProperties]);
	const ganttFields = resolveGanttDateProperties(settings, tableViewData.ganttDateProperty);
	const getTagColor = useCallback((task: taskItem) => {
		const tags = [...(task.tags ?? []), ...(task[Key.FrontMatterTags] ?? [])];
		return settings.tagColors.find(({ name }) => tags.some((tag) => compareTwoTags(name, tag)))?.color;
	}, [settings.tagColors]);
	const getGanttColor = useCallback((task: taskItem) => {
		switch (tableViewData.ganttColorMode ?? "priority") {
			case "tag": return getTagColor(task);
			case "status": {
				const status = settings.customStatuses.find(({ symbol }) => symbol === task.status);
				const tone = status && chipColors[status.type];
				return status?.color || (tone ? `var(--color-${tone})` : undefined);
			}
			case "priority": return settings.customPriorities.find(({ rank }) => rank === task.priority)?.color;
		}
	}, [tableViewData.ganttColorMode, settings.customStatuses, settings.customPriorities, getTagColor]);
	const ganttRows = useMemo<GanttRow[]>(() => showGantt ? visibleEntries.map((entry) => entry.kind === "task" ? {
		key: taskRowKey(entry.row), task: entry.row, kind: "task", label: getDisplayValue(entry.row, "title"), completed: finished.has(entry.row), color: getGanttColor(entry.row),
	} : { key: `${entry.kind}:${entry.key}`, label: entry.label, kind: entry.kind }) : [],
		[showGantt, visibleEntries, getDisplayValue, finished, getGanttColor]);
	const completedCount = filteredAndSearchedTasks.Completed.length;

	useEffect(() => {
		setRowLimit(INITIAL_ROW_COUNT);
		if (tableContainerRef.current) tableContainerRef.current.scrollTop = 0;
	}, [sortRules, groups]);
	useEffect(() => setCollapsed(new Set()), [groups]);
	// Use only the vertical scroll metrics so a wide table loads rows from any column.
	const loadNearBottom = useCallback((root: HTMLDivElement) => {
		if (rowLimit >= entries.length || !root.clientHeight) return;
		if (root.scrollHeight - root.clientHeight - root.scrollTop <= 200) {
			setRowLimit((current) => Math.max(current, Math.min(rowLimit + ROWS_PER_BATCH, entries.length)));
		}
	}, [rowLimit, entries.length]);
	useEffect(() => {
		const root = tableContainerRef.current;
		if (!root || rowLimit >= entries.length) return;
		loadNearBottom(root);
		const Observer = root.ownerDocument.defaultView?.ResizeObserver;
		if (!Observer) return;
		const observer = new Observer(() => loadNearBottom(root));
		observer.observe(root);
		const table = headerRowRef.current?.closest("table");
		if (table) observer.observe(table);
		return () => observer.disconnect();
	}, [loadNearBottom, rowLimit, entries.length]);

	const handleSort = (column: TableColumnKey, append: boolean) => {
		const previous = sortRules.find((rule) => rule.column === column);
		const rule: TableSortRule = { column, direction: previous?.direction === "asc" ? "desc" : "asc" };
		updateTableViewData({ sortRules: append ? (previous ? sortRules.map((entry) => entry.column === column ? rule : entry) : [...sortRules, rule]) : [rule] });
	};

	const handleResizeStart = (column: TableColumnKey, event: React.PointerEvent<HTMLSpanElement>) => {
		event.preventDefault();
		event.stopPropagation();
		resizeCleanupRef.current?.();

		const owner = event.currentTarget.ownerDocument;
		const startX = event.clientX;
		const startWidth = columnWidth(column);
		let nextWidth = startWidth;
		const handlePointerMove = (moveEvent: PointerEvent) => {
			nextWidth = clampWidth(startWidth + moveEvent.clientX - startX, column);
			const columnWidths = {
				...tableViewDataRef.current.columnWidths,
				[column]: nextWidth,
			};
			updateTableViewData({ columnWidths }, false);
		};
		const cleanup = () => {
			owner.removeEventListener("pointermove", handlePointerMove);
			owner.removeEventListener("pointerup", handlePointerUp);
			owner.removeEventListener("pointercancel", handlePointerUp);
			owner.body.classList.remove("taskBoardTableResizing");
			resizeCleanupRef.current = null;
		};
		const handlePointerUp = () => {
			cleanup();
			updateTableViewData({
				columnWidths: {
					...tableViewDataRef.current.columnWidths,
					[column]: nextWidth,
				},
			}, true);
		};

		owner.body.classList.add("taskBoardTableResizing");
		owner.addEventListener("pointermove", handlePointerMove);
		owner.addEventListener("pointerup", handlePointerUp);
		owner.addEventListener("pointercancel", handlePointerUp);
		resizeCleanupRef.current = cleanup;
	};

	const handleResizeKeyDown = (column: TableColumnKey, event: React.KeyboardEvent<HTMLSpanElement>) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		const currentWidth = columnWidth(column);
		const widthAdjustment = event.key === "ArrowRight" ? 16 : -16;
		updateTableViewData({
			columnWidths: {
				...tableViewDataRef.current.columnWidths,
				[column]: clampWidth(currentWidth + widthAdjustment, column),
			},
		}, true);
	};

	const openEditor = (task: taskItem) => isTaskNoteFor(task) ? openEditTaskNoteModal(plugin, task) : openEditTaskModal(plugin, task);
	const openSource = async (task: taskItem, newTab: boolean) => {
		const file = plugin.app.vault.getAbstractFileByPath(task[DEFAULT_TASK_CACHE_KEYS.FilePath]);
		if (!(file instanceof TFile)) {
			new Notice("Task source file not found.");
			return;
		}
		try {
			await plugin.app.workspace.getLeaf(newTab ? "tab" : false).openFile(file, isTaskNoteFor(task) ? undefined :
				{ eState: { line: Math.max(0, (task[DEFAULT_TASK_CACHE_KEYS.TaskLocation]?.startLine ?? 1) - 1) } });
		} catch (error) {
			new Notice(`Could not open task source: ${String(error)}`);
		}
	};

	const dateTypeFor = (column: string) => {
		const type = properties.get(column)?.type;
		return type === PropertyTypeConfig.date || type === PropertyTypeConfig.dateTime ? type : undefined;
	};

	const isEditable = (task: taskItem, column: string) =>
		editableColumns.has(column) || (properties.has(column) &&
			column !== Key.ID && column !== Key.FilePath && column !== Key.TaskLocation &&
			(column !== Key.Recurrence || isTaskNoteFor(task)));

	const changeDependency = async (target: taskItem, source: taskItem | string) => {
		if (savingTask) return;
		setSavingTask(target);
		try {
			if (typeof source === "string") await removeTaskDependency(plugin, source, target);
			else await addTaskDependency(plugin, source, target);
		} catch (error) {
			new Notice(`Could not update blocked by tasks: ${String(error)}`);
		} finally {
			setSavingTask(null);
		}
	};
	const selectDependency = (task: taskItem) => {
		const ids = new Set(task[Key.BlockedByTasks] ?? []);
		openTaskSelector(plugin, cachedTasks.filter((candidate) => candidate.id !== task.id &&
			!ids.has(candidate.legacyId || candidate.id)), (selected) => {
				if (selected) void changeDependency(task, selected);
			}, { title: "Select a task that blocks this task", placeholder: "Search tasks" });
	};

	const beginCellEdit = (task: taskItem, column: TableColumnKey, trigger: HTMLButtonElement) => {
		const dateType = dateTypeFor(column);
		if (savingTask || !isEditable(task, column)) return;
		editTriggerRef.current = trigger;
		setEditingCell(null);
		const raw = getCellValue(task, column);
		const value = column === "title" ? task.title : column === "priority" ? String(task.priority ?? 0) : column === "status" ? String(raw)
			: getDisplayValue(task, column);
		const commit = (next: string) => void saveCellEdit({ task, column, value: next, original: value });
		const label = columnLabel(column);
		if (column === Key.Reminder && isTaskNoteFor(task)) {
			const saveReminders = (reminders: taskItem["reminder"]) => {
				if (savingTask) return;
				setSavingTask(task);
				void persistTask(task, { ...task, reminder: reminders }, true)
					.catch((error: unknown) => new Notice(`Could not update reminders: ${String(error)}`))
					.finally(() => { setSavingTask(null); endCellEdit(); });
			};
			openReminderPicker(plugin.app, settings, task, saveReminders, trigger, { useGoogleDefaults: () => saveReminders(undefined) });
		} else if (column === Key.Recurrence) {
			const current = task.recurrence ? { rule: task.recurrence, anchor: task.recurrenceAnchor ?? "scheduled" as const } : undefined;
			const date = [task.scheduledDate, task.dueDate, task.startDate]
				.find((candidate) => typeof candidate === "number" && Number.isFinite(candidate));
			const start = date === undefined ? getCurrentLocalDateString() : formatDateStringAsPerSettings(date, "yyyy-MM-dd");
			new RecurrencePicker(plugin.app, current, start, (choice) => {
				if (savingTask) return;
				setSavingTask(task);
				void persistTask(task, { ...task, recurrence: choice?.rule ?? "", recurrenceAnchor: choice?.anchor }, true)
					.catch((error: unknown) => new Notice(`Could not update recurrence: ${String(error)}`))
					.finally(() => { setSavingTask(null); endCellEdit(); });
			}).open();
		} else if (column === "time") {
			const modal = new TimePickerModal(plugin, label, value, !is12HourTimeFormat(settings.dateTimeFormat), "range");
			modal.onTimeSelected = commit;
			modal.open();
		} else if (column === "tags") {
			const tags = task.tags ?? [];
			const locked = tags.filter((tag) => isTaskNotePresentInTags(settings.taskNoteIdentifierTag, [tag]));
			new TagPickerModal(plugin, tags, locked, (next) => commit(next.join(", "))).open();
		} else if (dateType === PropertyTypeConfig.date) {
			const modal = new DatePickerModal(plugin, label, value);
			modal.onDateSelected = commit;
			modal.open();
		} else if (dateType === PropertyTypeConfig.dateTime) {
			const initial = typeof raw !== "number" ? "" : isDateOnlyEpoch(raw)
				? formatDateStringAsPerSettings(raw, settings.dateFormat)
				: formatDateTimeAsPerSettings(raw, `${settings.dateFormat}'T'HH:mm`);
			const modal = new DateTimePickerModal(plugin, label, initial);
			modal.onDateTimeSelected = commit;
			modal.open();
		} else {
			setEditingCell({ task, column, value, original: value });
		}
	};

	const endCellEdit = () => {
		setEditingCell(null);
		const trigger = editTriggerRef.current;
		trigger?.ownerDocument.defaultView?.requestAnimationFrame(() => {
			if (trigger?.isConnected) trigger.focus();
		});
	};

	const persistTask = async (task: taskItem, updated: taskItem, isTaskNote: boolean) => {
		if (isTaskNote) await updateFrontmatterInMarkdownFile(plugin, updated);
		else if (!await saveTaskInFile(plugin, updated, task)) throw new Error(`Could not update task in ${task.filePath}`);
		await plugin.realTimeScanner.processAllUpdatedFiles(task.filePath, task.id);
	};

	const saveGanttRange = async (task: taskItem, [from, to]: GanttRange) => {
		const { start, end } = ganttFields;
		if (savingTask || !start || !end) return;
		setSavingTask(task);
		try {
			const isTaskNote = isTaskNoteFor(task);
			const changed = { ...task };
			for (const [field, day] of [[start, from], [end, to]] as const) {
				const next = writeGanttDay(day, field.type, task[field.key]);
				if (task[field.key] === next) continue;
				changed[field.key] = next;
				if (!isTaskNote) {
					const title = sanitizeTaskProperty(settings, changed.title, field.key, next);
					if (title === changed.title) throw new Error(`Could not write ${field.name} using the configured inline task format.`);
					changed.title = title;
				}
			}
			if (changed[start.key] !== task[start.key] || changed[end.key] !== task[end.key]) await persistTask(task, changed, isTaskNote);
		} catch (error) {
			new Notice(`Could not schedule task: ${String(error)}`);
			bugReporterManagerInsatance.addToLogs(240, String(error), "TableView.tsx/saveGanttRange");
		} finally {
			setSavingTask(null);
		}
	};

	const saveCellEdit = async (draft = editingCell) => {
		if (!draft || savingTask) return;
		const { task, column, value, original } = draft;
		if (value === original && !dateTypeFor(column)) {
			endCellEdit();
			return;
		}
		setSavingTask(task);

		try {
			const isTaskNote = isTaskNoteFor(task);
			const updatedTask: taskItem = { ...task };
			const dateType = dateTypeFor(column);
			if (dateType) {
				// DateTimePicker combines a date in the user's format with a 24-hour clock time.
				const separator = dateType === PropertyTypeConfig.dateTime ? value.search(/T\d{2}:\d{2}$/) : -1;
				const datePart = separator > 0 ? value.slice(0, separator) : value;
				const day = coerceCustomTaskPropertyValue(datePart, PropertyTypeConfig.date, settings.dateFormat);
				const dateInput = typeof day === "number" && separator > 0
					? formatDateStringAsPerSettings(day, "yyyy-MM-dd") + value.slice(separator) : value;
				const epoch = coerceCustomTaskPropertyValue(dateInput, dateType,
					dateType === PropertyTypeConfig.date ? settings.dateFormat : settings.dateTimeFormat, settings.dateFormat);
				if (value && typeof epoch !== "number") throw new Error("Enter a valid date.");
				if (task[column] === epoch) {
					endCellEdit();
					return;
				}
				updatedTask[column] = epoch;
				if (!isTaskNote) {
					// Keep any legacy reminder integration in sync while writing the configured property.
					const title = column === "reminder"
						? sanitizeReminder(settings, task.title, typeof epoch === "number" ? epoch : "")
						: task.title;
					updatedTask.title = sanitizeTaskProperty(settings, title, column, epoch);
				}
			} else switch (column) {
				case "title":
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = value;
					break;
				case "body":
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Body] = value ? value.split(/\r?\n/) : [];
					break;
				case "status":
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Status] = value;
					break;
				case "priority":
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Priority] = Number(value);
					break;
				case "tags":
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Tags] = value.split(",").map((tag) => tag.trim()).filter(Boolean)
						.map((tag) => tag.startsWith("#") ? tag : `#${tag}`);
					break;
				case "time":
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Time] = value;
					break;
				default: {
					const type = properties.get(column)?.type;
					if (!type) throw new Error(`Editing ${column} is not supported.`);
					const input = type === PropertyTypeConfig.numeric ? value.trim() : value;
					const parsed = coerceCustomTaskPropertyValue(input, type);
					if (input && (parsed === undefined || (column === Key.Duration && Number(parsed) < 0))) {
						throw new Error(column === Key.Duration ? "Enter a nonnegative number of minutes." : "Enter a valid value.");
					}
					// An explicit empty value clears a configured field in task note frontmatter.
					updatedTask[column] = parsed ?? "";
					if (!isTaskNote) {
						updatedTask.title = sanitizeTaskProperty(settings, task.title, column, parsed);
						if (input && updatedTask.title === task.title && task[column] !== parsed)
							throw new Error("This value could not be written in the configured inline task format.");
					}
				}
			}

			if (!isTaskNote && !dateType) {
				if (column === "tags") {
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = sanitizeTags(task[DEFAULT_TASK_CACHE_KEYS.Title], updatedTask[DEFAULT_TASK_CACHE_KEYS.Tags] ?? []);
				} else if (column === "status") {
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = sanitizeStatus(
						plugin.settings.data,
						task[DEFAULT_TASK_CACHE_KEYS.Title],
						value,
						plugin.settings.data.customStatuses.find((status) => status.symbol === value)?.type ?? statusTypeNames.TODO,
					);
				} else if (column === "priority") {
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = sanitizePriority(plugin.settings.data, task[DEFAULT_TASK_CACHE_KEYS.Title], Number(value));
				} else if (column === "time") {
					updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = sanitizeTime(plugin.settings.data, task[DEFAULT_TASK_CACHE_KEYS.Title], value);
				}
			}

			if (isTaskNote && column === "body") await handleTaskNoteBodyChange(plugin, task, updatedTask);
			else await persistTask(task, updatedTask, isTaskNote);
			endCellEdit();
		} catch (error) {
			new Notice(`Could not update ${columnLabel(column)}: ${String(error)}`);
			bugReporterManagerInsatance.addToLogs(
				240,
				String(error),
				"TableView.tsx/saveCellEdit",
			);
		} finally {
			setSavingTask(null);
		}
	};

	const columnLabel = (key: string) => tableViewData.columnStyles?.[key]?.label || columns.find((column) => column.key === key)?.label || key;
	const priorityDisplay = tableViewData.columnStyles?.[Key.Priority]?.priorityDisplay
		?? (tableViewData.columnStyles?.[Key.Priority]?.display === "compact" ? "icon" : "emoji-name");
	const iconOnly = (key: string) => (key === Key.Status && !!tableViewData.columnStyles?.[key]?.statusIconOnly)
		|| (key === Key.Priority && (priorityDisplay === "icon" || priorityDisplay === "emoji"));

	const columnWidth = (key: string) => {
		if (iconOnly(key)) return ICON_COLUMN_WIDTH;
		const width = tableViewData.columnWidths?.[key];
		return typeof width === "number" && Number.isFinite(width) ? clampWidth(width, key) : defaultColumnWidth(key);
	};
	const pinOffsets = new Map<string, number>();
	let pinnedWidth = SERIAL_COLUMN_WIDTH;
	for (const key of visibleColumns) {
		if (!pinnedKeys.has(key)) continue;
		pinOffsets.set(key, pinnedWidth);
		pinnedWidth += columnWidth(key);
	}
	const columnStyle = (key: string): React.CSSProperties => ({
		textAlign: iconOnly(key) ? "center" : tableViewData.columnStyles?.[key]?.align,
		left: pinOffsets.get(key),
	});
	const showHeaderMenu = (anchor: HTMLElement, key: string, event?: MouseEvent) => {
		const column = columns.find((entry) => entry.key === key);
		if (!column) return;
		const changeVisibility = (target: string, visible: boolean, patch?: Partial<TableViewConfig>) => {
			const next = setTableColumnVisible({ ...currentView, tableView: tableViewDataRef.current }, settings.taskProperties, target, visible);
			const config = { ...next.tableView, ...patch };
			updateTableViewData(config, false);
			onConfigChange(config, next.propertiesVisibleInUI);
		};
		const menu = buildTableHeaderMenu({
			column, config: tableViewData, hidden: columns.filter((entry) => !visibleColumns.includes(entry.key)),
			pinned: pinnedKeys.has(key), canHide: visibleColumns.length > 1, update: updateTableViewData,
			setPinned: () => {
				const next = new Set(pinnedKeys);
				if (!next.delete(key)) next.add(key);
				updateTableViewData({ pinnedColumns: [...next], pinFirstColumn: undefined });
			},
			add: (target, side) => {
				const order = orderedColumns.filter((entry) => entry !== target);
				order.splice(order.indexOf(key) + Number(side === "right"), 0, target);
				const next = new Set(pinnedKeys);
				if (pinnedKeys.has(key)) next.add(target);
				else next.delete(target);
				changeVisibility(target, true, { columnOrder: order, pinnedColumns: [...next], pinFirstColumn: undefined });
			},
			hide: () => changeVisibility(key, false),
		});
		if (event && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
		else {
			const rect = anchor.getBoundingClientRect();
			menu.showAtPosition({ x: rect.left, y: rect.bottom }, anchor.ownerDocument);
		}
	};
	const exportTable = async (format: "csv" | "markdown") => {
		const owner = tableContainerRef.current?.ownerDocument;
		if (!owner?.defaultView) return;
		const exportTasks = groups.length ? buildTableEntries(sortedTasks, groups, getCellValue, getDisplayValue, new Set(), tableViewData.groupDirections)
			.flatMap((entry) => entry.kind === "task" ? [entry.row] : []) : sortedTasks;
		const rows = [visibleColumns.map(columnLabel), ...exportTasks.map((task) => visibleColumns.map((key) => getDisplayValue(task, key)))];
		const content = formatTableExport(rows, format);
		try {
			if (format === "markdown") {
				await owner.defaultView.navigator.clipboard.writeText(content);
				new Notice("Markdown table copied.");
				return;
			}
			const filename = (currentView.viewName || "task-board").replace(/[^\p{L}\p{N} _-]/gu, "_");
			const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
			const link = owner.createElement("a");
			link.href = url;
			link.download = `${filename}.csv`;
			owner.body.appendChild(link);
			link.click();
			link.remove();
			owner.defaultView.setTimeout(() => URL.revokeObjectURL(url), 1000);
		} catch (error) {
			new Notice(`Could not export table: ${String(error)}`);
		}
	};


	const renderCellContent = (task: taskItem, column: string, value: string) => {
		if (progressColumn(column)) return <TableProgress {...getProgress(task, column)} width={columnWidth(column)} />;
		if (column === Key.Tags || column === Key.FrontMatterTags) {
			const lineTags = column === Key.Tags ? task.tags ?? [] : [];
			const frontmatterTags = task[Key.FrontMatterTags] ?? [];
			if (lineTags.length || frontmatterTags.length) return <span className="taskItemTags" ref={(element) => {
				if (element) renderTaskTagPills(element, lineTags, frontmatterTags, settings, settings.taskCardStyle);
			}} />;
		}
		if (value === "") return <span className="taskBoardTablePlaceholder">—</span>;
		const style = tableViewData.columnStyles?.[column];
		const mode = style?.colorMode ?? (column === "status" || column === "priority" ? column : "none");
		const status = settings.customStatuses.find(({ symbol }) => symbol === task.status);
		const priority = settings.customPriorities.find(({ rank }) => rank === task.priority);
		const tones = ["blue", "green", "orange", "purple"];
		const tone = mode === "status" ? (status ? chipColors[status.type] : undefined)
			: mode === "priority" ? (task.priority ? task.priority === 1 ? "orange" : "purple" : undefined)
				: mode === "value" ? tones[Math.abs(Array.from(value).reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) | 0, 0)) % tones.length] : undefined;
		if (column === Key.Status) {
			const compact = iconOnly(column);
			const showSymbol = !compact && !isTaskNoteFor(task) && settings.taskCardStyle === taskCardStyleNames.EMOJI;
			return <span className={compact ? "taskBoardTableIconValue" : "taskBoardTableChip"} data-tone={tone}
				style={mode === "status" && status?.color ? { "--tb-table-tone": status.color } as React.CSSProperties : undefined}>
				{showSymbol ? task.status.trim() && <span aria-hidden="true">{task.status}</span>
					: <TableIcon icon={status?.lucideIcon || (status && statusIcons[status.type]) || "circle"} />}
				{!compact && value}
			</span>;
		}
		if (column === Key.Priority) {
			const icon = <TableIcon icon={priority?.lucideIcon || priorityIcons[task.priority ?? 0] || "flag"} />;
			const emoji = priority?.emoji && <span aria-hidden="true">{priority.emoji}</span>;
			if (priorityDisplay === "emoji-name") return <span className="taskBoardTablePlainValue">{emoji}{value}</span>;
			if (priorityDisplay === "emoji") return <span className="taskBoardTablePlainValue">{emoji || "—"}</span>;
			return <span className={priorityDisplay === "icon" ? "taskBoardTableIconValue" : "taskBoardTableChip"} data-tone={tone}
				style={mode === "priority" && priority?.color ? { "--tb-table-tone": priority.color } as React.CSSProperties : undefined}>
				{priorityDisplay !== "name" && icon}{priorityDisplay !== "icon" && value}
			</span>;
		}
		if (style?.display === "compact") {
			const Icon = column === "priority" ? ArrowUp
				: dateColumns.has(column) || column === "dueCountdown" ? CalendarDays : column === "tags" ? Tag : Type;
			return <span className="taskBoardTableChip" data-tone={tone}><Icon size={14} aria-hidden="true" /></span>;
		}
		if (column === "trackedTime" && tableViewData.trackedTimeDisplay === "sessions") {
			const sessions = task.timeEntries?.slice(1).flatMap((entry) => {
				if (!("startTime" in entry) || !entry.endTime) return [];
				const start = Date.parse(entry.startTime), end = Date.parse(entry.endTime);
				return Number.isFinite(start) && Number.isFinite(end) && end >= start ? [formatTrackedTime(sessionSeconds(start, end, entry.pauseTotal))] : [];
			}) ?? [];
			if (sessions.length) return <span className="taskBoardTableChips">{sessions.map((duration, index) =>
				<span className="taskBoardTableChip" key={index}>{duration}</span>)}</span>;
		}
		const values = task[column];
		if ((properties.get(column)?.type === PropertyTypeConfig.list || column === "frontmatterTags") && Array.isArray(values)) {
			return <span className="taskBoardTableChips">{values.filter((item) => typeof item === "string").map((item, index) => <span className="taskBoardTableChip" data-tone={tone} key={index}>{item}</span>)}</span>;
		}
		if (dateColumns.has(column) || column === "dateModified" || column === "dueCountdown"
			|| properties.get(column)?.type === PropertyTypeConfig.date || properties.get(column)?.type === PropertyTypeConfig.dateTime) {
			const countdown = column === "dueCountdown" ? getCellValue(task, column)
				: column === "dueDate" && !finished.has(task) && typeof task.dueDate === "number"
					? calendarDay(task.dueDate, properties.get(column)?.type === PropertyTypeConfig.date) - today : "";
			const overdue = typeof countdown === "number" && countdown < 0;
			return <span className={`taskBoardTableDate${overdue ? " is-overdue" : ""}`} aria-label={overdue ? "Overdue" : undefined}><CalendarDays size={13} /> {tone ? <span className="taskBoardTableChip" data-tone={tone}>{value}</span> : value}</span>;
		}
		return tone ? <span className="taskBoardTableChip" data-tone={tone}>{value}</span> : <span>{value}</span>;
	};


	const usesTagColor = visibleColumns.some((key) => tableViewData.columnStyles?.[key]?.colorMode === "tag");
	const dataWidth = visibleColumns.reduce((sum, column) => sum + columnWidth(column), 0);
	const columnCount = visibleColumns.length + 1;
	let serial = 0;
	const displayedCount = visibleEntries.filter((entry) => entry.kind === "task").length;
	return (
		<div className={`taskBoardTableView${tableViewData.wrapText === false ? " taskBoardTableView--noWrap" : ""}${tableViewData.compact ? " taskBoardTableView--compact" : ""}${tableViewData.striped ? " taskBoardTableView--striped" : ""}`}>
			{toolbarHost && createPortal(<TableToolbar ganttDates={ganttDates} columns={columns} config={tableViewData} rules={sortRules} groups={groups}
				onConfig={updateTableViewData} canExport={sortedTasks.length > 0} onExport={(format) => void exportTable(format)} />, toolbarHost)}
			<div className={`taskBoardTableSplit${showGantt ? " has-gantt" : ""}`}
				style={{ "--tb-gantt-pane-width": `${ganttWidth}%` } as React.CSSProperties}>
				<div className="taskBoardTableViewScrollContainer" ref={tableContainerRef} onScroll={(event) => loadNearBottom(event.currentTarget)}>
					<table className="taskBoardTable" data-pinned="" aria-label={currentView.viewName || "Tasks"} style={{ width: dataWidth + SERIAL_COLUMN_WIDTH }}>
						<colgroup>
							<col style={{ width: SERIAL_COLUMN_WIDTH }} />
							{visibleColumns.map((column) => <col key={column} style={{ width: columnWidth(column) }} />)}
						</colgroup>
						<thead><tr ref={headerRowRef}>
							<th scope="col" data-table-pin="" className="taskBoardTableSerial" aria-label="Row number">#</th>
							{visibleColumns.map((column) => {
								const sortIndex = sortRules.findIndex((rule) => rule.column === column);
								const direction = sortRules[sortIndex]?.direction;
								return <th key={column} scope="col" data-column-key={column} style={columnStyle(column)}
									onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); showHeaderMenu(event.currentTarget, column, event.nativeEvent); }}
									onKeyDown={(event) => {
										if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
										event.preventDefault();
										showHeaderMenu(event.currentTarget, column);
									}}
									data-tone={tableViewData.columnStyles?.[column]?.color}
									data-table-pin={pinOffsets.has(column) ? "" : undefined}
									aria-sort={sortIndex === 0 ? direction === "desc" ? "descending" : "ascending" : undefined}>
									<div className="taskBoardTableHeaderCell" data-align={tableViewData.columnStyles?.[column]?.align}>
										<GripVertical className="taskBoardTableDragHandle" size={14} aria-hidden="true" />
										<button type="button" className={`taskBoardTableSortButton${iconOnly(column) ? " is-icon-only" : ""}`} aria-keyshortcuts="Shift+F10" onClick={(event) => handleSort(column, event.shiftKey)}
											aria-label={`Sort by ${columnLabel(column)} (Shift-click to add a sort rule)`}>
											<TableIcon icon={catalog.find((field) => field.key === column)?.icon ?? "list"} />
											{!iconOnly(column) && <span>{columnLabel(column)}</span>}
											{!iconOnly(column) && direction && (direction === "asc" ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
											{!iconOnly(column) && direction && sortRules.length > 1 && <small>{sortIndex + 1}</small>}
										</button>
										<button type="button" className="taskBoardTableHeaderMenuButton" aria-label={`Column options for ${columnLabel(column)}`}
											aria-haspopup="menu" onClick={(event) => showHeaderMenu(event.currentTarget, column)}>
											<MoreVertical size={14} aria-hidden="true" />
										</button>
									</div>
									{!iconOnly(column) && <span className="taskBoardTableResizeHandle" role="separator" aria-orientation="vertical" aria-label={`Resize ${columnLabel(column)} column`}
										aria-valuemin={minimumWidth(column)} aria-valuemax={MAX_COLUMN_WIDTH} aria-valuenow={columnWidth(column)} tabIndex={0}
										onPointerDown={(event) => handleResizeStart(column, event)} onKeyDown={(event) => handleResizeKeyDown(column, event)} />}
								</th>;
							})}
						</tr></thead>
						<tbody>
							{visibleEntries.map((entry) => {
								if (entry.kind === "group") {
									const isCollapsed = collapsed.has(entry.key);
									return <tr className="taskBoardTableGroup" key={entry.key}><td colSpan={columnCount}>
										<button type="button" aria-expanded={!isCollapsed} onClick={() => setCollapsed((current) => {
											const next = new Set(current);
											if (!next.delete(entry.key)) next.add(entry.key);
											return next;
										})} data-depth={entry.depth}>
											{isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
											<strong>{entry.label}</strong><span className="taskBoardTableGroupCount">{entry.rows.length}</span>
										</button>
									</td></tr>;
								}
								if (entry.kind !== "task") return null;
								const task = entry.row;
								const rowNumber = ++serial;
								const tagColor = usesTagColor ? getTagColor(task) : undefined;
								const key = taskRowKey(task);
								return <tr key={key} className="taskBoardTableTaskRow" data-hovered={showGantt && hoveredTask === key ? "" : undefined}
									onPointerEnter={() => { if (showGantt) setHoveredTask(key); }}
									onPointerLeave={() => { if (showGantt) leaveTask(key); }} onDoubleClick={(event) => {
									const target = event.target as HTMLElement;
									if (!target.closest("button, input, select, textarea, a, .taskBoardTableEditor")) openEditor(task);
								}}>
									<td className="taskBoardTableSerial" data-table-pin="">
										<button type="button" className="taskBoardTableSerialEdit"
											aria-label={`Row ${rowNumber}: Open task editor for ${getDisplayValue(task, "title")}`}
											onClick={() => openEditor(task)}>
											<span className="taskBoardTableSerialNumber" aria-hidden="true">{rowNumber}</span>
											<Pencil size={14} className="taskBoardTableSerialPencil" aria-hidden="true" />
										</button>
									</td>
									{visibleColumns.map((column) => {
										const value = getDisplayValue(task, column);
										const editable = isEditable(task, column);
										const tagTone = tableViewData.columnStyles?.[column]?.colorMode === "tag" &&
											(column !== Key.Priority || priorityDisplay !== "emoji-name") ? tagColor : undefined;
										return <td key={column} data-tag-tone={tagTone ? "" : undefined} data-tone={tableViewData.columnStyles?.[column]?.color}
											data-table-pin={pinOffsets.has(column) ? "" : undefined}
											style={tagTone ? { ...columnStyle(column), "--tb-table-tone": tagTone } as React.CSSProperties : columnStyle(column)}>
											{column === "filePath" ? <button type="button" className="taskBoardTableSource" aria-label={`Open source for ${getDisplayValue(task, "title")}`}
												onClick={(event) => void openSource(task, event.ctrlKey || event.metaKey)}><FileText size={14} /><span>{task.filePath.split("/").pop()?.replace(/\.md$/i, "") || "Open source"}</span><ExternalLink size={12} /></button>
												: column === Key.TaskLocation && value ? <button type="button" className="taskBoardTableSource"
													onClick={(event) => void openSource(task, event.ctrlKey || event.metaKey)}>{value}</button>
													: column === Key.BlockedByTasks ? <div className="taskBoardTableDependencyActions">
														{[...new Set(task[Key.BlockedByTasks] ?? [])].map((id) => {
															const blocker = cachedTasksById.get(id);
															return <React.Fragment key={id}> <div className="taskBoardTableDependencyChip">
																{blocker ? <button type="button" className="taskBoardTableChip" aria-label={getDisplayValue(blocker, "title")}
																	onClick={() => openEditor(blocker)}>{id}</button>
																	: <span className="taskBoardTableChip" aria-label="Task not found">{id}</span>}
																{/* Remove button has been disabled until futher notice */}
																{/* <button type="button" className="taskBoardTableDependencyRemove" aria-label={`Remove dependency ${id}`}
																	disabled={!!savingTask} onClick={() => void changeDependency(task, id)}><X size={12} /></button> */}
															</div>
															</React.Fragment>;
														})}
														<button type="button" className="taskBoardTableCellButton taskBoardTableDependencyAdd" aria-label={`Add blocking task for ${getDisplayValue(task, "title")}`}
															disabled={!!savingTask} onClick={() => selectDependency(task)}><Plus size={14} /></button>
													</div>
														: editable ? <>
															<button type="button" className={`taskBoardTableCellButton${column === "title" ? " is-title" : ""}`}
																onClick={(event) => beginCellEdit(task, column, event.currentTarget)}>{renderCellContent(task, column, value)}</button>
														</> : <span>{renderCellContent(task, column, value)}</span>}
										</td>;
									})}
								</tr>;
							})}
						</tbody>
					</table>
					{!sortedTasks.length && <div className="taskBoardTableEmpty">
						<SearchX size={25} /><strong>No tasks to display</strong>
					</div>}
				</div>
				{showGantt && <>
					<GanttDivider width={ganttWidth} paneId={ganttPaneId} onPreview={setGanttWidthDraft}
						onCommit={(ganttWidthPercent) => updateTableViewData({ ganttWidthPercent })} />
					<TableGantt rows={ganttRows} hoveredTask={hoveredTask} onHoverTask={setHoveredTask} onLeaveTask={leaveTask} paneId={ganttPaneId} tableRef={tableContainerRef} fields={ganttFields}
						today={today} disabled={!!savingTask} onLink={(source, target) => {
							setSavingTask(target);
							void addTaskDependency(plugin, source, target)
								.catch((error: unknown) => new Notice(`Could not add dependency: ${String(error)}`))
								.finally(() => setSavingTask(null));
						}} onSchedule={(task, range) => void saveGanttRange(task, range)} onOpenEditor={openEditor} onTaskMenu={(task, event) => showTaskContextMenu(plugin, task, event)} />
				</>}
			</div>
			{editingCell && editTriggerRef.current && <TableCellEditor
				anchor={editTriggerRef.current}
				label={`Edit ${columnLabel(editingCell.column)} for ${getDisplayValue(editingCell.task, "title")}`}
				value={editingCell.value}
				column={editingCell.column}
				type={properties.get(editingCell.column)?.type}
				options={editingCell.column === "priority" ? priorityOptions(settings.customPriorities, "None")
					: editingCell.column === "status" ? settings.customStatuses.map((status) => statusOption(status))
						: properties.get(editingCell.column)?.type === PropertyTypeConfig.boolean ? booleanOptions : undefined}
				saving={!!savingTask}
				onChange={(value) => setEditingCell((current) => current ? { ...current, value } : current)}
				onSave={() => void saveCellEdit()}
				onCancel={endCellEdit}
				onDismiss={() => setEditingCell(null)} />}
			{hasSummaries && <TableSummaryDock rows={sortedTasks} entries={summaryEntries} columns={summaryColumns}
				read={getCellValue} onClose={() => {
					const header = Array.from(headerRowRef.current?.querySelectorAll<HTMLTableCellElement>("th[data-column-key]") ?? [])
						.find((cell) => cell.dataset.columnKey === summaryColumns[0]?.key);
					updateTableViewData({ summaries: {}, showTotals: false });
					header?.querySelector<HTMLButtonElement>(".taskBoardTableHeaderMenuButton")?.focus();
				}} />}
			<div className="taskBoardTableFooter">
				{summaryColumns.length > 0 && <button type="button" aria-expanded={hasSummaries}
					onClick={() => updateTableViewData({ showTotals: !hasSummaries })}>Summaries</button>}
				<span aria-live="polite">{sortedTasks.length} {sortedTasks.length === 1 ? "task" : "tasks"} <span aria-hidden="true">·</span> {completedCount} completed</span>
				{entries.length > rowLimit && <button type="button" onClick={() => setRowLimit((limit) => limit + ROWS_PER_BATCH)}>Load more <small>({displayedCount} tasks shown)</small></button>}
				<span className="taskBoardTableFooterHint">{showGantt ? "Drag to schedule · Ctrl + scroll to zoom" : "Select a cell to edit"}</span>
			</div>
		</div>
	);
};

export default memo(TableView);
