import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";

const FIVE_MINUTES = 5 * 60 * 1000;

function taskKey(task: taskItem): string {
	return JSON.stringify([task[Key.FilePath], task[Key.LegacyID] ? `id:${task[Key.LegacyID]}` : `line:${task[Key.TaskLocation]?.startLine}`]);
}

function occurrenceKey(task: taskItem): string {
	return JSON.stringify([taskKey(task), task[Key.Reminder]]);
}

function clockMinutes(value: string): number | null {
	const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
	if (!match) return null;
	let hours = Number(match[1]);
	const minutes = Number(match[2] ?? "0");
	const meridiem = match[3]?.toLowerCase();
	if (minutes > 59) return null;
	if (meridiem) {
		if (hours < 1 || hours > 12) return null;
		hours = (hours % 12) + (meridiem === "pm" ? 12 : 0);
	} else if (hours === 24 && minutes === 0) return 1440;
	else if (hours > 23) return null;
	return hours * 60 + minutes;
}

/** Use the same date priority and date-only convention as Calendar view. */
function taskWindow(task: taskItem, getDateType: (key: Key) => PropertyTypeConfig | undefined): { start: number; end: number } | null {
	const parts = task[Key.Time]?.split(/\s*[-–]\s*/);
	if (!parts || parts.length !== 2) return null;
	const startMinutes = clockMinutes(parts[0]);
	const endMinutes = clockMinutes(parts[1]);
	if (startMinutes === null || endMinutes === null || endMinutes === startMinutes || startMinutes === 1440) return null;
	const dateKey = [Key.StartDate, Key.ScheduledDate, Key.DueDate].find((key) => typeof task[key] === "number");
	const dateValue = dateKey ? task[dateKey] : task[Key.Reminder];
	if (typeof dateValue !== "number" || !Number.isFinite(dateValue)) return null;
	const date = new Date(dateValue);
	if (!Number.isFinite(date.getTime())) return null;
	const isDateOnly = dateKey && getDateType(dateKey) === PropertyTypeConfig.date;
	const year = isDateOnly ? date.getUTCFullYear() : date.getFullYear();
	const month = isDateOnly ? date.getUTCMonth() : date.getMonth();
	const day = isDateOnly ? date.getUTCDate() : date.getDate();
	return {
		start: new Date(year, month, day, 0, startMinutes).getTime(),
		end: new Date(year, month, day, 0, endMinutes < startMinutes ? endMinutes + 1440 : endMinutes).getTime(),
	};
}

interface BlockedByTasks {
	getPendingTasks(): taskItem[];
	getDateType(key: Key): PropertyTypeConfig | undefined;
	loadShown(): unknown;
	saveShown(shown: Record<string, number>): void;
	render(count: number, highlighted: boolean): void;
	now(): number;
	setTimer(callback: () => void, delay: number): number;
	clearTimer(id: number): void;
}

/** Tracks pending tasks in their time window and reminders shown recently. */
export class RibbonActivity {
	private shown = new Map<string, number>();
	private timer: number | undefined;
	private stopped = true;

	constructor(private readonly deps: BlockedByTasks) {
		const stored = deps.loadShown();
		if (stored && typeof stored === "object" && !Array.isArray(stored)) {
			for (const [key, value] of Object.entries(stored)) {
				if (typeof value === "number" && Number.isFinite(value)) this.shown.set(key, value);
			}
		}
	}

	start(): void {
		if (!this.stopped) return;
		this.stopped = false;
		this.refresh();
	}

	notified(task: taskItem): void {
		if (this.stopped) return;
		this.shown.set(occurrenceKey(task), this.deps.now());
		this.persist();
		this.refresh();
	}

	stop(): void {
		this.stopped = true;
		if (this.timer !== undefined) this.deps.clearTimer(this.timer);
		this.timer = undefined;
		this.deps.render(0, false);
	}

	refresh(): void {
		if (this.stopped) return;
		if (this.timer !== undefined) this.deps.clearTimer(this.timer);
		const now = this.deps.now();
		const tasks = this.deps.getPendingTasks();
		const validOccurrences = new Set<string>();
		const countedTasks = new Set<string>();
		let highlighted = false;
		let nextDelay = 60_000;
		let changed = false;
		for (const task of tasks) {
			const key = taskKey(task);
			const occurrence = occurrenceKey(task);
			validOccurrences.add(occurrence);
			const range = taskWindow(task, (key) => this.deps.getDateType(key));
			if (range) {
				if (range.start <= now && now < range.end) countedTasks.add(key);
				if (range.start > now) nextDelay = Math.min(nextDelay, range.start - now);
				if (range.end > now) nextDelay = Math.min(nextDelay, range.end - now);
			}
			const shownAt = this.shown.get(occurrence);
			if (shownAt === undefined) continue;
			// When an overdue notification arrives after its task ended, show it for five minutes.
			const until = range && range.end > shownAt ? range.end : shownAt + FIVE_MINUTES;
			if (until > now) {
				highlighted = true;
				countedTasks.add(key);
				nextDelay = Math.min(nextDelay, until - now);
			} else {
				this.shown.delete(occurrence);
				changed = true;
			}
		}
		for (const occurrence of this.shown.keys()) {
			if (!validOccurrences.has(occurrence)) {
				this.shown.delete(occurrence);
				changed = true;
			}
		}
		if (changed) this.persist();
		this.deps.render(countedTasks.size, highlighted);
		this.timer = this.deps.setTimer(() => this.refresh(), nextDelay);
	}

	private persist(): void {
		this.deps.saveShown(Object.fromEntries(this.shown));
	}
}
