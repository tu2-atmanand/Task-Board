import { Platform } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import { eventEmitter } from "../EventEmitter.js";
import { ReminderScheduler, reminderKey } from "./ReminderScheduler.js";
import { SessionReminders } from "./SessionReminders.js";
import { RibbonActivity } from "./RibbonActivity.js";

const STORAGE_KEY = "task-board-delivered-reminders";
const RIBBON_STORAGE_KEY = "task-board-ribbon-reminders";

interface NativeNotification {
	show(): void;
	close?(): void;
	on?(
		event: "close",
		listener: (details?: { reason?: string }) => void,
	): void;
}

type ElectronNotification = {
	remote?: {
		Notification?: new (options: {
			title: string;
			body: string;
			timeoutType: "default" | "never";
		}) => NativeNotification;
	};
};

function showSystemReminder(
	body: string,
	keepOnScreen: boolean,
): NativeNotification | undefined {
	if (Platform.isDesktop && window.require) {
		try {
			const electron = window.require("electron") as ElectronNotification;
			if (electron.remote?.Notification) {
				const notification = new electron.remote.Notification({
					title: "Task Board",
					body,
					timeoutType: keepOnScreen ? "never" : "default",
				});
				notification.show();
				return notification;
			}
		} catch (error) {
			console.error(
				"Task Board: could not show system notification",
				error,
			);
		}
	}
	return undefined;
}

export function startReminderNotifications(
	plugin: TaskBoard,
	reminders = new SessionReminders(plugin),
): () => void {
	const getPendingTasks = () =>
		Object.values(plugin.vaultScanner.tasksCache.Pending ?? {}).flat();
	const activity = new RibbonActivity({
		getPendingTasks,
		getDateType: (key) =>
			plugin.settings.data.taskProperties?.find(
				(property) => property.key === String(key),
			)?.type,
		loadShown: () => plugin.app.loadLocalStorage(RIBBON_STORAGE_KEY),
		saveShown: (shown) =>
			plugin.app.saveLocalStorage(RIBBON_STORAGE_KEY, shown),
		render: (count, highlighted) =>
			plugin.setRibbonActivity(count, highlighted),
		now: () => Date.now(),
		setTimer: (callback, delay) => window.setTimeout(callback, delay),
		clearTimer: (id) => window.clearTimeout(id),
	});
	const scheduler = new ReminderScheduler({
		getPendingTasks,
		getDelivery: () => plugin.settings.data.reminderDelivery,
		deliver: (task, delivery) => {
			const body = `${task[Key.Title]}\n${task[Key.FilePath]}`;
			const key = reminderKey(task, task[Key.Reminder]);
			const notification = plugin.settings.data.showSystemNotification
				? showSystemReminder(
						body,
						plugin.settings.data.keepSystemNotificationOnScreen,
					)
				: undefined;
			reminders.show(task, key, !notification);
			if (notification) {
				const entry = reminders.pending.get(key);
				reminders.trackNotification(key, () => notification.close?.());
				notification.on?.("close", (details) => {
					// Windows also reports expiry and programmatic closure.
					if (
						(details?.reason === undefined ||
							details.reason === "userCanceled") &&
						reminders.pending.get(key) === entry
					) {
						reminders.trackNotification(key, undefined);
						reminders.remove(key);
					}
				});
			}
			activity.notified(task);
		},
		loadDelivered: () => plugin.app.loadLocalStorage(STORAGE_KEY),
		saveDelivered: (keys) => plugin.app.saveLocalStorage(STORAGE_KEY, keys),
		now: () => Date.now(),
		setTimer: (callback, delay) => window.setTimeout(callback, delay),
		clearTimer: (id) => window.clearTimeout(id),
	});
	const refresh = () => {
		reminders.sync(getPendingTasks());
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
		reminders.destroy();
		eventEmitter.off("TASKS_CACHE_UPDATED", refresh);
		eventEmitter.off("REMINDER_DELIVERY_CHANGED", refresh);
		window.removeEventListener("focus", refresh);
	};
}
