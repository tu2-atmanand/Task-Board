import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, ListTodo } from "lucide-react";
import type TaskBoard from "../../../../main.js";
import type { ListViewConfig, TaskBoardViewType } from "../../../interfaces/BoardConfigs.js";
import type { taskItem, taskJsonMerged } from "../../../interfaces/TaskItem.js";
import TaskListItem, { type TaskListDisclosure } from "../../components/task_list_item/TaskListItem.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import { cleanTaskTitleLegacy } from "../../../utils/task_line/TaskContentFormatter.js";
import { formatDateStringAsPerSettings, formatDateTimeAsPerSettings } from "../../../utils/DateTimeCalculations.js";
import { getTableColumns } from "../TableView/TableColumns.js";
import { buildTableEntries, getTableSortRules, sortTableRows, type TableValue } from "../TableView/TableModel.js";
import { TableToolbar } from "../TableView/TableToolbar.js";

interface ListViewProps {
	plugin: TaskBoard;
	currentView: TaskBoardViewType;
	tasks: taskJsonMerged;
	toolbarHost: HTMLElement | null;
	onConfigChange: (config: ListViewConfig) => void;
}

const EMPTY_CONFIG: ListViewConfig = {};
const OVERSCAN = 600;
const ESTIMATED_TASK_HEIGHT = 56;
const ESTIMATED_GROUP_HEIGHT = 36;

function rowAtOffset(offsets: number[], offset: number) {
	let start = 0;
	let end = offsets.length - 1;
	while (start < end) {
		const middle = Math.floor((start + end) / 2);
		if (offsets[middle + 1] <= offset) start = middle + 1;
		else end = middle;
	}
	return start;
}

const ListView: React.FC<ListViewProps> = ({ plugin, currentView, tasks, toolbarHost, onConfigChange }) => {
	const settings = plugin.settings.data;
	const config = currentView.listView ?? EMPTY_CONFIG;
	const configRef = useRef(config);
	useLayoutEffect(() => { configRef.current = config; }, [config]);
	const updateConfig = (updates: Partial<ListViewConfig>) => {
		const next = { ...configRef.current, ...updates };
		configRef.current = next;
		onConfigChange(next);
	};
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
	const rootRef = useRef<HTMLDivElement>(null);
	const rowsRef = useRef<HTMLElement>(null);
	const disclosure = useRef(new Map<string, TaskListDisclosure>());
	const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
	const [viewport, setViewport] = useState({ top: 0, height: 0 });
	const fields = useMemo(() => {
		const properties = new Set<string>([Key.Title, Key.Status, Key.Priority, Key.Tags, Key.FilePath]);
		for (const property of settings.taskProperties) {
			if (![Key.Body, Key.SubTasks, Key.TaskLocation].some((key) => key === property.key)) properties.add(property.key);
		}
		return getTableColumns(settings.taskProperties).filter(({ key }) => properties.has(key));
	}, [settings.taskProperties]);
	const fieldKeys = useMemo(() => fields.map(({ key }) => key), [fields]);
	const rules = useMemo(() => getTableSortRules(config, fieldKeys), [config, fieldKeys]);
	const groups = useMemo(() => [...new Set(config.groupBy)].filter((key) => fieldKeys.includes(key)).slice(0, 2), [config, fieldKeys]);
	const propertyTypes = useMemo(() => new Map(settings.taskProperties.map(({ key, type }) => [key, type])), [settings.taskProperties]);

	const readValue = useCallback((task: taskItem, key: string): TableValue => {
		if (key === Key.Title) return cleanTaskTitleLegacy(task, settings.usePipeToSeparateProperties, settings);
		if (key === Key.Tags) {
			return [...new Set([...(task.tags ?? []), ...(task.frontmatterTags ?? [])]
				.map((tag) => tag.replace(/^#/, "")))].sort().join(", ");
		}
		const value = task[key];
		if (typeof value === "number") return Number.isFinite(value) ? value : "";
		if (typeof value === "string" || typeof value === "boolean") return value;
		if (value == null) return "";
		return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? value.join(", ") : JSON.stringify(value);
	}, [settings, settings.usePipeToSeparateProperties]);

	const displayValue = useCallback((task: taskItem, key: string) => {
		const value = readValue(task, key);
		if (key === Key.Status) return settings.customStatuses.find(({ symbol }) => symbol === value)?.name ?? String(value);
		if (key === Key.Priority) return settings.customPriorities.find(({ rank }) => rank === value)?.name ?? String(value);
		if (typeof value === "number") {
			if (propertyTypes.get(key) === PropertyTypeConfig.date) return formatDateStringAsPerSettings(value, settings.dateFormat);
			if (propertyTypes.get(key) === PropertyTypeConfig.dateTime) return formatDateTimeAsPerSettings(value, settings.dateTimeFormat);
		}
		return String(value);
	}, [readValue, settings, propertyTypes]);

	const sorted = useMemo(() => sortTableRows([...tasks.Pending, ...tasks.Completed], rules, readValue), [tasks, rules, readValue]);
	const entries = useMemo(() => buildTableEntries(sorted, groups, readValue, displayValue, collapsed, config.groupDirections)
		.map((entry) => ({ entry, key: entry.kind === "task" ? `task:${entry.row.id}` : `group:${entry.key}` })),
	[sorted, groups, readValue, displayValue, collapsed, config.groupDirections]);

	const offsets = useMemo(() => {
		const positions = [0];
		for (const { entry, key } of entries) {
			const estimate = entry.kind === "task" ? ESTIMATED_TASK_HEIGHT : ESTIMATED_GROUP_HEIGHT;
			positions.push(positions[positions.length - 1] + (heights.get(key) ?? estimate));
		}
		return positions;
	}, [entries, heights]);
	const first = rowAtOffset(offsets, Math.max(0, viewport.top - OVERSCAN));
	const end = viewport.height
		? Math.min(entries.length, rowAtOffset(offsets, viewport.top + viewport.height + OVERSCAN) + 1)
		: Math.min(entries.length, 50);
	const start = Math.min(first, end);

	const measureViewport = useCallback((element: HTMLDivElement) => {
		setViewport((previous) => previous.top === element.scrollTop && previous.height === element.clientHeight
			? previous : { top: element.scrollTop, height: element.clientHeight });
	}, []);

	useLayoutEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		root.scrollTop = 0;
		measureViewport(root);
	}, [rules, groups, measureViewport]);
	useLayoutEffect(() => setCollapsed(new Set()), [groups]);

	useLayoutEffect(() => {
		const root = rootRef.current;
		const Observer = root?.ownerDocument.defaultView?.ResizeObserver;
		if (!root || !Observer) return;
		let width = root.clientWidth;
		const observer = new Observer(() => {
			if (root.clientWidth !== width) {
				width = root.clientWidth;
				setHeights(new Map());
			}
			measureViewport(root);
		});
		observer.observe(root);
		return () => observer.disconnect();
	}, [measureViewport]);

	useLayoutEffect(() => {
		const container = rowsRef.current;
		const Observer = container?.ownerDocument.defaultView?.ResizeObserver;
		if (!container || !Observer) return;
		const observer = new Observer((changes) => {
			const measured = changes.map(({ target }) => {
				const row = target as HTMLElement;
				return [row.dataset.listRowKey!, row.getBoundingClientRect().height] as const;
			});
			setHeights((previous) => {
				if (measured.every(([key, height]) => previous.get(key) === height)) return previous;
				const next = new Map(previous);
				for (const [key, height] of measured) next.set(key, height);
				return next;
			});
		});
		for (const row of Array.from(container.children)) {
			if (row.hasAttribute("data-list-row-key")) observer.observe(row);
		}
		return () => observer.disconnect();
	}, [entries, start, end]);

	return (
		<div className="taskBoardListView">
			{toolbarHost && createPortal(<TableToolbar arrangeOnly columns={fields} config={config}
				rules={rules} groups={groups} onConfig={updateConfig} />, toolbarHost)}
			<div className="taskBoardListContent" ref={rootRef} onScroll={(event) => measureViewport(event.currentTarget)}>
				{entries.length ? (
					<section className="taskBoardListTasks" ref={rowsRef}
						style={{ paddingBlockStart: offsets[start], paddingBlockEnd: offsets[entries.length] - offsets[end] }}>
						{entries.slice(start, end).map(({ entry, key }) => {
							if (entry.kind === "group") {
								const closed = collapsed.has(entry.key);
								return <div key={key} data-list-row-key={key} className="taskBoardListGroup"
									style={{ paddingInlineStart: (entry.depth - 1) * 16 }}>
									<button type="button" aria-expanded={!closed} onClick={() => setCollapsed((previous) => {
										const next = new Set(previous);
										if (next.has(entry.key)) next.delete(entry.key);
										else next.add(entry.key);
										return next;
									})}>
										{closed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
										<strong>{entry.label}</strong><span className="taskBoardTableGroupCount">{entry.rows.length}</span>
									</button>
								</div>;
							}
							let state = disclosure.current.get(key);
							if (!state) {
								state = {};
								disclosure.current.set(key, state);
							}
							return <div key={key} data-list-row-key={key} style={{ paddingInlineStart: (groups.length -1) * 16 }}>
								<TaskListItem plugin={plugin} task={entry.row} propertiesVisibleInUI={currentView.propertiesVisibleInUI} disclosure={state} />
							</div>;
						})}
					</section>
				) : (
					<div className="taskBoardListEmpty">
						<ListTodo size={28} aria-hidden="true" />
						<strong>No tasks to show</strong>
						<span>Try another filter or add a task to this board.</span>
					</div>
				)}
			</div>
		</div>
	);
};

export default ListView;
