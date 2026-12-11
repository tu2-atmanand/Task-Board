import React, { useMemo } from "react";
import { Notice, setIcon } from "obsidian";
import TaskBoard from "../../../../main.js";
import {
	DEFAULT_TASK_CACHE_KEYS,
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

interface TaskListItemProps {
	plugin: TaskBoard;
	task: taskItem;
	variant?: "list" | "inline";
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
			property.key === DEFAULT_TASK_CACHE_KEYS.Status ||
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

		if (property.key === DEFAULT_TASK_CACHE_KEYS.Tags) {
			const tags = [
				...(task[DEFAULT_TASK_CACHE_KEYS.Tags] ?? []),
				...(task[DEFAULT_TASK_CACHE_KEYS.FrontMatterTags] ?? []),
			];
			const uniqueTags = [...new Set(tags)];
			return uniqueTags.length > 0
				? [
						{
							property,
							value: uniqueTags
								.map((tag) =>
									tag.startsWith("#") ? tag : `#${tag}`,
								)
								.join(" "),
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
}) => {
	const settings = plugin.settings.data;
	const style = settings.taskCardStyle;
	const properties = useMemo(
		() =>
			settings.taskProperties
				.filter(
					(property) =>
						!property.hidePropertyInNotesForInlineTasks,
				)
				.map((property, index) => ({ property, index }))
				.sort(
					(first, second) =>
						first.property.rank - second.property.rank ||
						first.index - second.index,
				)
				.map(({ property }) => property),
		[settings.taskProperties],
	);
	const visibleKeys = useMemo(
		() => new Set(properties.map((property) => property.key)),
		[properties],
	);
	const title = visibleKeys.has(DEFAULT_TASK_CACHE_KEYS.Title)
		? cleanTaskTitleLegacy(
				task,
				settings.usePipeToSeparateProperties,
				settings,
			)
		: "";
	const statusProperty = properties.find(
		(property) => property.key === DEFAULT_TASK_CACHE_KEYS.Status,
	);
	const status = settings.customStatuses.find(
		(candidate) =>
			candidate.symbol === task[DEFAULT_TASK_CACHE_KEYS.Status],
	);
	const statusIcon = normalizeTaskIconValue(status?.lucideIcon);
	const isTaskNote = isTaskNotePresentInTags(
		settings.taskNoteIdentifierTag,
		task[DEFAULT_TASK_CACHE_KEYS.Tags] ?? [],
	);
	const displayProperties = getTaskListItemProperties(
		task,
		settings,
		properties,
	);
	const footer = renderTaskCardFooter(
		{
			cardLoadingAnimation: false,
			propertiesVisibleInUI: properties.map((property) => property.key),
		},
		displayProperties,
		style,
		"span",
	);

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

	return (
		<span
			className={`taskBoardTaskListItem taskBoardTaskListItem--${variant} taskBoardTaskListItem--${style}`}
			role="button"
			tabIndex={0}
			aria-label={`${statusLabel}: ${title}`}
			onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				void openEditor();
			}}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					void openEditor();
				}
			}}
		>
			{statusProperty && (
				<span
					className="taskBoardTaskListItem__status"
					aria-label={statusLabel}
					title={statusLabel}
					style={{ color: status?.color }}
					ref={(element) => {
						if (!element || style !== taskCardStyleNames.ICONS) {
							return;
						}
						element.empty();
						setIcon(element, statusIcon || "circle");
					}}
				>
					{style === taskCardStyleNames.ICONS
						? statusIcon
							? null
							: "○"
						: style === taskCardStyleNames.EMOJI
							? statusSymbol === "x" || statusSymbol === "X"
								? "✓"
								: statusSymbol === "/"
									? "◐"
									: statusSymbol === "-"
										? "–"
										: "○"
							: statusLabel}
				</span>
			)}
			{title && (
				<span className="taskBoardTaskListItem__title">{title}</span>
			)}
			{footer}
		</span>
	);
};

export default TaskListItem;
