import { t } from "i18next";
import { ItemView, type WorkspaceLeaf } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { SessionReminders } from "../../services/reminders/SessionReminders.js";
import { createTaskCard } from "../components/task_card/TaskCardImage.js";

export const VIEW_TYPE_REMINDER_LIST = "task-board-reminder-list";

export class ReminderListView extends ItemView {
	private unsubscribe?: () => void;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: TaskBoard, private readonly reminders: SessionReminders) {
		super(leaf);
	}

	getViewType(): string { return VIEW_TYPE_REMINDER_LIST; }
	getDisplayText(): string { return t("reminder-list"); }
	getIcon(): string { return "bell"; }

	onOpen(): Promise<void> {
		this.contentEl.addClass("task-board-reminder-list");
		this.unsubscribe = this.reminders.subscribe(() => this.render());
		this.render();
		return Promise.resolve();
	}

	onClose(): Promise<void> {
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		this.contentEl.empty();
		return Promise.resolve();
	}

	private render(): void {
		this.contentEl.empty();
		this.contentEl.createEl("h2", { text: t("reminder-list-heading") });
		this.contentEl.createEl("p", { text: t("reminder-list-description") });
		if (!this.reminders.pending.size) {
			this.contentEl.createEl("p", { text: t("reminder-list-empty") });
			return;
		}
		for (const [key, { task }] of [...this.reminders.pending].reverse()) {
			const card = createTaskCard(this.plugin, task, [Key.Priority, Key.Tags, Key.FilePath]);
			this.reminders.appendActions(card.querySelector<HTMLElement>(".taskItemMainContent") ?? card, key);
			this.contentEl.appendChild(card);
		}
	}
}
