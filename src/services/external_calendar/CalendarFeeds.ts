import { Notice, TFile, requestUrl } from "obsidian";
import type TaskBoard from "../../../main.js";
import { eventEmitter } from "../EventEmitter.js";
import { calendarFeedEvents, parseCalendarFeed } from "./CalendarFeedEvents.js";

export const CALENDAR_FEEDS_CHANGED = "CALENDAR_FEEDS_CHANGED";
const STORAGE_KEY = "task-board-calendar-feeds";
export type FeedGroup = "google" | "other";

export interface CalendarFeed {
	id: string;
	group: FeedGroup;
	name: string;
	kind: "url" | "file";
	address: string;
	enabled: boolean;
	color: string;
	hours: number;
}

type FeedCache = {
	calendar?: ReturnType<typeof parseCalendarFeed>;
	lastAttempt?: number;
	lastSuccess?: Date;
	error?: string;
	etag?: string;
	modified?: string;
	busy?: Promise<void>;
};

export function feedUrl(address: string) {
	try {
		const url = new URL(address.trim().replace(/^webcal:\/\//i, "https://"));
		if (url.protocol === "https:" && !url.username && !url.password) {
			url.hash = "";
			return url.href;
		}
	} catch { /* Report a single message without echoing the address. */ }
	throw new Error("Enter an HTTPS or webcal calendar subscription URL.");
}

export function isCalendarFile(path: string) {
	return /\.ics$/i.test(path) && !/[\\:\x00-\x1f]/.test(path) &&
		path.split("/").every(part => part && !part.startsWith("."));
}

export class CalendarFeeds {
	sources: CalendarFeed[] = [];
	private readonly cache = new Map<string, FeedCache>();
	private disposed = false;

	constructor(private readonly plugin: TaskBoard) {}

	start() {
		try {
			const saved: unknown = JSON.parse(this.plugin.app.secretStorage.getSecret(STORAGE_KEY) || "[]");
			if (Array.isArray(saved)) this.sources = saved.filter(source =>
				typeof source?.id === "string" && typeof source.name === "string" &&
				(source.group === "google" || source.group === "other") &&
				(source.kind === "url" || source.kind === "file") && typeof source.address === "string" &&
				typeof source.enabled === "boolean" && /^#[a-f\d]{6}$/i.test(source.color) &&
				Number.isInteger(source.hours) && source.hours >= 1 && source.hours <= 720);
		} catch { new Notice("Couldn't load saved calendar subscriptions."); }
		this.plugin.registerInterval(window.setInterval(() => this.checkDue(), 60_000));
		this.checkDue();
	}

	dispose() {
		this.disposed = true;
		this.cache.clear();
	}

	private available(source: CalendarFeed) {
		return source.enabled && !(source.group === "google" && this.plugin.googleCalendar.mode === "two-way");
	}

	private checkDue() {
		for (const source of this.sources) {
			const state = this.cache.get(source.id);
			if (this.available(source) && (!state?.lastAttempt || Date.now() - state.lastAttempt >= source.hours * 3_600_000))
				void this.refresh(source.id);
		}
	}

	private save(sources: CalendarFeed[]) {
		try { this.plugin.app.secretStorage.setSecret(STORAGE_KEY, JSON.stringify(sources)); }
		catch { throw new Error("Couldn't save calendar subscriptions in Obsidian Secret Storage."); }
		this.sources = sources;
	}

	set(source: CalendarFeed) {
		if (source.group === "google" && this.plugin.googleCalendar.mode === "two-way")
			throw new Error("Connected in the other Google Calendar mode.");
		if (this.sources.some(item => item.id !== source.id && item.kind === source.kind && item.address === source.address))
			throw new Error("This calendar is already configured.");
		const previous = this.sources.find(item => item.id === source.id);
		this.save(previous ? this.sources.map(item => item.id === source.id ? source : item) : [...this.sources, source]);
		if (!previous || previous.kind !== source.kind || previous.address !== source.address || !source.enabled)
			this.cache.delete(source.id);
		eventEmitter.emit(CALENDAR_FEEDS_CHANGED);
		this.checkDue();
	}

	remove(id: string) {
		this.save(this.sources.filter(source => source.id !== id));
		this.cache.delete(id);
		eventEmitter.emit(CALENDAR_FEEDS_CHANGED);
	}

	signOutGoogle() {
		if (!this.sources.some(source => source.group === "google" && source.enabled)) return;
		this.save(this.sources.map(source => source.group === "google" ? { ...source, enabled: false } : source));
		for (const source of this.sources) if (source.group === "google") this.cache.delete(source.id);
		eventEmitter.emit(CALENDAR_FEEDS_CHANGED);
		new Notice("Google Calendar One way sync signed out. Two way sync now handles your Google events.");
	}

	status(id: string) { return this.cache.get(id); }

	events(start: Date, end: Date) {
		return this.sources.flatMap(source => {
			const calendar = this.cache.get(source.id)?.calendar;
			return this.available(source) && calendar ? calendarFeedEvents(calendar, {
				id: `feed:${source.id}`, summary: source.name, backgroundColor: source.color, accessRole: "reader",
			}, start, end) : [];
		});
	}

	refresh(id: string): Promise<void> {
		const source = this.sources.find(item => item.id === id);
		if (!source || !this.available(source) || this.disposed) return Promise.resolve();
		const state = this.cache.get(id) ?? {};
		if (state.busy) return state.busy;
		this.cache.set(id, state);
		state.lastAttempt = Date.now();
		const request = (async () => {
			try {
				if (source.kind === "file") {
					const file = this.plugin.app.vault.getAbstractFileByPath(source.address);
					if (!isCalendarFile(source.address) || !(file instanceof TFile)) throw new Error();
					state.calendar = parseCalendarFeed(await this.plugin.app.vault.cachedRead(file));
				} else {
					const response = await requestUrl({
						url: feedUrl(source.address), method: "GET", throw: false,
						headers: {
							...(state.etag ? { "If-None-Match": state.etag } : {}),
							...(state.modified ? { "If-Modified-Since": state.modified } : {}),
						},
					});
					if (response.status !== 304 || !state.calendar) {
						if (response.status < 200 || response.status >= 300) throw new Error();
						state.calendar = parseCalendarFeed(response.text);
						state.etag = response.headers.etag;
						state.modified = response.headers["last-modified"];
					}
				}
				state.lastSuccess = new Date();
				state.error = undefined;
			} catch {
				state.error = "Couldn't refresh. Check that the calendar is accessible and uses iCalendar format.";
			}
		})();
		state.busy = request.finally(() => {
			state.busy = undefined;
			if (this.cache.get(id) === state) eventEmitter.emit(CALENDAR_FEEDS_CHANGED);
		});
		eventEmitter.emit(CALENDAR_FEEDS_CHANGED);
		return state.busy;
	}
}
