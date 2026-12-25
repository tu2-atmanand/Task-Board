import { addDays, format, startOfDay } from "date-fns";
import type TaskBoard from "../../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, statusTypeNames } from "../../../interfaces/Enums.js";
import type { customFrontmatterCache, taskItem } from "../../../interfaces/TaskItem.js";
import { scanFilterForFilesNFoldersNFrontmatter } from "../../algorithms/ScanningFilterer.js";
import { getTaskPropertyMarkdownValue } from "../../../utils/task_note/FrontmatterOperations.js";
import { processTaskNoteFrontmatter } from "../../../utils/task_note/TaskNoteActivityWrites.js";
import { extractTaskNoteProperties, isTaskNotePresentInFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";
import { occurrenceDay, universalDateKey, writeModifiedInstances } from "./Instances.js";
import { planMissedOccurrences } from "./MissedOccurrences.js";

const dayKey = (date: Date) => format(date, "yyyy-MM-dd");

async function skipMissedRecurringInstances(plugin: TaskBoard, now: Date, active: () => boolean, loaded: () => boolean) {
	const settings = plugin.settings.data;
	const today = dayKey(now);
	const recurrenceField = settings.taskProperties.find(property => property.key === String(Key.Recurrence))?.id;
	const dateProperty = settings.taskProperties.find(property => property.key === universalDateKey(settings));
	const tagsField = settings.taskProperties.find(property => property.key === String(Key.Tags))?.id;
	if (!recurrenceField || !dateProperty) return;
	const candidates = (fm: customFrontmatterCache | undefined) => {
		if (!fm?.[recurrenceField] || !isTaskNotePresentInFrontmatter(settings.taskNoteIdentifierTag, fm, tagsField)) return;
		const task = extractTaskNoteProperties(fm, plugin.settings) as taskItem;
		const status = settings.customStatuses.find(item => item.symbol === task.status)?.type;
		if (status === statusTypeNames.DONE || status === statusTypeNames.CANCELLED || status === statusTypeNames.NON_TASK) return;
		const date = occurrenceDay(settings, task);
		if (task.recurrence && date && date < today) return task;
	};
	const updated = [];
	const unchanged = new Error("No missed occurrences");
	for (const file of plugin.app.vault.getMarkdownFiles()) {
		if (!active()) break;
		if (!scanFilterForFilesNFoldersNFrontmatter(plugin, file, settings.scanFilters)) continue;
		const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
		if (!candidates(fm)) continue;
		try {
			await processTaskNoteFrontmatter(plugin, file, (current: customFrontmatterCache) => {
				const task = active() && candidates(current);
				if (!task) throw unchanged;
				const plan = planMissedOccurrences(settings, current, task, now);
				if (!plan) throw unchanged;
				writeModifiedInstances(current, plan.instances);
				if (task[dateProperty.key] !== plan.date) {
					current[dateProperty.id] = getTaskPropertyMarkdownValue(plugin, dateProperty, plan.date);
				}
				if (task.recurrence !== plan.recurrence) current[recurrenceField] = plan.recurrence;
			});
			updated.push(file);
		} catch (error) {
			if (error !== unchanged) console.warn("Task Board: Could not skip missed recurring instances.", file.path, error);
		}
	}
	if (updated.length && loaded()) await plugin.vaultScanner.extractTasksFromFiles(updated, false, true);
}

export function registerRecurringAutoSkip(plugin: TaskBoard) {
	let stopped = false;
	let running = false;
	let lastDay: string | undefined;
	let timer: number | undefined;
	let ready = false;
	const enabled = () => !stopped && plugin.settings.data.autoSkipMissedRecurringInstances === true;
	const run = async () => {
		const now = new Date();
		const day = dayKey(now);
		if (!ready || running || !enabled() || lastDay === day) return;
		running = true;
		try {
			await skipMissedRecurringInstances(plugin, now, enabled, () => !stopped);
			if (enabled()) lastDay = day;
		} catch (error) {
			console.warn("Task Board: Recurring task catch-up failed.", error);
		} finally {
			running = false;
			if (dayKey(new Date()) !== day) void run();
		}
	};
	const schedule = () => {
		if (stopped || !ready) return;
		window.clearTimeout(timer);
		const midnight = +startOfDay(addDays(new Date(), 1));
		timer = window.setTimeout(schedule, Math.max(1, midnight - Date.now()));
		void run();
	};
	timer = window.setTimeout(() => { ready = true; schedule(); }, 5000);
	// Re-evaluate the local day after sleep or a time zone change.
	plugin.registerDomEvent(window, "focus", schedule);
	plugin.register(() => {
		stopped = true;
		window.clearTimeout(timer);
	});
}
