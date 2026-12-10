import { Platform } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import { eventEmitter } from "../EventEmitter.js";
import { ReminderScheduler, reminderKey } from "./ReminderScheduler.js";
import { SessionReminders } from "./SessionReminders.js";
import { RibbonActivity } from "./RibbonActivity.js";
import { cleanTaskTitleLegacy } from "../../utils/task_line/TaskContentFormatter.js";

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

export function showSystemReminder(
	taskTitle: string,
	body: string,
	keepOnScreen: boolean,
): NativeNotification | undefined {
	if (Platform.isDesktop && window.require) {
		try {
			const electron = window.require("electron") as ElectronNotification;
			if (electron.remote?.Notification) {
				const notification = new electron.remote.Notification({
					title: taskTitle,
					body: body,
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
	let highlighted = false;
	const renderRibbon = () =>
		plugin.setRibbonActivity(reminders.pending.size, highlighted);
	const unsubscribe = reminders.subscribe(renderRibbon);
	const activity = new RibbonActivity({
		getPendingTasks,
		getDateType: (key) =>
			plugin.settings.data.taskProperties?.find(
				(property) => property.key === String(key),
			)?.type,
		loadShown: () => plugin.app.loadLocalStorage(RIBBON_STORAGE_KEY),
		saveShown: (shown) =>
			plugin.app.saveLocalStorage(RIBBON_STORAGE_KEY, shown),
		render: (_, active) => {
			highlighted = active;
			renderRibbon();
		},
		now: () => Date.now(),
		setTimer: (callback, delay) => window.setTimeout(callback, delay),
		clearTimer: (id) => window.clearTimeout(id),
	});
	const scheduler = new ReminderScheduler({
		getPendingTasks,
		isEnabled: () => plugin.settings.data.reminderDelivery,
		getDateType: (key) => plugin.settings.data.taskProperties?.find(property => property.key === key)?.type,
		deliver: (task, timestamp, reminder) => {
			const { showSystemNotification, keepSystemNotificationOnScreen } =
				plugin.settings.data;
			const taskTitle = cleanTaskTitleLegacy(
				task,
				true,
				plugin.settings.data,
			);
			const key = reminderKey(task, timestamp, reminder?.id);
			const notification = showSystemNotification
				? showSystemReminder(
						taskTitle,
						reminder?.description || task[Key.FilePath],
						keepSystemNotificationOnScreen,
					)
				: undefined;
			reminders.show(
				task,
				key,
				!notification || !keepSystemNotificationOnScreen,
				undefined,
				reminder?.description,
			);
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
		unsubscribe();
		eventEmitter.off("TASKS_CACHE_UPDATED", refresh);
		eventEmitter.off("REMINDER_DELIVERY_CHANGED", refresh);
		window.removeEventListener("focus", refresh);
	};
}
