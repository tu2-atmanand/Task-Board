import { processTaskNoteFrontmatter } from "../../utils/task_note/TaskNoteActivityWrites.js";
import { t } from "i18next";
import { Notice, setIcon } from "obsidian";
import type TaskBoard from "../../../main.js";
import {
	DEFAULT_TASK_CACHE_KEYS as Key,
	EditButtonMode,
	statusTypeNames,
} from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { DateTimePickerModal } from "../../ui/modals/date_time_picker/DateTimePickerModal.js";
import {
	formatDateTimeAsPerSettings,
	getDateTimeEpochFromDateValue,
	getReminderEpoch,
	parseDateTimeValue,
} from "../../utils/DateTimeCalculations.js";
import {
	openFileAndHighlightTask,
	updateTaskItemStatus,
} from "../../utils/UserTaskEvents.js";
import {
	cleanTaskTitleLegacy,
	sanitizeTaskProperty,
} from "../../utils/task_line/TaskContentFormatter.js";
import {
	getCustomFrontmatterKey,
	isTaskNotePresentInTags,
} from "../../utils/task_note/TaskNoteUtils.js";
import { resolveReminders } from "./ReminderValues.js";
import { reminderKey } from "./ReminderScheduler.js";

export interface ReminderToastContent {
	message: string;
	action?: { label: string; run: () => Promise<boolean> };
}

interface ReminderEntry {
	task: taskItem;
	toast?: HTMLElement;
	picker?: DateTimePickerModal;
	closeNotification?: () => void;
	busy?: boolean;
}

/** Tracks delivered, unhandled reminders for this plugin session only. */
export class SessionReminders {
	private container?: HTMLElement;
	private readonly entries = new Map<string, ReminderEntry>();
	private readonly listeners = new Set<() => void>();

	constructor(private readonly plugin: TaskBoard) {}

	get pending(): ReadonlyMap<string, ReminderEntry> {
		return this.entries;
	}

	getUpcoming(now = Date.now()) {
		const end = now + 24 * 60 * 60 * 1000;
		const upcoming = new Map<string, { task: taskItem; timestamp: number; description?: string }>();
		for (const tasks of Object.values(this.plugin.vaultScanner.tasksCache.Pending ?? {})) {
			for (const task of tasks) {
				for (const { timestamp, reminder } of this.resolved(task)) {
					if (timestamp <= now || timestamp > end) continue;
					upcoming.set(reminderKey(task, timestamp, reminder?.id), { task, timestamp, description: reminder?.description });
				}
			}
		}
		return [...upcoming.values()].sort((a, b) => a.timestamp - b.timestamp);
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	show(task: taskItem, key: string, showToast = true, content?: ReminderToastContent, description?: string): void {
		this.remove(key);
		const entry: ReminderEntry = { task };
		this.entries.set(key, entry);
		if (showToast) this.showToast(task, key, entry, content, description);
		this.changed();
	}

	trackNotification(key: string, close: (() => void) | undefined): void {
		const entry = this.entries.get(key);
		if (entry) entry.closeNotification = close;
	}

	private showToast(task: taskItem, key: string, entry: ReminderEntry, content?: ReminderToastContent, description?: string): void {
		this.container ??= document.body.createDiv({
			cls: "task-board-reminder-toasts",
			attr: {
				"aria-live": "polite",
				"aria-label": t("reminder-delivery"),
			},
		});
		const el = this.container.createDiv("task-board-reminder-toast");
		entry.toast = el;
		el.createEl("strong", {
			text: cleanTaskTitleLegacy(task, true, this.plugin.settings.data),
		});
		const path = el.createDiv("task-board-reminder-toast-path");
		const link = path.createEl("a", {
			text: task[Key.FilePath],
			attr: { href: "#" },
		});
		link.addEventListener("click", (event) => {
			event.preventDefault();
			void openFileAndHighlightTask(
				this.plugin,
				entry.task,
				EditButtonMode.NoteInTab,
			);
		});
		const close = el.createEl("button", {
			cls: "clickable-icon task-board-reminder-toast-close",
			attr: { type: "button", "aria-label": t("reminder-toast-close") },
		});
		setIcon(close, "x");
		close.addEventListener("click", () => content ? this.remove(key) : this.hideToast(entry));
		if (!content) {
			if (description) el.createDiv({ text: description });
			this.appendActions(el, key);
			return;
		}
		el.createDiv({ text: content.message });
		const action = content.action;
		if (!action) return;
		const button = el.createDiv("task-board-reminder-toast-actions").createEl("button", {
			text: action.label,
			cls: "mod-cta",
		});
		button.addEventListener("click", async () => {
			if (button.disabled || this.entries.get(key) !== entry) return;
			button.disabled = true;
			try {
				if (await action.run()) this.remove(key);
			} catch {
				new Notice(t("reminder-toast-update-failed"));
			} finally {
				button.disabled = false;
			}
		});
	}

	appendActions(el: HTMLElement, key: string): void {
		const entry = this.entries.get(key);
		if (!entry) return;
		const actions = el.createDiv("task-board-reminder-toast-actions");
		const done = actions.createEl("button", {
			text: t("reminder-toast-done"),
			cls: "mod-cta",
		});
		const snooze = actions.createEl("button", {
			text: t("reminder-toast-snooze"),
		});
		const dismiss = actions.createEl("button", {
			text: t("reminder-toast-dismiss"),
		});
		const run = async (action: () => Promise<void>) => {
			if (entry.busy || this.entries.get(key) !== entry) return;
			entry.busy = true;
			done.disabled = true;
			snooze.disabled = true;
			try {
				await action();
			} catch {
				new Notice(t("reminder-toast-update-failed"));
			} finally {
				entry.busy = false;
				done.disabled = false;
				snooze.disabled = false;
			}
		};

		done.addEventListener(
			"click",
			() =>
				void run(async () => {
					const current = await this.getCurrent(entry, key);
					const status =
						this.plugin.settings.data.customStatuses.find(
							(item) => item.type === statusTypeNames.DONE,
						);
					if (!status)
						throw new Error("No completion status configured");
					await updateTaskItemStatus(
						this.plugin,
						current,
						current,
						status.symbol,
					);
					// The cache update removes the card once completion actually succeeds.
				}),
		);
		snooze.addEventListener("click", () => {
			if (entry.picker || entry.busy || this.entries.get(key) !== entry)
				return;
			const picker = new DateTimePickerModal(this.plugin, t("reminder"));
			entry.picker = picker;
			picker.onClosed = () => {
				entry.picker = undefined;
			};
			picker.onDateTimeSelected = (value) =>
				void run(async () => {
					const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
						? new Date(value)
						: null;
					if (
						!date ||
						!Number.isFinite(date.getTime()) ||
						date.getTime() <= Date.now()
					) {
						new Notice(t("reminder-toast-future-required"));
						return;
					}
					const current = await this.getCurrent(entry, key);
					if (await this.snooze(current, date, key)) this.remove(key);
				});
			picker.open();
		});
		dismiss.addEventListener("click", () => this.remove(key));
	}

	sync(tasks: taskItem[]): void {
		if (!this.entries.size) return;
		const pending = new Map<string, taskItem>();
		for (const task of tasks) for (const item of this.resolved(task))
			pending.set(reminderKey(task, item.timestamp, item.reminder?.id), task);
		let changed = false;
		for (const [key, entry] of this.entries) {
			const current = pending.get(key);
			if (
				!current ||
				(!entry.task[Key.LegacyID] &&
					current[Key.Title] !== entry.task[Key.Title])
			) {
				this.remove(key, false);
				changed = true;
			} else if (current !== entry.task) {
				entry.task = current;
				changed = true;
			}
		}
		if (changed) this.changed();
	}

	destroy(): void {
		for (const key of this.entries.keys()) this.remove(key, false);
		this.changed();
		this.listeners.clear();
	}

	remove(key: string, notify = true): void {
		const entry = this.entries.get(key);
		if (!entry) return;
		this.entries.delete(key);
		entry.picker?.close();
		this.hideToast(entry);
		entry.closeNotification?.();
		if (notify) this.changed();
	}

	private hideToast(entry: ReminderEntry): void {
		entry.toast?.remove();
		entry.toast = undefined;
		if (this.container && !this.container.childElementCount) {
			this.container.remove();
			this.container = undefined;
		}
	}

	private changed(): void {
		for (const listener of this.listeners) listener();
	}

	private resolved(task: taskItem) {
		return resolveReminders(task, key => this.plugin.settings.data.taskProperties?.find(property => property.key === key)?.type);
	}

	private async getCurrent(
		entry: ReminderEntry,
		key: string,
	): Promise<taskItem> {
		const { task } = entry;
		const path = task[Key.FilePath];
		await this.plugin.realTimeScanner.processAllUpdatedFiles(path);
		const current = this.plugin.vaultScanner.tasksCache.Pending[path]?.find(
			(candidate) =>
				this.resolved(candidate).some(item => reminderKey(candidate, item.timestamp, item.reminder?.id) === key) &&
				(task[Key.LegacyID] ||
					candidate[Key.Title] === task[Key.Title]),
		);
		if (!current || this.entries.get(key) !== entry)
			throw new Error("Reminder changed");
		return current;
	}

	private async snooze(task: taskItem, date: Date, key: string): Promise<boolean> {
		const {
			app,
			settings: { data },
		} = this.plugin;
		const file = app.vault.getFileByPath(task[Key.FilePath]);
		if (!file) throw new Error("Reminder file is missing");
		// Respect the vault's date format without silently scheduling a different time
		// (for example, when its format drops the time component).
		const formatted = formatDateTimeAsPerSettings(
			date,
			data.dateTimeFormat,
		);
		// if (
		// 	parseDateTimeValue(
		// 		formatted,
		// 		data.dateTimeFormat,
		// 		data.dateFormat,
		// 	)?.getTime() !== date.getTime()
		// ){}
		if (
			!Array.isArray(task[Key.Reminder]) &&
			getReminderEpoch(formatted, data.dateTimeFormat) !== date.getTime()
		) {
			new Notice(t("reminder-toast-format-required"));
			return false;
		}
		if (
			isTaskNotePresentInTags(
				data.taskNoteIdentifierTag,
				task[Key.Tags] ?? [],
			)
		) {
			const field = getCustomFrontmatterKey(
				Key.Reminder,
				data.taskProperties,
			);
			await processTaskNoteFrontmatter(
				this.plugin,
				file,
				(frontmatter: Record<string, unknown>) => {
					const old = frontmatter[field];
					if (Array.isArray(task[Key.Reminder])) {
						if (JSON.stringify(old) !== JSON.stringify(task[Key.Reminder])) throw new Error("Reminder changed");
						const selected = this.resolved(task).find(item => reminderKey(task, item.timestamp, item.reminder?.id) === key)?.reminder;
						if (!selected) throw new Error("Reminder changed");
						frontmatter[field] = task[Key.Reminder].map(item => item.id === selected.id
							? { id: item.id, type: "absolute", absoluteTime: date.toISOString(), ...(item.description ? { description: item.description } : {}) } : item);
						return;
					}
					// const previous =
					// 	typeof old === "number"
					// 		? old
					// 		: old instanceof Date
					// 			? getDateTimeEpochFromDateValue(old)
					// 			: typeof old === "string"
					// 				? parseDateTimeValue(
					// 						old,
					// 						data.dateTimeFormat,
					// 						data.dateFormat,
					// 					)?.getTime()
					// 				: undefined;
					const previous = getReminderEpoch(old, data.dateTimeFormat);
					if (previous !== task[Key.Reminder])
						throw new Error("Reminder changed");
					frontmatter[field] = formatted;
				},
			);
		} else {
			const oldTitle = task[Key.Title];
			const title = sanitizeTaskProperty(
				data,
				oldTitle,
				Key.Reminder,
				date,
			);
			if (title === oldTitle)
				throw new Error("Reminder format could not be updated");
			await app.vault.process(file, (content) => {
				const lines = content.split("\n");
				const index = task[Key.TaskLocation].startLine - 1;
				const line = lines[index];
				if (line?.trimEnd() !== oldTitle)
					throw new Error("Task changed");
				lines[index] = title + line.slice(oldTitle.length);
				return lines.join("\n");
			});
		}
		await this.plugin.realTimeScanner.processAllUpdatedFiles(file);
		return true;
	}
}
