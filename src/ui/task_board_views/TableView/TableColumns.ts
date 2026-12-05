import type { TaskBoardViewType } from "../../../interfaces/BoardConfigs.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, getAllUIVisibleTaskProperties, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import type { SupportedPropertiesConfig } from "../../../interfaces/GlobalSettings.js";
import { taskItemKeyToNameMapping } from "../../../interfaces/Mapping.js";

const extraLabels: Record<string, string> = {
	taskType: "Task type", description: "Description", dateModified: "Last modified", dueCountdown: "Due countdown", trackedTime: "Tracked time",
	subtasksProgress: "Subtasks progress", blockedByProgress: "Blocked by tasks progress",
};
const extraIcons: Record<string, string> = {
	taskType: "list-tree", description: "align-left", dateModified: "history", dueCountdown: "timer",
	trackedTime: "clock", subtasksProgress: "list-checks", blockedByProgress: "git-branch",
	taskLocation: "list-ordered", frontmatterTags: "tags", body: "text",
};
const aliases: Record<string, readonly string[]> = {
	body: [Key.SubTasks, Key.SubTasksMinimized],
	description: [Key.DescriptionMinimized],
	frontmatterTags: [Key.Tags],
};

export function getTableColumns(properties: SupportedPropertiesConfig[]) {
	const configured = new Map(properties.map((property) => [property.key, property]));
	const keys = new Set([
		...Object.keys(taskItemKeyToNameMapping).filter((key) => !["lastModified", "onCompletion", "subTasks"].includes(key)),
		...Object.keys(extraLabels),
		...properties.map(({ key }) => key),
	]);
	return Array.from(keys, (key) => ({
		key,
		label: configured.get(key)?.name || taskItemKeyToNameMapping[key] || extraLabels[key] || key,
		icon: configured.get(key)?.icon || extraIcons[key] || "list",
		numeric: key === "trackedTime" || (key !== "id" && configured.get(key)?.type === PropertyTypeConfig.numeric),
	}));
}

export function getVisibleTableColumns(view: TaskBoardViewType, properties: SupportedPropertiesConfig[], keys: string[]) {
	const visible = new Set(view.propertiesVisibleInUI ?? getAllUIVisibleTaskProperties(properties));
	const columns = keys.filter((key) => view.tableView?.columnVisibility?.[key] ??
		(visible.has(key) || (!view.tableView?.explicitColumnVisibility && ((key === "taskType" && !view.propertiesVisibleInUI) || aliases[key]?.some((alias) => visible.has(alias))))));
	return columns.length ? columns : ["title"];
}

/** Keep older choices intact and give each column its own visibility key. */
export function setTableColumnVisible(view: TaskBoardViewType, properties: SupportedPropertiesConfig[], key: string, visible: boolean) {
	const keys = getTableColumns(properties).map((column) => column.key);
	const current = new Set(getVisibleTableColumns(view, properties, keys));
	if (visible) current.add(key);
	else if (current.size > 1) current.delete(key);
	return {
		propertiesVisibleInUI: [...(view.propertiesVisibleInUI ?? []).filter((property) => !keys.includes(property)
			&& !Object.values(aliases).some((values) => values.includes(property))), ...current],
		tableView: { ...view.tableView, columnVisibility: undefined, explicitColumnVisibility: true },
	};
}
