import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";

export type ReminderDelivery = "off" | "notice" | "system";

interface SchedulerDependencies {
	getPendingTasks(): taskItem[];
	getDelivery(): ReminderDelivery;
	deliver(task: taskItem, delivery: Exclude<ReminderDelivery, "off">): void;
	loadDelivered(): unknown;
	saveDelivered(keys: string[]): void;
	now(): number;
	setTimer(callback: () => void, delay: number): number;
	clearTimer(id: number): void;
}

// Cache IDs without a legacy ID are generated on every scan. Use the file and
// line for those tasks so a normal rescan does not repeat a notification.
export function reminderKey(task: taskItem, timestamp: number | undefined): string {
	return JSON.stringify([
		task[Key.FilePath],
		task[Key.LegacyID] ? `id:${task[Key.LegacyID]}` : `line:${task[Key.TaskLocation]?.startLine}`,
		timestamp,
	]);
}

/** Checks the current cache and wakes at the next reminder, including after sleep. */
export class ReminderScheduler {
	private delivered: Set<string>;
	private timer: number | undefined;
	private stopped = true;

	constructor(private readonly deps: SchedulerDependencies) {
		const stored = deps.loadDelivered();
		this.delivered = new Set(Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : []);
	}

	start(): void {
		if (!this.stopped) return;
		this.stopped = false;
		this.refresh();
	}

	stop(): void {
		this.stopped = true;
		if (this.timer !== undefined) this.deps.clearTimer(this.timer);
		this.timer = undefined;
	}

	refresh(): void {
		if (this.stopped) return;
		if (this.timer !== undefined) this.deps.clearTimer(this.timer);
		this.timer = undefined;
		const now = this.deps.now();
		const delivery = this.deps.getDelivery();
		const active = new Set<string>();
		let nextDelay = 60_000;
		let changed = false;
		for (const task of this.deps.getPendingTasks()) {
			const timestamp = task[Key.Reminder];
			if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) continue;
			const key = reminderKey(task, timestamp);
			active.add(key);
			if (this.delivered.has(key) || delivery === "off") continue;
			if (timestamp <= now) {
				this.deps.deliver(task, delivery);
				this.delivered.add(key);
				changed = true;
			} else {
				nextDelay = Math.min(nextDelay, timestamp - now);
			}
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
