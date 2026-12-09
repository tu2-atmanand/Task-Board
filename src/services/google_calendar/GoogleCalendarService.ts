import type TaskBoard from "../../../main.js";
import { addDays, startOfDay } from "date-fns";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { eventEmitter } from "../EventEmitter.js";
import { canEditEvent, canWrite, GoogleCalendarApi, type GoogleCalendar, type GoogleEvent, type GoogleEventFields } from "./GoogleCalendarApi.js";
import { GoogleCalendarSync, type Binding } from "./GoogleCalendarSync.js";
import { googleConnectionLog, GoogleCalendarError, GoogleOAuth, type GoogleMode } from "./GoogleOAuth.js";

export const GOOGLE_CALENDAR_CHANGED = "GOOGLE_CALENDAR_CHANGED";
export const GOOGLE_CALENDAR_STATUS_CHANGED = "GOOGLE_CALENDAR_STATUS_CHANGED";
export type CalendarEntry = { calendar: GoogleCalendar; event: GoogleEvent };
type RangeResult = { events: CalendarEntry[]; error?: string };
type EventRange = { start: Date; end: Date };
type AccountSettings = { shown?: string[]; target?: string; auto: boolean; bindings: Record<string, Binding> };

const REFRESH_MS = 5 * 60_000;
const settingsKey = (mode: GoogleMode, account: string) => `task-board-google:${mode}:${account}`;
const rangeKey = (start: Date, end: Date) => `${start.toISOString()}:${end.toISOString()}`;

export function googleErrorMessage(error: unknown) {
	return error instanceof GoogleCalendarError ? error.message : "Couldn't reach Google Calendar. Try again.";
}

export class GoogleCalendarService {
	readonly oauth: GoogleOAuth;
	private readonly sync: GoogleCalendarSync;
	private api?: GoogleCalendarApi;
	private generation = 0;
	private account?: string;
	private settings?: AccountSettings;
	private interval?: ReturnType<typeof setInterval>;
	private debounce?: ReturnType<typeof setTimeout>;
	private queue = Promise.resolve();
	private refreshing?: Promise<void>;
	private manualRefresh?: Promise<void>;
	private disposed = false;
	private readonly eventRequests = new Map<string, Promise<RangeResult>>();
	private readonly watchedRanges = new Map<string, EventRange & { watchers: number }>();

	calendars: GoogleCalendar[] = [];
	lastRefresh?: Date;
	syncError?: string;
	connectionError?: string;
	signInError?: { mode: GoogleMode; message: string };

	constructor(private readonly plugin: TaskBoard) {
		this.oauth = new GoogleOAuth(plugin.app);
		this.sync = new GoogleCalendarSync(plugin);
	}

	get mode() { return this.oauth.mode; }
	get target() { return this.calendars.find(c => c.id === this.settings?.target && canWrite(c)); }
	get auto() { return this.settings?.auto === true; }
	get shown() {
		return this.settings?.shown ?? this.calendars
			.filter(c => c.primary || (this.mode === "events" && c.selected && !c.hidden))
			.map(c => c.id);
	}
	get ready() { return !!this.account; }
	get eventsRefreshing() { return !!this.manualRefresh; }

	watchEventRange(start: Date, end: Date) {
		const key = rangeKey(start, end);
		const range = this.watchedRanges.get(key) ?? { start, end, watchers: 0 };
		range.watchers++;
		this.watchedRanges.set(key, range);
		return () => {
			if (--range.watchers === 0) {
				this.watchedRanges.delete(key);
				this.eventRequests.delete(key);
			}
		};
	}

	refreshEvents(): Promise<void> {
		if (this.manualRefresh) return this.manualRefresh;
		if (!this.mode || !this.oauth.available || this.disposed)
			return Promise.reject(new GoogleCalendarError("Connect Google Calendar first."));
		const generation = this.generation;
		const refresh = (async () => {
			await this.refresh();
			this.check(generation);
			const today = startOfDay(new Date());
			const ranges = this.watchedRanges.size ? [...this.watchedRanges.values()]
				: [{ start: today, end: addDays(today, 7) }];
			// Wait for every visible range, even if one request fails.
			const results = await Promise.allSettled(ranges.map(({ start, end }) => this.events(start, end)));
			this.check(generation);
			for (const result of results) {
				if (result.status === "rejected") throw result.reason;
				if (result.value.error) throw new GoogleCalendarError(result.value.error);
			}
		})();
		this.manualRefresh = refresh;
		eventEmitter.emit(GOOGLE_CALENDAR_STATUS_CHANGED);
		return refresh.finally(() => {
			if (this.manualRefresh === refresh) {
				this.manualRefresh = undefined;
				eventEmitter.emit(GOOGLE_CALENDAR_STATUS_CHANGED);
			}
		});
	}

	start() {
		eventEmitter.on("TASKS_CACHE_UPDATED", this.scheduleSync);
		this.interval = setInterval(() => { void this.refresh().catch(() => undefined); }, REFRESH_MS);
		const mode = this.mode;
		if (mode && this.oauth.available) {
			googleConnectionLog("Restoring a connection from Obsidian Secret Storage.", { mode });
			void this.refresh().catch(() => undefined);
		} else if (this.oauth.available && this.oauth.ownCredentials) {
			googleConnectionLog("Application credentials exist, but no connected account was found in Obsidian Secret Storage.", { mode: "two-way" });
		}
	}

	private invalidate() {
		this.eventRequests.clear();
		eventEmitter.emit(GOOGLE_CALENDAR_CHANGED);
	}

	private reset() {
		this.generation++;
		this.api = undefined;
		this.account = undefined;
		this.settings = undefined;
		this.calendars = [];
		this.lastRefresh = undefined;
		this.connectionError = undefined;
		this.syncError = undefined;
		this.refreshing = undefined;
		if (this.manualRefresh) {
			this.manualRefresh = undefined;
			eventEmitter.emit(GOOGLE_CALENDAR_STATUS_CHANGED);
		}
		clearTimeout(this.debounce);
		this.invalidate();
	}

	private check(generation: number) {
		if (generation !== this.generation || this.disposed) throw new GoogleCalendarError("The Google connection changed.");
	}

	private client(generation: number) {
		this.check(generation);
		return this.api ??= new GoogleCalendarApi({
			access: async rejected => {
				this.check(generation);
				const token = await this.oauth.access(rejected);
				this.check(generation);
				return token;
			},
		});
	}

	async connect(mode: GoogleMode) {
		this.signInError = undefined;
		try { await this.oauth.connect(mode); }
		catch (error) {
			this.signInError = { mode, message: googleErrorMessage(error) };
			googleConnectionLog("Sign-in failed before the connection was ready.", {
				mode, status: error instanceof GoogleCalendarError ? error.status || undefined : undefined,
			});
			this.invalidate();
			throw error;
		}
		this.reset();
		await this.refresh();
	}

	async disconnect(revoke: boolean) {
		try { await this.oauth.disconnect(revoke); }
		finally { this.reset(); }
	}

	refresh() {
		const mode = this.mode;
		if (!mode || this.disposed || !this.oauth.available) return Promise.resolve();
		if (this.refreshing) return this.refreshing;
		const generation = this.generation;
		const initialLoad = !this.ready;
		const refresh = (async () => {
			try {
				if (initialLoad) googleConnectionLog("Loading the Google calendar list.", { mode });
				const calendars = await this.client(generation).listCalendars();
				this.check(generation);
				this.calendars = calendars;
				const account = calendars.find(c => c.primary)?.id;
				if (!account) throw new GoogleCalendarError("Google didn't return the primary calendar. Check your Calendar permissions.");
				if (this.account !== account) {
					this.account = account;
					const data = this.plugin.app.loadLocalStorage(settingsKey(mode, account)) as Partial<AccountSettings> | null;
					this.settings = { shown: data?.shown, target: data?.target, auto: data?.auto === true, bindings: Object.assign(
						Object.create(null) as Record<string, Binding>, data?.bindings,
					) };
				}
				this.lastRefresh = new Date();
				this.connectionError = undefined;
				if (initialLoad) googleConnectionLog("Connection ready. Google calendar list loaded.", { mode, calendars: calendars.length });
				this.invalidate();
				void this.runSync().catch(() => undefined);
			} catch (error) {
				if (generation === this.generation) {
					googleConnectionLog("Couldn't load the Google calendar list or initialize the connection.", {
						mode, status: error instanceof GoogleCalendarError ? error.status || undefined : undefined,
					});
					this.connectionError = googleErrorMessage(error);
					this.invalidate();
				}
				throw error;
			}
		})();
		this.refreshing = refresh;
		void refresh.finally(() => { if (this.refreshing === refresh) this.refreshing = undefined; }).catch(() => undefined);
		return refresh;
	}

	private save() {
		if (!this.mode || !this.account || !this.settings) return;
		this.plugin.app.saveLocalStorage(settingsKey(this.mode, this.account), this.settings);
	}

	setShown(id: string, show: boolean) {
		if (!this.settings) return;
		this.settings.shown = show ? [...new Set([...this.shown, id])] : this.shown.filter(value => value !== id);
		this.save();
		this.invalidate();
	}

	setTarget(id: string) {
		if (!this.settings || this.mode !== "two-way") return;
		this.settings.target = this.calendars.find(c => c.id === id && canWrite(c))?.id;
		if (!this.settings.target) this.settings.auto = false;
		this.save();
		this.scheduleSync();
	}

	setAuto(auto: boolean) {
		if (!this.settings || this.mode !== "two-way" || (auto && !this.target)) return;
		this.settings.auto = auto;
		this.save();
		this.scheduleSync();
	}

	private scheduleSync = () => {
		if (this.mode !== "two-way" || !this.ready) return;
		clearTimeout(this.debounce);
		this.debounce = setTimeout(() => { void this.runSync().catch(() => undefined); }, 2000);
	};

	hasLink(task: taskItem) {
		const binding = this.settings?.bindings[String(task.legacyId)];
		return this.mode === "two-way" && !task.recurrenceInstance && !!binding && !binding.deleted;
	}

	canSync(task: taskItem) {
		const binding = this.settings?.bindings[String(task.legacyId)];
		return this.mode === "two-way" && !binding?.deleted && !!(binding || this.target) && this.sync.eligible(task);
	}

	private runSync(task?: taskItem): Promise<void> {
		const generation = this.generation;
		const run = this.queue.then(async () => {
			this.check(generation);
			if (this.mode !== "two-way" || !this.settings || !this.ready) return;
			const { auto, bindings } = this.settings;
			if (!task && !auto && !Object.values(bindings).some(binding => !binding.deleted)) return;
			const settings = this.plugin.settings.data;
			let vaultId = settings.calendarView.googleCalendarVaultId;
			if (!vaultId) {
				settings.calendarView.googleCalendarVaultId = vaultId = crypto
					.randomUUID()
					.replace(/-/g, "");
				await this.plugin.saveSettings();
				this.check(generation);
			}
			const target = this.target;
			const result = await this.sync.run({
				api: this.client(generation), calendars: this.calendars, auto, bindings, target, vaultId,
				assertCurrent: () => this.check(generation),
				assertAuto: () => {
					this.check(generation);
					if (!this.auto || this.target?.id !== target?.id) throw new GoogleCalendarError("Automatic task export settings changed.");
				},
				save: () => this.save(),
			}, task);
			this.check(generation);
			const error = result.error ? googleErrorMessage(result.error) : undefined;
			if (this.syncError !== error) {
				this.syncError = error;
				eventEmitter.emit(GOOGLE_CALENDAR_STATUS_CHANGED);
			}
			if (result.changed) this.invalidate();
			if (result.error && task) throw result.error;
		});
		this.queue = run.catch(() => undefined);
		return run;
	}

	syncTask(task: taskItem) {
		if (!this.canSync(task)) return Promise.reject(new GoogleCalendarError("Choose a writable calendar and set the task's universal date before syncing."));
		return this.runSync(task);
	}

	events(start: Date, end: Date): Promise<RangeResult> {
		if (!this.mode || !this.oauth.available || !this.ready) return Promise.resolve({ events: [] });
		const generation = this.generation;
		const key = rangeKey(start, end);
		const existing = this.eventRequests.get(key);
		if (existing) return existing;
		const shown = this.calendars.filter(c => this.shown.includes(c.id));
		const request = (async () => {
			const events: CalendarEntry[] = [];
			let failed = 0;
			for (const calendar of shown) {
				try {
					for (const event of await this.client(generation).listEvents(calendar.id, start, end)) {
						if (event.status !== "cancelled") events.push({ calendar, event });
					}
				} catch (error) {
					this.check(generation);
					if (error instanceof GoogleCalendarError && error.status === 401) throw error;
					failed++;
				}
			}
			this.check(generation);
			return { events, error: failed ? `Couldn't load ${failed} selected Google ${failed === 1 ? "calendar" : "calendars"}.` : undefined };
		})();
		this.eventRequests.set(key, request);
		const discard = () => { if (this.eventRequests.get(key) === request) this.eventRequests.delete(key); };
		void request.then(() => { if (!this.watchedRanges.has(key)) discard(); }, discard);
		return request;
	}

	async update(entry: CalendarEntry, fields: GoogleEventFields) {
		const calendar = this.calendars.find(c => c.id === entry.calendar.id);
		if (!calendar || !canEditEvent(calendar, entry.event)) throw new GoogleCalendarError("This Google event is read only.");
		const generation = this.generation;
		await this.client(generation).updateEvent(calendar.id, entry.event, fields);
		this.check(generation);
		this.invalidate();
		void this.runSync().catch(() => undefined);
	}

	async delete(entry: CalendarEntry) {
		const calendar = this.calendars.find(c => c.id === entry.calendar.id);
		if (!calendar || !canEditEvent(calendar, entry.event)) throw new GoogleCalendarError("This Google event is read only.");
		const generation = this.generation;
		await this.client(generation).deleteEvent(calendar.id, entry.event);
		this.check(generation);
		const binding = Object.values(this.settings?.bindings ?? {}).find(b => b.calendarId === calendar.id && b.eventId === entry.event.id);
		if (binding) { binding.deleted = true; this.save(); }
		this.invalidate();
	}

	async create(calendarId: string, fields: GoogleEventFields) {
		if (!this.calendars.some(c => c.id === calendarId && canWrite(c))) throw new GoogleCalendarError("Choose a writable Google Calendar.");
		const generation = this.generation;
		await this.client(generation).createEvent(calendarId, fields);
		this.check(generation);
		this.invalidate();
	}

	dispose() {
		this.disposed = true;
		clearInterval(this.interval);
		clearTimeout(this.debounce);
		eventEmitter.off("TASKS_CACHE_UPDATED", this.scheduleSync);
		this.oauth.dispose();
		this.reset();
	}
}
