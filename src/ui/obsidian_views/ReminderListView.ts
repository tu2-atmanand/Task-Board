import { t } from "i18next";
import { ItemView, type WorkspaceLeaf } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { SessionReminders } from "../../services/reminders/SessionReminders.js";
import { eventEmitter } from "../../services/EventEmitter.js";
import { formatDateTimeAsPerSettings } from "../../utils/DateTimeCalculations.js";
import { createTaskCard } from "../components/task_card/TaskCardImage.js";

export const VIEW_TYPE_REMINDER_LIST = "task-board-reminder-list";

export class ReminderListView extends ItemView {
	private unsubscribe?: () => void;
	private pendingList?: HTMLElement;
	private upcomingSection?: HTMLDetailsElement;
	private upcomingList?: HTMLElement;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: TaskBoard, private readonly reminders: SessionReminders) {
		super(leaf);
	}

	getViewType(): string { return VIEW_TYPE_REMINDER_LIST; }
	getDisplayText(): string { return t("reminder-list"); }
	getIcon(): string { return "bell"; }

	onOpen(): Promise<void> {
		this.contentEl.addClass("task-board-reminder-list");
		this.contentEl.createEl("h2", { text: t("reminder-list-heading") });
		this.contentEl.createEl("p", { text: t("reminder-list-description") });
		this.pendingList = this.contentEl.createDiv();
		this.upcomingSection = this.contentEl.createEl("details", { cls: "task-board-upcoming-reminders" });
		this.upcomingSection.createEl("summary", { text: t("reminder-list-upcoming") });
		this.upcomingList = this.upcomingSection.createDiv();
		this.upcomingSection.addEventListener("toggle", this.renderUpcoming);
		this.unsubscribe = this.reminders.subscribe(() => {
			this.renderPending();
			this.renderUpcoming();
		});
		eventEmitter.on("TASKS_CACHE_UPDATED", this.renderUpcoming);
		this.registerInterval(window.setInterval(this.renderUpcoming, 60_000));
		this.renderPending();
		return Promise.resolve();
	}

	onClose(): Promise<void> {
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		eventEmitter.off("TASKS_CACHE_UPDATED", this.renderUpcoming);
		this.pendingList = this.upcomingList = this.upcomingSection = undefined;
		this.contentEl.empty();
		return Promise.resolve();
	}

	private renderPending(): void {
		const list = this.pendingList;
		if (!list) return;
		list.empty();
		if (!this.reminders.pending.size) {
			list.createEl("p", { text: t("reminder-list-empty") });
			return;
		}
		for (const [key, { task }] of [...this.reminders.pending].reverse()) {
			const card = createTaskCard(this.plugin, task, [Key.Priority, Key.Tags, Key.FilePath]);
			this.reminders.appendActions(card.querySelector<HTMLElement>(".taskItemMainContent") ?? card, key);
			list.appendChild(card);
		}
	}

	private renderUpcoming = (): void => {
		const list = this.upcomingList;
		if (!list || !this.upcomingSection?.open) return;
		list.empty();
		const upcoming = this.reminders.getUpcoming();
		if (!upcoming.length) {
			list.createEl("p", { text: t("reminder-list-upcoming-empty") });
			return;
		}
		for (const { task, timestamp, description } of upcoming) {
			const card = createTaskCard(this.plugin, task, [Key.Priority, Key.Tags, Key.FilePath]);
			const info = (card.querySelector<HTMLElement>(".taskItemMainContent") ?? card).createDiv({
				cls: "task-board-upcoming-reminder-time",
			});
			const date = new Date(timestamp);
			info.createEl("time", {
				text: formatDateTimeAsPerSettings(date, this.plugin.settings.data.dateTimeFormat),
				attr: { datetime: date.toISOString() },
			});
			if (description) info.createDiv({ text: description });
			list.appendChild(card);
		}
	};
}
