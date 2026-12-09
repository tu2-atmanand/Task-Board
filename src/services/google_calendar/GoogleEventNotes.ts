import { format } from "date-fns";
import { getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, type TFile } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { customFrontmatterCache, taskItem } from "../../interfaces/TaskItem.js";
import { createFolderRecursively } from "../FileSystem.js";
import { getDateOnlyEpochFromLocalDate } from "../../utils/DateTimeCalculations.js";
import { formatClockTime } from "../../utils/TimeEstimate.js";
import { getTaskPropertyMarkdownValue } from "../../utils/task_note/FrontmatterOperations.js";
import { extractTaskNoteProperties, isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import { canEditEvent, canWrite, type GoogleCalendar, type GoogleCalendarApi, type GoogleEvent, type GoogleEventFields } from "./GoogleCalendarApi.js";
import type { CalendarEntry } from "./GoogleCalendarService.js";
import { GOOGLE_EVENT_NOTE_KEY, eventNoteKey, eventSnapshot, readEventNoteLink, reconcileEventField, type EventSnapshot, type GoogleEventNoteLink } from "./GoogleEventNoteData.js";
import { GoogleCalendarError } from "./GoogleOAuth.js";
import { ensureTaskId } from "./TaskCalendarFiles.js";
import { getTaskSchedule } from "./TaskSchedule.js";
import { localNoteScheduleKey, reconcileNoteSchedule } from "./GoogleEventNoteSchedule.js";

export interface EventNotesContext {
	accountId: string;
	api: GoogleCalendarApi;
	calendars: GoogleCalendar[];
	assertCurrent(): void;
}

type Frontmatter = Record<string, unknown>;
const dateKey = "yyyy-MM-dd";
const stale = () => new GoogleCalendarError("The task note changed during Google sync. Try again.", 409);
const gone = (error: unknown) => error instanceof GoogleCalendarError && (error.status === 404 || error.status === 410);

async function digest(value: string) {
	const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

export function eventNoteFolder(path: string): string {
	const trimmed = path.trim().replace(/\\/g, "/");
	if (trimmed.split("/").some(part => part === "..") || /^[a-z]:/i.test(trimmed))
		throw new GoogleCalendarError("Use a folder path inside this vault.");
	return trimmed ? normalizePath(trimmed).replace(/^\/+|\/+$/g, "") : "";
}

export class GoogleEventNotes {
	/** Bridges the gap before Obsidian indexes a newly created or changed note. */
	private readonly recent = new Map<string, TFile>();

	constructor(private readonly plugin: TaskBoard) {}

	private get data() { return this.plugin.settings.data; }

	private property(key: string) {
		return this.data.taskProperties.find(property => property.key === key && property.id && property.id !== GOOGLE_EVENT_NOTE_KEY);
	}

	private writeField(fm: Frontmatter, key: string, value: unknown) {
		const property = this.property(key);
		if (!property) return;
		if (value === undefined) delete fm[property.id];
		else {
			const stored = getTaskPropertyMarkdownValue(this.plugin, property, value);
			if (stored !== undefined) fm[property.id] = stored;
		}
	}

	private readTask(fm: Frontmatter, file: Pick<TFile, "basename">) {
		const values = extractTaskNoteProperties(fm as customFrontmatterCache, this.plugin.settings);
		return { title: values.title || file.basename, schedule: getTaskSchedule(this.data, values as taskItem, false), id: String(values.id ?? ""),
			isNote: isTaskNotePresentInTags(this.data.taskNoteIdentifierTag, values.tags ?? []), recurrence: values.recurrence };
	}

	private projectSchedule(fm: Frontmatter, event: EventSnapshot) {
		const key = this.data.universalDate;
		const property = this.property(key);
		const dateTime = property?.type === PropertyTypeConfig.dateTime;
		if (event.start.date && event.end.date) {
			const from = getDateOnlyEpochFromLocalDate(new Date(`${event.start.date}T00:00:00`));
			const to = getDateOnlyEpochFromLocalDate(new Date(`${event.end.date}T00:00:00`));
			this.writeField(fm, key, from);
			if (key !== Key.EndDate) this.writeField(fm, Key.EndDate, to);
			this.writeField(fm, Key.Time, undefined);
			this.writeField(fm, Key.Duration, undefined);
		} else if (event.start.dateTime && event.end.dateTime) {
			const from = new Date(event.start.dateTime);
			const to = new Date(event.end.dateTime);
			this.writeField(fm, key, dateTime ? +from : getDateOnlyEpochFromLocalDate(from));
			if (key !== Key.EndDate) this.writeField(fm, Key.EndDate, +to);
			this.writeField(fm, Key.Duration, (+to - +from) / 60_000);
			const minute = (date: Date) => date.getHours() * 60 + date.getMinutes();
			const midnight = minute(to) === 0 && format(from, dateKey) !== format(to, dateKey);
			this.writeField(fm, Key.Time, `${formatClockTime(minute(from))} - ${formatClockTime(midnight ? 1440 : minute(to))}`);
		}
	}

	private async read(file: TFile): Promise<Frontmatter> {
		const info = getFrontMatterInfo(await this.plugin.app.vault.read(file));
		const parsed: unknown = info.exists ? parseYaml(info.frontmatter) : {};
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw stale();
		return parsed as Frontmatter;
	}

	private index(accountId: string) {
		const index = new Map<string, TFile>();
		const { metadataCache, vault } = this.plugin.app;
		for (const file of vault.getMarkdownFiles()) {
			const link = readEventNoteLink(metadataCache.getFileCache(file)?.frontmatter?.[GOOGLE_EVENT_NOTE_KEY]);
			if (link?.accountId === accountId) index.set(eventNoteKey(link.calendarId, link.eventId), file);
		}
		for (const [key, file] of this.recent) {
			const [account, calendarId, eventId] = JSON.parse(key) as string[];
			if (vault.getFileByPath(file.path) !== file) this.recent.delete(key);
			else if (account === accountId) {
				const identity = eventNoteKey(calendarId, eventId);
				if (index.get(identity) === file) this.recent.delete(key);
				else index.set(identity, file);
			}
		}
		return index;
	}

	private remember(link: GoogleEventNoteLink, file: TFile) {
		this.recent.set(JSON.stringify([link.accountId, link.calendarId, link.eventId]), file);
	}

	private forget(link: GoogleEventNoteLink) {
		this.recent.delete(JSON.stringify([link.accountId, link.calendarId, link.eventId]));
	}

	private link(context: EventNotesContext, calendarId: string, eventId: string, event: EventSnapshot, fm: Frontmatter, file: Pick<TFile, "basename">): GoogleEventNoteLink {
		const local = this.readTask(fm, file);
		return { accountId: context.accountId, calendarId, eventId, event, localTitle: local.title, localSchedule: localNoteScheduleKey(local.schedule) };
	}

	private async rescan(file: TFile) {
		await this.plugin.vaultScanner.extractTasksFromFiles([file], false, true);
	}

	async import(context: EventNotesContext, entry: CalendarEntry, index = this.index(context.accountId)): Promise<TFile> {
		const event = eventSnapshot(entry.event);
		if (!event) throw new GoogleCalendarError("Only single Google events can be converted to task notes.");
		const key = eventNoteKey(entry.calendar.id, entry.event.id);
		const existing = index.get(key);
		if (existing) {
			const link = readEventNoteLink((await this.read(existing))[GOOGLE_EVENT_NOTE_KEY]);
			if (link?.accountId === context.accountId && eventNoteKey(link.calendarId, link.eventId) === key) return existing;
			index.delete(key);
		}
		const id = this.property(Key.ID);
		const tags = this.property(Key.Tags);
		const title = this.property(Key.Title);
		if (!id || !tags || !title || !this.data.taskNoteIdentifierTag)
			throw new GoogleCalendarError("Configure the task note ID, title, tags, and identifier tag before importing Google events.");
		const folder = eventNoteFolder(this.data.calendarView.newNoteFolder);
		if (folder && !await createFolderRecursively(this.plugin.app, folder))
			throw new GoogleCalendarError("The Google event note folder is unavailable.");
		const slug = event.summary.replace(/[\\/:*?"<>|#^\[\]\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").slice(0, 80) || "Google event";
		const suffix = (await digest(JSON.stringify([context.accountId, entry.calendar.id, entry.event.id]))).slice(0, 20);
		const basename = `${slug} (${suffix})`;
		const path = folder ? `${folder}/${basename}.md` : `${basename}.md`;
		context.assertCurrent();
		const collision = this.plugin.app.vault.getFileByPath(path);
		if (collision) {
			const link = readEventNoteLink((await this.read(collision))[GOOGLE_EVENT_NOTE_KEY]);
			if (link?.accountId === context.accountId && eventNoteKey(link.calendarId, link.eventId) === key) return collision;
			throw new GoogleCalendarError("An unrelated note already uses the Google event's file name.", 409);
		}
		const fm: Frontmatter = {
			[id.id]: this.plugin.vaultScanner.generateTaskId(),
			[title.id]: event.summary,
			[tags.id]: [this.data.taskNoteIdentifierTag],
		};
		this.projectSchedule(fm, event);
		const link = this.link(context, entry.calendar.id, entry.event.id, event, fm, { basename });
		fm[GOOGLE_EVENT_NOTE_KEY] = link;
		const file = await this.plugin.app.vault.create(path, `---\n${stringifyYaml(fm).trimEnd()}\n---\n`);
		this.remember(link, file);
		index.set(key, file);
		await this.rescan(file);
		return file;
	}

	async importFetched(context: EventNotesContext, entries: CalendarEntry[], shouldImport: () => boolean) {
		if (!entries.length || !shouldImport()) return;
		const index = this.index(context.accountId);
		for (const entry of entries) {
			context.assertCurrent();
			if (!shouldImport()) return;
			if (eventSnapshot(entry.event) && !index.has(eventNoteKey(entry.calendar.id, entry.event.id))) await this.import(context, entry, index);
		}
	}

	async export(context: EventNotesContext, task: taskItem, target: GoogleCalendar, vaultId: string, existingEventId?: string) {
		if (!canWrite(target) || task.recurrence || task.recurrenceInstance)
			throw new GoogleCalendarError("Choose a writable calendar and a non-recurring task note.");
		const id = await ensureTaskId(this.plugin, task, context.assertCurrent);
		const cache = this.plugin.vaultScanner.tasksCache;
		if (cache && [...Object.values(cache.Pending).flat(), ...Object.values(cache.Completed).flat()]
			.some(candidate => String(candidate.legacyId) === id && candidate.filePath !== task.filePath))
			throw new GoogleCalendarError("Multiple tasks share this Task Board ID. Give them different IDs before syncing.", 409);
		const file = this.plugin.app.vault.getFileByPath(task.filePath);
		if (!file) throw stale();
		const fm = await this.read(file);
		const local = this.readTask(fm, file);
		if (!local.isNote || local.recurrence || local.id !== id || fm[GOOGLE_EVENT_NOTE_KEY] !== undefined) throw stale();
		if (!local.schedule) throw new GoogleCalendarError("Set the task note's universal date before syncing.");
		const noteKey = await digest(JSON.stringify([vaultId, id]));
		context.assertCurrent();
		let event: GoogleEvent | undefined;
		if (existingEventId) {
			event = await context.api.getEvent(target.id, existingEventId);
			if (event.extendedProperties?.private?.taskBoardVault !== vaultId)
				throw new GoogleCalendarError("The existing Google event does not belong to this vault.", 409);
		} else {
			// Recover the event if Google accepted a previous create but storing the link failed.
			const candidates = (await context.api.listNoteEvents(target.id, noteKey)).filter(event => event.status !== "cancelled");
			if (candidates.length > 1) throw new GoogleCalendarError("More than one Google event is already associated with this task note.", 409);
			event = candidates[0];
			context.assertCurrent();
			event ??= await context.api.createEvent(target.id, {
				summary: local.title, start: local.schedule.start, end: local.schedule.end,
				extendedProperties: { private: { taskBoardVault: vaultId, taskBoardNote: noteKey } },
			});
		}
		const snapshot = eventSnapshot(event);
		if (!snapshot) throw new GoogleCalendarError("The returned Google event could not be linked.");
		const existingFile = this.index(context.accountId).get(eventNoteKey(target.id, event.id));
		if (existingFile && existingFile.path !== file.path)
			throw new GoogleCalendarError("This Google event is already linked to another note.", 409);
		const link = this.link(context, target.id, event.id, snapshot, fm, file);
		await this.plugin.app.fileManager.processFrontMatter(file, (current: Frontmatter) => {
			context.assertCurrent();
			const now = this.readTask(current, file);
			if (!now.isNote || now.id !== id || current[GOOGLE_EVENT_NOTE_KEY] !== undefined) throw stale();
			current[GOOGLE_EVENT_NOTE_KEY] = link;
		});
		this.remember(link, file);
		await this.rescan(file);
		return link;
	}

	async remove(context: EventNotesContext, task: taskItem, afterDelete: () => void) {
		const file = this.plugin.app.vault.getFileByPath(task.filePath);
		if (!file) throw stale();
		const raw = await this.read(file);
		const link = readEventNoteLink(raw[GOOGLE_EVENT_NOTE_KEY]);
		if (!link || link.accountId !== context.accountId || this.readTask(raw, file).id !== String(task.legacyId)) throw stale();
		const calendar = context.calendars.find(c => c.id === link.calendarId);
		if (!link.archived) {
			if (!calendar || !canWrite(calendar)) throw new GoogleCalendarError("This Google calendar is read only.");
			try {
				const event = await context.api.getEvent(calendar.id, link.eventId);
				if (!canEditEvent(calendar, event) || event.recurringEventId || event.recurrence?.length)
					throw new GoogleCalendarError("This Google event cannot be removed from the task note.");
				context.assertCurrent();
				if (event.status !== "cancelled") await context.api.deleteEvent(calendar.id, event);
			} catch (error) { if (!gone(error)) throw error; }
		}
		context.assertCurrent();
		afterDelete();
		await this.plugin.app.fileManager.processFrontMatter(file, (current: Frontmatter) => {
			context.assertCurrent();
			const live = readEventNoteLink(current[GOOGLE_EVENT_NOTE_KEY]);
			if (live?.accountId !== link.accountId || live.calendarId !== link.calendarId || live.eventId !== link.eventId) throw stale();
			delete current[GOOGLE_EVENT_NOTE_KEY];
		});
		this.forget(link);
		await this.rescan(file);
	}

	async refresh(context: EventNotesContext, onlyEdited = false) {
		let firstError: unknown;
		for (const file of new Set(this.index(context.accountId).values())) {
			context.assertCurrent();
			try { await this.refreshNote(context, file, onlyEdited); }
			catch (error) {
				firstError ??= error;
				if (error instanceof GoogleCalendarError && [401, 429].includes(error.status)) break;
			}
		}
		if (firstError) throw firstError;
	}

	private async refreshNote(context: EventNotesContext, file: TFile, onlyEdited: boolean) {
		const raw = await this.read(file);
		const link = readEventNoteLink(raw[GOOGLE_EVENT_NOTE_KEY]);
		if (!link || link.archived || link.accountId !== context.accountId) return;
		const local = this.readTask(raw, file);
		const localKey = localNoteScheduleKey(local.schedule);
		if (onlyEdited && local.title === link.localTitle && localKey === link.localSchedule) return;
		const calendar = context.calendars.find(c => c.id === link.calendarId);
		if (!calendar || !local.isNote || local.recurrence) return;
		let event: GoogleEvent | undefined;
		try { event = await context.api.getEvent(calendar.id, link.eventId); }
		catch (error) { if (!gone(error)) throw error; }
		context.assertCurrent();
		const mutate = async (update: (fm: Frontmatter) => void) => {
			await this.plugin.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
				context.assertCurrent();
				const current = this.readTask(fm, file);
				if (JSON.stringify(readEventNoteLink(fm[GOOGLE_EVENT_NOTE_KEY])) !== JSON.stringify(link) ||
					current.id !== local.id || current.title !== local.title || current.recurrence !== local.recurrence ||
					current.isNote !== local.isNote || localNoteScheduleKey(current.schedule) !== localKey) throw stale();
				update(fm);
			});
			await this.rescan(file);
		};
		if (!event || event.status === "cancelled") {
			await mutate(fm => { fm[GOOGLE_EVENT_NOTE_KEY] = { ...link, archived: true }; });
			return;
		}
		const remote = eventSnapshot(event);
		if (!remote) return; // Recurring series and instances are not mapped.
		const title = reconcileEventField(link.localTitle, link.event.summary, local.title, remote.summary);
		const { action: schedule, desired } = reconcileNoteSchedule(link, local.schedule, remote);
		if (title === "conflict" || schedule === "conflict")
			throw new GoogleCalendarError("A task note and its Google event changed the same field. Make them agree, then refresh Google Calendar.", 409);
		const fields: GoogleEventFields = {};
		if (title === "push" && canEditEvent(calendar, event)) fields.summary = local.title;
		if (schedule === "push" && local.schedule && canEditEvent(calendar, event)) {
			fields.start = desired.start;
			fields.end = desired.end;
		}
		const next = Object.keys(fields).length
			? eventSnapshot(await context.api.updateEvent(calendar.id, event, fields)) : remote;
		if (!next) throw new GoogleCalendarError("The updated Google event could not be read.");
		context.assertCurrent();
		// Only update properties managed by the link. Note body, status, tags, and custom fields stay untouched.
		if (title === "pull" || schedule === "pull" ||
			(title === "same" && local.title === next.summary && local.title !== link.localTitle) ||
			(schedule === "same" && localKey !== link.localSchedule && local.schedule && !link.archived) ||
			JSON.stringify(link.event) !== JSON.stringify(next) || Object.keys(fields).length) {
			await mutate(fm => {
				if (title === "pull") this.writeField(fm, Key.Title, next.summary);
				if (schedule === "pull") this.projectSchedule(fm, next);
				if (fields.end && this.data.universalDate !== Key.EndDate) {
					this.writeField(fm, Key.EndDate, next.end.date
						? getDateOnlyEpochFromLocalDate(new Date(`${next.end.date}T00:00:00`))
						: Date.parse(next.end.dateTime!));
				}
				const updated = this.link(context, calendar.id, event!.id, next, fm, file);
				// A read-only event's local title/schedule are still considered unsynced.
				if (title === "push" && !fields.summary) updated.localTitle = link.localTitle;
				if (schedule === "push" && !fields.start) updated.localSchedule = link.localSchedule;
				fm[GOOGLE_EVENT_NOTE_KEY] = updated;
			});
		}
	}
}
