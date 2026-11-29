import { Notice, Platform } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { eventEmitter } from "../EventEmitter.js";
import { ReminderScheduler, type ReminderDelivery } from "./ReminderScheduler.js";

const STORAGE_KEY = "task-board-delivered-reminders";

type ElectronNotification = {
	remote?: { Notification?: new (options: { title: string; body: string }) => { show(): void } };
};

function showReminder(task: taskItem, delivery: Exclude<ReminderDelivery, "off">): void {
	const body = `${task[Key.Title]}\n${task[Key.FilePath]}`;
	if (delivery === "system" && Platform.isDesktop && window.require) {
		try {
			const electron = window.require("electron") as ElectronNotification;
			if (electron.remote?.Notification) {
				new electron.remote.Notification({ title: "Task Board", body }).show();
				return;
			}
		} catch (error) {
			console.error("Task Board: could not show system notification", error);
		}
	}
	new Notice(body, 0);
}

export function startReminderNotifications(plugin: TaskBoard): () => void {
	const scheduler = new ReminderScheduler({
		getPendingTasks: () => Object.values(plugin.vaultScanner.tasksCache.Pending ?? {}).flat(),
		getDelivery: () => plugin.settings.data.reminderDelivery,
		deliver: showReminder,
		loadDelivered: () => plugin.app.loadLocalStorage(STORAGE_KEY),
		saveDelivered: (keys) => plugin.app.saveLocalStorage(STORAGE_KEY, keys),
		now: () => Date.now(),
		setTimer: (callback, delay) => window.setTimeout(callback, delay),
		clearTimer: (id) => window.clearTimeout(id),
	});
	const refresh = () => scheduler.refresh();
	eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
	eventEmitter.on("REMINDER_DELIVERY_CHANGED", refresh);
	window.addEventListener("focus", refresh);
	scheduler.start();
	return () => {
		scheduler.stop();
		eventEmitter.off("TASKS_CACHE_UPDATED", refresh);
		eventEmitter.off("REMINDER_DELIVERY_CHANGED", refresh);
		window.removeEventListener("focus", refresh);
	};
}
