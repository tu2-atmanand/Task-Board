import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import { resolveReminders } from "./ReminderValues.js";
import type { PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { Reminder } from "../../interfaces/TaskItem.js";
import type { taskItem } from "../../interfaces/TaskItem.js";

interface SchedulerDependencies {
	getPendingTasks(): taskItem[];
	isEnabled(): boolean;
	deliver(task: taskItem, timestamp: number, reminder?: Reminder): void;
	getDateType?(key: string): PropertyTypeConfig | undefined;
	loadDelivered(): unknown;
	saveDelivered(keys: string[]): void;
	now(): number;
	setTimer(callback: () => void, delay: number): number;
	clearTimer(id: number): void;
}

// Cache IDs without a legacy ID are generated on every scan. Use the file and
// line for those tasks so a normal rescan does not repeat a notification.
export function reminderKey(
	task: taskItem,
	timestamp: number | undefined,
	id?: string,
): string {
	return JSON.stringify([
		task[Key.FilePath],
		task[Key.LegacyID]
			? `id:${task[Key.LegacyID]}`
			: `line:${task[Key.TaskLocation]?.startLine}`,
		timestamp,
		...(id === undefined ? [] : [id]),
	]);
}

/** Checks the current cache and wakes at the next reminder, including after sleep. */
export class ReminderScheduler {
	private delivered: Set<string>;
	private readonly scheduled = new Set<string>();
	private timer: number | undefined;
	private stopped = true;

	constructor(private readonly deps: SchedulerDependencies) {
		const stored = deps.loadDelivered();
		this.delivered = new Set(
			Array.isArray(stored)
				? stored.filter((key): key is string => typeof key === "string")
				: [],
		);
	}

	start(): void {
		if (!this.stopped) return;
		this.stopped = false;
		this.refresh();
	}

	stop(): void {
		this.stopped = true;
		this.scheduled.clear();
		if (this.timer !== undefined) this.deps.clearTimer(this.timer);
		this.timer = undefined;
	}

	refresh(): void {
		if (this.stopped) return;
		if (this.timer !== undefined) this.deps.clearTimer(this.timer);
		this.timer = undefined;
		const now = this.deps.now();
		const enabled = this.deps.isEnabled();
		const active = new Set<string>();
		let nextDelay = 60_000;
		let changed = false;
		for (const task of this.deps.getPendingTasks()) {
			for (const { timestamp, reminder } of resolveReminders(task, this.deps.getDateType)) {
			const key = reminderKey(task, timestamp, reminder?.id);
			active.add(key);
			if (this.delivered.has(key)) continue;
			if (timestamp > now) {
				this.scheduled.add(key);
				if (enabled) nextDelay = Math.min(nextDelay, timestamp - now);
			} else if (
				enabled &&
				(timestamp === now || this.scheduled.has(key))
			) {
				this.scheduled.delete(key);
				this.deps.deliver(task, timestamp, reminder);
				this.delivered.add(key);
				changed = true;
			}
			}
		}
		for (const key of this.scheduled) {
			if (!active.has(key)) this.scheduled.delete(key);
		}
		for (const key of this.delivered) {
			if (!active.has(key)) {
				this.delivered.delete(key);
				changed = true;
			}
		}
		if (changed) this.deps.saveDelivered([...this.delivered]);
		this.timer = this.deps.setTimer(() => this.refresh(), nextDelay);
	}
}
