import { TaskFocusProgress } from "../TaskFocusProgress.js";
import React, { useId, useState } from "react";
import { Notice, setIcon } from "obsidian";
import type TaskBoard from "../../../../main.js";
import {
	DEFAULT_TASK_CACHE_KEYS,
	getAllUIVisibleTaskProperties,
	taskCardStyleNames,
} from "../../../interfaces/Enums.js";
import type {
	globalSettingsData,
	SupportedPropertiesConfig,
} from "../../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import {
	getTaskCardFooterProperties,
	renderTaskCardFooter,
	type TaskCardFooterPropertyValue,
} from "../../components/task_card/TaskCardFooter.js";
import { cleanTaskTitleLegacy } from "../../../utils/task_line/TaskContentFormatter.js";
import { isTaskNotePresentInTags } from "../../../utils/task_note/TaskNoteUtils.js";
import { getStatusNameFromStatusSymbol } from "../../../utils/TaskItemUtils.js";
import { bugReporterManagerInsatance } from "../../../core/managers/BugReporter.js";
import { normalizeTaskIconValue } from "../../modals/icon_picker/index.js";
import { TaskProgress, TaskProgressSection, useBlockingTasks } from "../TaskProgress.js";
import { showTaskContextMenu } from "../../menus/TaskContextMenu.js";
import { checkboxStateSwitcher, isTaskCompleted } from "../../../utils/CheckBoxUtils.js";
import { TaskRegularExpressions } from "../../../utils/regular_expressions/TasksPluginRegularExpr.js";
import { updateTaskItemStatus } from "../../../utils/UserTaskEvents.js";
import { handleSubTasksChange } from "../../../utils/task_line/TaskLineEventHandlers.js";
import { handleTaskNoteBodyChange } from "../../../utils/task_note/TaskNoteEventHandlers.js";
import { t } from "../../../utils/lang/helper.js";

import { renderTaskTagPills } from "../TaskTagPills.js";

interface DisclosureOverride { defaultOpen: boolean; open: boolean }
export interface TaskListDisclosure {
	subtasks?: DisclosureOverride;
	blockers?: DisclosureOverride;
}

interface TaskListItemProps {
	plugin: TaskBoard;
	task: taskItem;
	variant?: "list" | "inline";
	propertiesVisibleInUI?: string[];
	disclosure?: TaskListDisclosure;
}

function getTaskListItemProperties(
	task: taskItem,
	settings: globalSettingsData,
	properties: SupportedPropertiesConfig[],
): TaskCardFooterPropertyValue[] {
	const byKey = new Map(
		getTaskCardFooterProperties(
			task,
			settings,
			properties.map((property) => property.key),
		).map((value) => [value.property.key, value]),
	);

	return properties.flatMap((property) => {
		if (
			property.key === DEFAULT_TASK_CACHE_KEYS.Title ||
			property.key === DEFAULT_TASK_CACHE_KEYS.Body ||
			property.key === DEFAULT_TASK_CACHE_KEYS.TaskLocation ||
			property.key === DEFAULT_TASK_CACHE_KEYS.LegacyID
		) {
			return [];
		}

		if (property.key === DEFAULT_TASK_CACHE_KEYS.ID) {
			return task[DEFAULT_TASK_CACHE_KEYS.LegacyID]
				? [
						{
							property,
							value: task[DEFAULT_TASK_CACHE_KEYS.LegacyID],
						},
					]
				: [];
		}

		const footerValue = byKey.get(property.key);
		return footerValue ? [footerValue] : [];
	});
}

const TaskListItem: React.FC<TaskListItemProps> = ({
	plugin,
	task,
	variant = "list",
	propertiesVisibleInUI,
	disclosure,
}) => {
	const settings = plugin.settings.data;
	const style = settings.taskCardStyle;
	const keys = DEFAULT_TASK_CACHE_KEYS;
	const inline = variant === "inline";
	const visibleKeys = new Set(propertiesVisibleInUI ?? getAllUIVisibleTaskProperties(settings.taskProperties));
	const configured = new Map(settings.taskProperties.map((property) => [property.key, property]));
	const properties = inline
		? settings.taskProperties.filter((property) => !property.hidePropertyInNotesForInlineTasks && property.key !== keys.Status)
			.sort((first, second) => first.rank - second.rank)
		: [...visibleKeys].flatMap((key) => {
			const property = configured.get(key);
			return property ? [property] : [];
		});
	const title = !inline || properties.some((property) => property.key === keys.Title)
		? cleanTaskTitleLegacy(task, settings.usePipeToSeparateProperties, settings)
		: "";
	const status = settings.customStatuses.find((candidate) => candidate.symbol === task.status);
	const statusIcon = normalizeTaskIconValue(status?.lucideIcon);
	const isTaskNote = isTaskNotePresentInTags(settings.taskNoteIdentifierTag, task.tags ?? []);
	const showTags = properties.some((property) => property.key === keys.Tags);
	const distinctTags = new Set<string>();
	const uniqueTags = (tags: string[] = []) => tags.flatMap((tag) => {
		const value = tag.startsWith("#") ? tag : `#${tag}`;
		const key = value.toLowerCase();
		if (!tag || distinctTags.has(key)) return [];
		distinctTags.add(key);
		return [value];
	});
	const lineTags = showTags ? uniqueTags(task.tags) : [];
	const frontmatterTags = showTags ? uniqueTags(task.frontmatterTags) : [];
	const displayProperties = getTaskListItemProperties(task, settings, properties);
	const footerOptions = { cardLoadingAnimation: false, propertiesVisibleInUI: [...visibleKeys] };
	const tags = (lineTags.length > 0 || frontmatterTags.length > 0) ? (
		<span className="taskBoardTaskListItem__tags" ref={(element) => {
			if (element) renderTaskTagPills(element, lineTags, frontmatterTags, settings, style);
		}} />
	) : null;
	const tagsIndex = properties.findIndex(({ key }) => key === keys.Tags);
	const beforeTags = new Set(properties.slice(0, tagsIndex < 0 ? properties.length : tagsIndex).map(({ key }) => key));
	const leading = displayProperties.filter(({ property }) => beforeTags.has(property.key));
	const trailing = displayProperties.filter(({ property }) => !beforeTags.has(property.key));

	const showSubtasks = !inline && (visibleKeys.has(keys.SubTasks) || visibleKeys.has(keys.SubTasksMinimized));
	const showBlockers = !inline && (visibleKeys.has(keys.BlockedByTasks) || visibleKeys.has(keys.BlockedByTasksMinized));
	const subtasks = showSubtasks ? (task.body ?? []).flatMap((line, index) => {
		const match = line.match(TaskRegularExpressions.taskRegex);
		return match ? [{ index, line, symbol: match[3], title: match[4].trim() }] : [];
	}) : [];
	const blockerIds = showBlockers ? task[keys.BlockedByTasks] : undefined;
	const blockers = useBlockingTasks(plugin, blockerIds);
	const subtasksId = useId();
	const blockersId = useId();
	const expandSubtasks = showSubtasks && visibleKeys.has(keys.SubTasks);
	const expandBlockers = showBlockers && visibleKeys.has(keys.BlockedByTasks);
	const [subtaskOverride, setSubtaskOverride] = useState<DisclosureOverride | undefined>(disclosure?.subtasks);
	const [blockerOverride, setBlockerOverride] = useState<DisclosureOverride | undefined>(disclosure?.blockers);
	const subtasksOpen = subtaskOverride?.defaultOpen === expandSubtasks ? subtaskOverride.open : expandSubtasks;
	const blockersOpen = blockerOverride?.defaultOpen === expandBlockers ? blockerOverride.open : expandBlockers;
	const completedSubtasks = subtasks.filter(({ line }) => isTaskCompleted(line, false, plugin.settings)).length;
	const completedBlockers = blockers.filter((blocker) =>
		blocker && isTaskCompleted(blocker.status, true, plugin.settings),
	).length;

	const toggleStatus = (target: taskItem) => {
		const { newSymbol } = checkboxStateSwitcher(settings.customStatuses, target.status);
		void updateTaskItemStatus(plugin, target, target, newSymbol);
	};

	const toggleSubtask = (index: number, symbol: string) => {
		const { newSymbol } = checkboxStateSwitcher(settings.customStatuses, symbol);
		const body = (task.body ?? []).map((line, lineIndex) => lineIndex === index
			? line.replace(`[${symbol}]`, () => `[${newSymbol}]`)
			: line);
		const updatedTask = { ...task, body };
		if (isTaskNote) void handleTaskNoteBodyChange(plugin, task, updatedTask);
		else handleSubTasksChange(plugin, task, updatedTask);
	};

	const openEditor = async () => {
		try {
			const modals = await import("../../modals/OpenModals.js");
			if (isTaskNote) {
				modals.openEditTaskNoteModal(plugin, task);
			} else {
				modals.openEditTaskModal(plugin, task);
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				149,
				String(error),
				"TaskListItem/openEditor",
			);
			new Notice(`Unable to open task: ${String(error)}`, 8000);
		}
	};

	const statusLabel =
		status?.name ??
		getStatusNameFromStatusSymbol(
			task[DEFAULT_TASK_CACHE_KEYS.Status],
			settings.customStatuses,
		);
	const statusSymbol = task[DEFAULT_TASK_CACHE_KEYS.Status];

	const statusControl = inline ? (
		settings.taskProperties.some((property) =>
			property.key === keys.Status && !property.hidePropertyInNotesForInlineTasks,
		) && (
			<span
				className="taskBoardTaskListItem__status"
				style={{ color: status?.color }}
				ref={(element) => {
					if (!element || style !== taskCardStyleNames.ICONS) return;
					element.empty();
					setIcon(element, statusIcon || "circle");
				}}
			>
				{style === taskCardStyleNames.ICONS ? null : style === taskCardStyleNames.EMOJI
					? ({ x: "✓", X: "✓", "/": "◐", "-": "–" }[statusSymbol] ?? "○")
					: statusLabel}
			</span>
		)
	) : (
		<>
			{visibleKeys.has(keys.Checkbox) && (
				<input type="checkbox" className="taskBoardTaskListItem__status taskItemCheckbox"
					checked={statusSymbol !== " "} data-task={statusSymbol}
					onClick={(event) => event.stopPropagation()} onChange={() => toggleStatus(task)} />
			)}
			{visibleKeys.has(keys.CheckboxIcon) && (
				<button type="button" className="taskBoardTaskListItem__status taskItemCheckboxIcon"
					onClick={(event) => { event.stopPropagation(); toggleStatus(task); }}>
					<span className="taskItemCustomStatusIcon" style={{ color: status?.color }}
						ref={(element) => { if (element) setIcon(element, statusIcon || "circle"); }} />
				</button>
			)}
		</>
	);

	const Root = inline ? "span" : "div";
	return (
		<Root
			className={`taskBoardTaskListItem taskBoardTaskListItem--${variant} taskBoardTaskListItem--${style}`}
			onContextMenu={(event) => showTaskContextMenu(plugin, task, event)}
		>
			<span className="taskBoardTaskListItem__row" onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void openEditor();
			}}>
				{statusControl}
				<span className="taskBoardTaskListItem__content">
					<span className="taskBoardTaskListItem__title" role="button" tabIndex={0} onKeyDown={(event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								event.stopPropagation();
								void openEditor();
							}
						}}>
						{title}
					</span>
					<span className={`taskBoardTaskListItem__properties${settings.taskListPropertiesOnNewLine === false ? "" : " is-on-new-line"}`}>
						{leading.length > 0 && renderTaskCardFooter(footerOptions, leading, style, "span")}
						{tags}
						{trailing.length > 0 && renderTaskCardFooter(footerOptions, trailing, style, "span")}
						{!inline && isTaskNote && visibleKeys.has(keys.PomodoroProgress) && <TaskFocusProgress plugin={plugin} path={task.filePath} />}
						{subtasks.length > 0 && (
							<TaskProgress label={t("sub-tasks")} completed={completedSubtasks} total={subtasks.length}
								expanded={subtasksOpen} controls={subtasksId}
								onToggle={() => {
									const override = { defaultOpen: expandSubtasks, open: !subtasksOpen };
									if (disclosure) disclosure.subtasks = override;
									setSubtaskOverride(override);
								}} />
						)}
						{!!blockerIds?.length && (
							<TaskProgress label={t("blocked-by-tasks")} completed={completedBlockers} total={blockerIds.length}
								expanded={blockersOpen} controls={blockersId}
								onToggle={() => {
									const override = { defaultOpen: expandBlockers, open: !blockersOpen };
									if (disclosure) disclosure.blockers = override;
									setBlockerOverride(override);
								}} />
						)}
					</span>
				</span>
			</span>

			{subtasks.length > 0 && (
				<TaskProgressSection id={subtasksId} expanded={subtasksOpen}>
					<span className="taskBoardTaskListItem__children" role="group" aria-label={t("sub-tasks")}>
						{subtasks.map(({ index, line, symbol, title }) => (
							<label className="taskBoardTaskListItem__child" key={index}>
								<input type="checkbox" checked={isTaskCompleted(line, false, plugin.settings)}
									onChange={() => toggleSubtask(index, symbol)} />
								{title}
							</label>
						))}
					</span>
				</TaskProgressSection>
			)}
			{!!blockerIds?.length && (
				<TaskProgressSection id={blockersId} expanded={blockersOpen}>
					<span className="taskBoardTaskListItem__children" role="group" aria-label={t("blocked-by-tasks")}>
						{blockerIds.map((id, index) => {
							const blocker = blockers[index];
							if (!blocker) return <span className="taskBoardTaskListItem__child" key={index}>{id}</span>;
							const title = cleanTaskTitleLegacy(blocker, settings.usePipeToSeparateProperties, settings);
							return (
								<label className="taskBoardTaskListItem__child" key={index}
									onContextMenu={(event) => showTaskContextMenu(plugin, blocker, event)}>
									<input type="checkbox" checked={isTaskCompleted(blocker.status, true, plugin.settings)}
										onChange={() => toggleStatus(blocker)} />
									{title}
								</label>
							);
						})}
					</span>
				</TaskProgressSection>
			)}
		</Root>
	);
};

export default TaskListItem;
