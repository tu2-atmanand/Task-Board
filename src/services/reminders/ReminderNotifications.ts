import { Notice, Platform } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { eventEmitter } from "../EventEmitter.js";
import { ReminderScheduler, type ReminderDelivery } from "./ReminderScheduler.js";
import { RibbonActivity } from "./RibbonActivity.js";

const STORAGE_KEY = "task-board-delivered-reminders";
const RIBBON_STORAGE_KEY = "task-board-ribbon-reminders";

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
	const getPendingTasks = () => Object.values(plugin.vaultScanner.tasksCache.Pending ?? {}).flat();
	const activity = new RibbonActivity({
		getPendingTasks,
		getDateType: (key) => plugin.settings.data.taskProperties?.find((property) => property.key === String(key))?.type,
		loadShown: () => plugin.app.loadLocalStorage(RIBBON_STORAGE_KEY),
		saveShown: (shown) => plugin.app.saveLocalStorage(RIBBON_STORAGE_KEY, shown),
		render: (count, highlighted) => plugin.setRibbonActivity(count, highlighted),
		now: () => Date.now(),
		setTimer: (callback, delay) => window.setTimeout(callback, delay),
		clearTimer: (id) => window.clearTimeout(id),
	});
	const scheduler = new ReminderScheduler({
		getPendingTasks,
		getDelivery: () => plugin.settings.data.reminderDelivery,
		deliver: (task, delivery) => {
			showReminder(task, delivery);
			activity.notified(task);
		},
		loadDelivered: () => plugin.app.loadLocalStorage(STORAGE_KEY),
		saveDelivered: (keys) => plugin.app.saveLocalStorage(STORAGE_KEY, keys),
		now: () => Date.now(),
		setTimer: (callback, delay) => window.setTimeout(callback, delay),
		clearTimer: (id) => window.clearTimeout(id),
	});
	const refresh = () => {
		activity.refresh();
		scheduler.refresh();
	};
	eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
	eventEmitter.on("REMINDER_DELIVERY_CHANGED", refresh);
	window.addEventListener("focus", refresh);
	activity.start();
	scheduler.start();
	return () => {
		scheduler.stop();
		activity.stop();
		eventEmitter.off("TASKS_CACHE_UPDATED", refresh);
		eventEmitter.off("REMINDER_DELIVERY_CHANGED", refresh);
		window.removeEventListener("focus", refresh);
	};
}
