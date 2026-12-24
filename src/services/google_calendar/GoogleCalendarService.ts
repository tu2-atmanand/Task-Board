import { Notice, TFile } from "obsidian";
import { splitGoogleNoteDescription } from "./GoogleNoteDescription.js";
import type TaskBoard from "../../../main.js";
import { addDays, startOfDay } from "date-fns";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { eventEmitter } from "../EventEmitter.js";
import { canEditEvent, canWrite, GoogleCalendarApi, type GoogleCalendar, type GoogleEvent, type GoogleEventFields } from "./GoogleCalendarApi.js";
import { GoogleCalendarSync, type Binding } from "./GoogleCalendarSync.js";
import { GoogleEventNotes, type EventNotesContext } from "./GoogleEventNotes.js";
import { eventSnapshot, readEventNoteLink } from "./GoogleEventNoteData.js";
import { isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import { googleConnectionLog, GoogleCalendarError, GoogleOAuth, type GoogleMode } from "./GoogleOAuth.js";

export const GOOGLE_CALENDAR_CHANGED = "GOOGLE_CALENDAR_CHANGED";
export const GOOGLE_CALENDAR_STATUS_CHANGED = "GOOGLE_CALENDAR_STATUS_CHANGED";
export type CalendarEntry = { calendar: GoogleCalendar; event: GoogleEvent; feed?: true };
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
	private readonly eventNotes: GoogleEventNotes;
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
		this.eventNotes = new GoogleEventNotes(plugin);
	}

	get mode() { return this.oauth.mode; }
	get target() { return this.calendars.find(c => c.id === this.settings?.target && canWrite(c)); }
	get auto() { return this.settings?.auto === true; }
	get shown() {
		return this.settings?.shown ?? this.calendars
			.filter(c => c.primary)
			.map(c => c.id);
	}
	get ready() { return !!this.account; }
	get accountId() { return this.account; }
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
			await this.queue;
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
		this.plugin.registerEvent(this.plugin.app.vault.on("modify", file => {
			// Body-only edits may leave the task cache unchanged.
			if (!(file instanceof TFile) || !this.plugin.settings.data.calendarView.syncEventNoteContent ||
				this.mode !== "two-way" || !this.ready) return;
			const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
			if (readEventNoteLink(fm?.googleCalendarEvent)?.accountId === this.account) this.scheduleSync();
		}));
		this.interval = setInterval(() => { void this.refresh().catch(() => undefined); }, REFRESH_MS);
		const mode = this.mode;
		if (mode === "events" && this.oauth.available) {
			void this.disconnect(false).then(() => {
				new Notice("Google Calendar signed out. Set up an iCalendar subscription under One way sync.");
			}).catch(() => new Notice("Couldn’t sign out of the previous Google Calendar mode."));
		} else if (mode && this.oauth.available) {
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

	async connect(mode: "two-way") {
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
		if (this.mode !== mode) return; // OAuth cancellation resolves without a connection.
		this.reset();
		try { this.plugin.calendarFeeds.signOutGoogle(); }
		finally { await this.refresh(); }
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
				if (mode === "two-way" && this.plugin.settings.data.calendarView.autoConvertEventToNote && !this.watchedRanges.size) {
					const today = startOfDay(new Date());
					void this.events(today, addDays(today, 7)).catch(() => undefined);
				}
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
		this.debounce = setTimeout(() => { void this.runSync(undefined, true).catch(() => undefined); }, 2000);
	};

	hasLink(task: taskItem) {
		const binding = this.settings?.bindings[String(task.legacyId)];
		return !!readEventNoteLink(task.googleCalendarEvent) ||
			(this.mode === "two-way" && !task.recurrenceInstance && !!binding && !binding.deleted);
	}

	private isTaskNote(task: taskItem) {
		return isTaskNotePresentInTags(this.plugin.settings.data.taskNoteIdentifierTag, task.tags ?? []);
	}

	canSync(task: taskItem) {
		const binding = this.settings?.bindings[String(task.legacyId)];
		return this.mode === "two-way" && (!this.isTaskNote(task) || !!task.recurrence) && !binding?.deleted && !!(binding || this.target) && this.sync.eligible(task);
	}

	private noteContext(generation: number): EventNotesContext {
		const accountId = this.account;
		if (!accountId || this.mode !== "two-way") throw new GoogleCalendarError("Connect Google Calendar in Two way sync first.");
		return { accountId, api: this.client(generation), calendars: this.calendars,
			assertCurrent: () => {
				this.check(generation);
				if (this.account !== accountId || this.mode !== "two-way") throw new GoogleCalendarError("The Google connection changed.");
			} };
	}

	private enqueue<T>(work: (generation: number) => Promise<T>): Promise<T> {
		const generation = this.generation;
		const run = this.queue.then(async () => { this.check(generation); return work(generation); });
		this.queue = run.then(() => undefined, () => undefined);
		return run;
	}

	private async vaultId(generation: number) {
		const settings = this.plugin.settings.data.calendarView;
		if (!settings.googleCalendarVaultId) {
			settings.googleCalendarVaultId = crypto.randomUUID().replace(/-/g, "");
			await this.plugin.saveSettings();
			this.check(generation);
		}
		return settings.googleCalendarVaultId;
	}

	canImportEvent(entry: CalendarEntry) {
		if (entry.feed) return false;
		if (this.mode !== "two-way" || !this.ready || !eventSnapshot(entry.event)) return false;
		const { googleCalendarVaultId: ownVault, syncEventNoteContent } = this.plugin.settings.data.calendarView;
		const properties = entry.event.extendedProperties?.private;
		if (ownVault && properties?.taskBoardVault === ownVault &&
			!(syncEventNoteContent && properties.taskBoardNote && splitGoogleNoteDescription(entry.event.description).markdown)) return false;
		return !Object.values(this.settings?.bindings ?? {}).some(binding => binding.deleted &&
			binding.calendarId === entry.calendar.id && binding.eventId === entry.event.id);
	}

	importEventNote(entry: CalendarEntry) {
		return this.enqueue(async generation => {
			if (!this.canImportEvent(entry)) throw new GoogleCalendarError("Only single Google events can be converted to task notes.");
			const file = await this.eventNotes.import(this.noteContext(generation), entry);
			this.check(generation);
			return file;
		});
	}

	canManageNote(task: taskItem) {
		return this.mode === "two-way" && this.ready && this.isTaskNote(task) && !task.recurrenceInstance && !task.recurrence;
	}

	canRemoveEventNote(task: taskItem) {
		const link = readEventNoteLink(task.googleCalendarEvent);
		return !task.recurrenceInstance && link?.accountId === this.account && !!(link?.archived || this.calendars.some(c => c.id === link?.calendarId && canWrite(c)));
	}

	canExportEventNote(task: taskItem) {
		const binding = this.settings?.bindings[String(task.legacyId)];
		return !!(binding && !binding.deleted ? this.calendars.some(c => c.id === binding.calendarId && canWrite(c)) : this.target)
			&& this.sync.eligible(task);
	}

	exportEventNote(task: taskItem) {
		return this.enqueue(async generation => {
			if (!this.canManageNote(task)) throw new GoogleCalendarError("Choose a non-recurring task note.");
			const context = this.noteContext(generation);
			const binding = this.settings?.bindings[String(task.legacyId)];
			const existing = binding && !binding.deleted ? binding : undefined;
			const calendar = existing ? context.calendars.find(c => c.id === existing.calendarId) : this.target;
			if (!calendar) throw new GoogleCalendarError("Choose a writable task event calendar in settings.");
			const link = await this.eventNotes.export(context, task, calendar, await this.vaultId(generation), existing?.eventId);
			this.check(generation);
			if (task.legacyId && this.settings?.bindings[String(task.legacyId)]) {
				delete this.settings.bindings[String(task.legacyId)];
				this.save();
			}
			this.invalidate();
			return link;
		});
	}

	removeEventNote(task: taskItem) {
		return this.enqueue(async generation => {
			await this.eventNotes.remove(this.noteContext(generation), task, () => {
				// Keep the automatic export job from recreating a removed event.
				const link = readEventNoteLink(task.googleCalendarEvent);
				if (link && this.settings) {
					this.settings.bindings[String(task.legacyId)] = {
						calendarId: link.calendarId, eventId: link.eventId, taskSchedule: "", googleSchedule: "", titleHash: "", deleted: true,
					};
					this.save();
				}
			});
			this.invalidate();
		});
	}

	private setSyncError(error: unknown) {
		const message = error ? googleErrorMessage(error) : undefined;
		if (this.syncError === message) return;
		this.syncError = message;
		eventEmitter.emit(GOOGLE_CALENDAR_STATUS_CHANGED);
	}

	private runSync(task?: taskItem, onlyEditedNotes = false): Promise<void> {
		return this.enqueue(async generation => {
			if (this.mode !== "two-way" || !this.settings || !this.ready) return;
			const { auto, bindings } = this.settings;
			let noteError: unknown;
			if (!task) {
				try { await this.eventNotes.refresh(this.noteContext(generation), onlyEditedNotes); }
				catch (error) { noteError = error; }
				this.check(generation);
				if (!auto && !Object.values(bindings).some(binding => !binding.deleted)) {
					this.setSyncError(noteError);
					return;
				}
			}
			const vaultId = await this.vaultId(generation);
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
			this.setSyncError(result.error ?? noteError);
			if (result.changed) this.invalidate();
			if (result.error && task) throw result.error;
		});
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
			const shouldImport = () => this.mode === "two-way" && this.plugin.settings.data.calendarView.autoConvertEventToNote;
			if (events.length && shouldImport()) {
				void this.enqueue(next => this.eventNotes.importFetched(this.noteContext(next),
					events.filter(entry => this.canImportEvent(entry)), shouldImport))
					.catch(error => { if (generation === this.generation) this.setSyncError(error); });
			}
			return { events, error: failed ? `Couldn't load ${failed} selected Google ${failed === 1 ? "calendar" : "calendars"}.` : undefined };
		})();
		this.eventRequests.set(key, request);
		const discard = () => { if (this.eventRequests.get(key) === request) this.eventRequests.delete(key); };
		void request.then(() => { if (!this.watchedRanges.has(key)) discard(); }, discard);
		return request;
	}

	async update(entry: CalendarEntry, fields: GoogleEventFields) {
		const calendar = this.calendars.find(c => c.id === entry.calendar.id);
		if (entry.feed || this.mode !== "two-way" || !calendar || !canEditEvent(calendar, entry.event)) throw new GoogleCalendarError("This Google event is read only.");
		const generation = this.generation;
		await this.client(generation).updateEvent(calendar.id, entry.event, fields);
		this.check(generation);
		this.invalidate();
		void this.runSync().catch(() => undefined);
	}

	async delete(entry: CalendarEntry) {
		const calendar = this.calendars.find(c => c.id === entry.calendar.id);
		if (entry.feed || this.mode !== "two-way" || !calendar || !canEditEvent(calendar, entry.event)) throw new GoogleCalendarError("This Google event is read only.");
		const generation = this.generation;
		await this.client(generation).deleteEvent(calendar.id, entry.event);
		this.check(generation);
		const binding = Object.values(this.settings?.bindings ?? {}).find(b => b.calendarId === calendar.id && b.eventId === entry.event.id);
		if (binding) { binding.deleted = true; this.save(); }
		this.invalidate();
	}

	async create(calendarId: string, fields: GoogleEventFields) {
		if (this.mode !== "two-way" || !this.calendars.some(c => c.id === calendarId && canWrite(c))) throw new GoogleCalendarError("Choose a writable Google Calendar.");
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
