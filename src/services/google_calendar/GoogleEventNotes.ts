import { enableActivity, splitTaskNoteActivity } from "../../utils/task_note/TaskNoteActivity.js";
import { auditTaskNoteWrite, processTaskNoteFrontmatter } from "../../utils/task_note/TaskNoteActivityWrites.js";
import { format } from "date-fns";
import { getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, type TFile } from "obsidian";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../interfaces/Enums.js";
import type { customFrontmatterCache, Reminder, taskItem } from "../../interfaces/TaskItem.js";
import { createFolderRecursively } from "../FileSystem.js";
import { getDateOnlyEpochFromLocalDate } from "../../utils/DateTimeCalculations.js";
import { formatClockTime } from "../../utils/TimeEstimate.js";
import { getTaskPropertyMarkdownValue } from "../../utils/task_note/FrontmatterOperations.js";
import { extractTaskNoteProperties, isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import { canEditEvent, canWrite, type GoogleCalendar, type GoogleCalendarApi, type GoogleEvent, type GoogleEventFields, type GoogleReminders } from "./GoogleCalendarApi.js";
import type { CalendarEntry } from "./GoogleCalendarService.js";
import { GOOGLE_EVENT_NOTE_KEY, eventNoteKey, eventSnapshot, readEventNoteLink, reconcileEventField, type EventSnapshot, type GoogleEventNoteLink } from "./GoogleEventNoteData.js";
import { fromGoogleReminders, googleReminderKey, noteReminderKey, toGoogleReminders } from "./GoogleReminders.js";
import { remindersForEditing } from "../reminders/ReminderValues.js";
import { GoogleCalendarError } from "./GoogleOAuth.js";
import { ensureTaskId } from "./TaskCalendarFiles.js";
import { getTaskSchedule } from "./TaskSchedule.js";
import { compareNoteContent, googleDescriptionWithNote, splitGoogleNoteDescription } from "./GoogleNoteDescription.js";
import { localNoteScheduleKey, mappedNoteSchedule, reconcileNoteSchedule } from "./GoogleEventNoteSchedule.js";

export interface EventNotesContext {
	accountId: string;
	api: GoogleCalendarApi;
	calendars: GoogleCalendar[];
	assertCurrent(): void;
}

type Frontmatter = Record<string, unknown>;
type NoteDocument = { content: string; frontmatter: Frontmatter; body: string };

function parseNote(content: string): NoteDocument {
	const { editable, activity } = splitTaskNoteActivity(content);
	const info = getFrontMatterInfo(editable);
	const parsed: unknown = info.exists ? parseYaml(info.frontmatter) : {};
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw stale();
	const body = info.exists ? editable.slice(info.contentStart) : editable;
	return { content, frontmatter: parsed as Frontmatter, body: activity ? body.replace(/\r?\n\r?\n$/, "\n") : body };
}

function renderNote(frontmatter: Frontmatter, body: string) {
	return `---
${stringifyYaml(frontmatter).trimEnd()}
---
${body}`;
}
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
		const task = values as taskItem;
		return { task, title: values.title || file.basename, schedule: getTaskSchedule(this.data, task, false), id: String(values.id ?? ""),
			isNote: isTaskNotePresentInTags(this.data.taskNoteIdentifierTag, values.tags ?? []), recurrence: values.recurrence };
	}

	private reminderKey(task: taskItem, start: EventSnapshot["start"]) {
		return noteReminderKey(task, start, this.data.taskProperties);
	}

	/** Keep information Google cannot store, such as a label or custom anchor, for matching rules. */
	private importedReminders(task: taskItem, event: EventSnapshot, reminders?: GoogleReminders) {
		const imported = fromGoogleReminders(reminders);
		if (!imported?.length || !reminders?.overrides) return imported;
		const { overrides } = reminders;
		const local = new Map<string, Reminder>();
		for (const reminder of remindersForEditing(task[Key.Reminder])) {
			try {
				const match = toGoogleReminders(
					{ ...task, [Key.Reminder]: [reminder] }, event.start, this.data.taskProperties, event.start.timeZone,
				)?.overrides?.[0];
				if (match) local.set(`${match.method}:${match.minutes}`, reminder);
			} catch { /* Unmatched or invalid local reminders are replaced with the Google rule. */ }
		}
		return imported.map((reminder, index) => {
			const rule = overrides[index];
			return local.get(`${rule.method}:${rule.minutes}`) ?? reminder;
		});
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

	private async readNote(file: TFile): Promise<NoteDocument> {
		return parseNote(await this.plugin.app.vault.read(file));
	}

	private async read(file: TFile): Promise<Frontmatter> { return (await this.readNote(file)).frontmatter; }

	private portable(frontmatter: Frontmatter, excludeProjected = false, legacyHash = false) {
		const excluded = new Set([GOOGLE_EVENT_NOTE_KEY, "__proto__", "constructor", "prototype", this.property(Key.ID)?.id]);
		if (excludeProjected) {
			for (const key of [Key.Title, this.data.universalDate, Key.EndDate, Key.Time, Key.Duration]) excluded.add(this.property(key)?.id);
			if (!legacyHash) excluded.add(this.property(Key.Reminder)?.id);
		}
		return Object.fromEntries(Object.keys(frontmatter).filter(key => !excluded.has(key)).sort()
			.map(key => [key, frontmatter[key]]));
	}

	private contentHash(note: Pick<NoteDocument, "frontmatter" | "body">, legacyHash = false) {
		return digest(renderNote(this.portable(note.frontmatter, true, legacyHash), note.body));
	}

	private reminderContentHash(frontmatter: Frontmatter) {
		const key = this.property(Key.Reminder)?.id;
		return digest(JSON.stringify(key ? frontmatter[key] ?? null : null));
	}

	private async reminderContentBaseline(local: Frontmatter, remote?: Frontmatter) {
		return { local: await this.reminderContentHash(local), remote: remote ? await this.reminderContentHash(remote) : "" };
	}

	private isPristineImport(note: NoteDocument): boolean {
		const props = this.portable(note.frontmatter, true);
		const tagKey = this.property(Key.Tags)?.id;
		return !note.body.trim() && Object.keys(props).every(key => key === tagKey) &&
			(!tagKey || JSON.stringify(props[tagKey]) === JSON.stringify([this.data.taskNoteIdentifierTag]));
	}

	private fromDescription(description: string | undefined) {
		const decoded = splitGoogleNoteDescription(description);
		if (decoded.malformed) throw new GoogleCalendarError("The linked note data in the Google event description is damaged.", 409);
		if (decoded.markdown !== undefined && !getFrontMatterInfo(decoded.markdown).exists)
			throw new GoogleCalendarError("The linked note in the Google event description is missing its properties.", 409);
		try {
			const note = decoded.markdown === undefined ? undefined : parseNote(decoded.markdown);
			return { ...decoded, note };
		} catch {
			throw new GoogleCalendarError("The linked note in the Google event description has unreadable properties.", 409);
		}
	}

	private addTaskNoteTag(fm: Frontmatter) {
		const key = this.property(Key.Tags)?.id;
		if (!key) return;
		const values = extractTaskNoteProperties(fm as customFrontmatterCache, this.plugin.settings);
		if (!isTaskNotePresentInTags(this.data.taskNoteIdentifierTag, values.tags ?? [])) {
			fm[key] = [...(values.tags ?? []), this.data.taskNoteIdentifierTag];
		}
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
		const event = eventSnapshot(entry.event, entry.calendar.timeZone);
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
		const shared = this.data.calendarView.syncEventNoteContent ? this.fromDescription(entry.event.description).note : undefined;
		const fm: Frontmatter = {
			...(shared ? this.portable(shared.frontmatter) : {}),
			[id.id]: this.plugin.vaultScanner.generateTaskId(),
			[title.id]: event.summary,
		};
		this.addTaskNoteTag(fm);
		this.projectSchedule(fm, event);
		this.writeField(fm, Key.Reminder, this.importedReminders(this.readTask(fm, { basename }).task, event, event.reminders));
		const link = this.link(context, entry.calendar.id, entry.event.id, event, fm, { basename });
		link.nativeReminders = true;
		link.localReminders = this.reminderKey(this.readTask(fm, { basename }).task, event.start);
		const body = shared?.body ?? "";
		if (shared) link.noteContent = {
			local: await this.contentHash({ frontmatter: fm, body }), remote: await this.contentHash(shared), version: 2,
			reminders: await this.reminderContentBaseline(fm, shared.frontmatter),
		};
		fm[GOOGLE_EVENT_NOTE_KEY] = link;
		context.assertCurrent();
		const content = renderNote(fm, body);
		const file = await this.plugin.app.vault.create(path, this.data.autoAddActivity ? enableActivity(content) : content);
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
		const document = await this.readNote(file);
		const fm = document.frontmatter;
		const local = this.readTask(fm, file);
		if (!local.isNote || local.recurrence || local.id !== id || fm[GOOGLE_EVENT_NOTE_KEY] !== undefined) throw stale();
		if (!local.schedule) throw new GoogleCalendarError("Set the task note's universal date before syncing.");
		const noteKey = await digest(JSON.stringify([vaultId, id]));
		context.assertCurrent();
		let event: GoogleEvent | undefined;
		let created = false;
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
			if (!event) {
				const reminders = toGoogleReminders(local.task, local.schedule.start, this.data.taskProperties, target.timeZone);
				event = await context.api.createEvent(target.id, {
					summary: local.title, start: local.schedule.start, end: local.schedule.end,
					...(reminders ? { reminders } : {}),
					...(this.data.calendarView.syncEventNoteContent ? {
						description: googleDescriptionWithNote("", renderNote(this.portable(fm), document.body)),
					} : {}),
					extendedProperties: { private: { taskBoardVault: vaultId, taskBoardNote: noteKey } },
				});
				created = true;
			}
		}
		const snapshot = eventSnapshot(event, target.timeZone);
		if (!snapshot) throw new GoogleCalendarError("The returned Google event could not be linked.");
		const existingFile = this.index(context.accountId).get(eventNoteKey(target.id, event.id));
		if (existingFile && existingFile.path !== file.path)
			throw new GoogleCalendarError("This Google event is already linked to another note.", 409);
		const link = this.link(context, target.id, event.id, snapshot, fm, file);
		if (created) {
			link.nativeReminders = true;
			link.localReminders = this.reminderKey(local.task, snapshot.start);
		}
		if (this.data.calendarView.syncEventNoteContent) {
			const shared = this.fromDescription(event.description).note;
			const localHash = await this.contentHash(document);
			if (shared && await this.contentHash(shared) === localHash) link.noteContent = {
				local: localHash, remote: localHash, version: 2, reminders: await this.reminderContentBaseline(fm, shared.frontmatter),
			};
		}
		await processTaskNoteFrontmatter(this.plugin, file, (current: Frontmatter) => {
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
		await processTaskNoteFrontmatter(this.plugin, file, (current: Frontmatter) => {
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
		const document = await this.readNote(file);
		const raw = document.frontmatter;
		const link = readEventNoteLink(raw[GOOGLE_EVENT_NOTE_KEY]);
		if (!link || link.archived || link.accountId !== context.accountId) return;
		const local = this.readTask(raw, file);
		const localKey = localNoteScheduleKey(local.schedule);
		const currentReminderKey = this.reminderKey(local.task, mappedNoteSchedule(link, local.schedule).start);
		const savedReminderKey = link.localReminders ?? "";
		// An older key can describe the same local rules, before timed Start Date anchoring.
		const anchorUpgraded = link.nativeReminders && currentReminderKey !== savedReminderKey &&
			noteReminderKey(local.task, mappedNoteSchedule(link, local.schedule).start) === savedReminderKey;
		const reminderEdited = currentReminderKey !== savedReminderKey && !anchorUpgraded &&
			(link.nativeReminders || currentReminderKey !== "[]" || savedReminderKey !== "");
		const share = this.data.calendarView.syncEventNoteContent === true;
		const savedReminderContent = link.noteContent?.reminders;
		const localReminderContent = share ? await this.reminderContentHash(raw) : "";
		const legacyHash = !!link.noteContent && link.noteContent.version !== 2;
		const localHash = share ? await this.contentHash(document, legacyHash) : "";
		if (onlyEdited && local.title === link.localTitle && localKey === link.localSchedule &&
			!reminderEdited && !anchorUpgraded && (!share || (localHash === link.noteContent?.local &&
				(!savedReminderContent || localReminderContent === savedReminderContent.local)))) return;
		const calendar = context.calendars.find(c => c.id === link.calendarId);
		if (!calendar || !local.isNote || local.recurrence) return;
		let event: GoogleEvent | undefined;
		try { event = await context.api.getEvent(calendar.id, link.eventId); }
		catch (error) { if (!gone(error)) throw error; }
		context.assertCurrent();
		const mutate = async (update: (fm: Frontmatter) => void) => {
			await processTaskNoteFrontmatter(this.plugin, file, (fm: Frontmatter) => {
				context.assertCurrent();
				const current = this.readTask(fm, file);
				if (JSON.stringify(readEventNoteLink(fm[GOOGLE_EVENT_NOTE_KEY])) !== JSON.stringify(link) ||
					current.id !== local.id || current.title !== local.title || current.recurrence !== local.recurrence ||
					current.isNote !== local.isNote || localNoteScheduleKey(current.schedule) !== localKey ||
					this.reminderKey(current.task, mappedNoteSchedule(link, current.schedule).start) !== currentReminderKey) throw stale();
				update(fm);
			});
			await this.rescan(file);
		};
		if (!event || event.status === "cancelled") {
			await mutate(fm => { fm[GOOGLE_EVENT_NOTE_KEY] = { ...link, archived: true }; });
			return;
		}
		const remote = eventSnapshot(event, calendar.timeZone);
		if (!remote) return; // Recurring series and instances are not mapped.
		const title = reconcileEventField(link.localTitle, link.event.summary, local.title, remote.summary);
		const { action: schedule, desired } = reconcileNoteSchedule(link, local.schedule, remote);
		if (title === "conflict" || schedule === "conflict")
			throw new GoogleCalendarError("A task note and its Google event changed the same field. Make them agree, then refresh Google Calendar.", 409);
		const writable = canEditEvent(calendar, event);
		const fields: GoogleEventFields = {};
		if (title === "push" && writable) fields.summary = local.title;
		if (schedule === "push" && local.schedule && writable) {
			fields.start = desired.start;
			fields.end = desired.end;
		}
		const project = (fm: Frontmatter, snapshot: EventSnapshot) => {
			if (title === "pull") this.writeField(fm, Key.Title, snapshot.summary);
			if (schedule === "pull") this.projectSchedule(fm, snapshot);
			if (fields.end && this.data.universalDate !== Key.EndDate) {
				this.writeField(fm, Key.EndDate, snapshot.end.date
					? getDateOnlyEpochFromLocalDate(new Date(`${snapshot.end.date}T00:00:00`))
					: Date.parse(snapshot.end.dateTime!));
			}
		};
		const decoded = share ? this.fromDescription(event.description) : undefined;
		const remoteDocument = decoded?.note;
		const remoteHash = remoteDocument ? await this.contentHash(remoteDocument, legacyHash) : "";
		let contentAction = share ? compareNoteContent(link.noteContent, localHash, remoteHash) : "same";
		if (contentAction === "conflict" && !link.noteContent && remoteDocument && this.isPristineImport(document)) contentAction = "pull";
		if (contentAction === "conflict")
			throw new GoogleCalendarError("The linked note content differs in Obsidian and Google Calendar. Keep the desired copy before syncing again.", 409);

		let body = document.body;
		let fm = { ...raw };
		if (contentAction === "pull" && remoteDocument) {
			// Title, schedule and native reminders are merged independently of the cloud document.
			const transferable = this.portable(raw, true);
			fm = {
				...Object.fromEntries(Object.entries(raw).filter(([key]) => !Object.hasOwn(transferable, key))),
				...this.portable(remoteDocument.frontmatter, true),
			};
			this.addTaskNoteTag(fm);
			body = remoteDocument.body;
		}
		const projected = { ...fm };
		const finalSchedule = { ...remote, start: fields.start ?? remote.start, end: fields.end ?? remote.end };
		project(projected, finalSchedule);
		let projectedTask = this.readTask(projected, file).task;
		let syncedReminderKey = savedReminderKey;
		const reminderProperty = this.property(Key.Reminder);
		const remoteReminderKey = googleReminderKey(event.reminders);
		const remoteReminderEdited = remoteReminderKey !== googleReminderKey(link.event.reminders);
		let pulledReminders = false;
		let importedReminders: taskItem[Key.Reminder];
		let publishReminderContent = false;
		if (reminderProperty && remoteDocument) {
			const remoteContent = await this.reminderContentHash(remoteDocument.frontmatter);
			const reminderContentAction = savedReminderContent
				? reconcileEventField(savedReminderContent.local, savedReminderContent.remote, localReminderContent, remoteContent)
				: contentAction;
			// The encoded note can restore labels and anchors that native Google reminders cannot store.
			// Only apply the copy when it produces the current native reminders.
			if (!reminderEdited && (reminderContentAction === "pull" || reminderContentAction === "conflict")) {
				const reminderKey = reminderProperty.id;
				const candidate = this.readTask({ ...projected, [reminderKey]: remoteDocument.frontmatter[reminderKey] }, file).task;
				let compatible = false;
				try {
					compatible = googleReminderKey(toGoogleReminders(candidate, finalSchedule.start, this.data.taskProperties, calendar.timeZone)) === remoteReminderKey;
				} catch { /* The native Google reminders take precedence over an incompatible snapshot. */ }
				if (compatible) {
					if (reminderContentAction === "conflict")
						throw new GoogleCalendarError("Reminder details changed in both copies of the linked note. Make them agree, then refresh.", 409);
					pulledReminders = true;
					importedReminders = candidate[Key.Reminder];
					this.writeField(projected, Key.Reminder, importedReminders);
					projectedTask = candidate;
					syncedReminderKey = this.reminderKey(projectedTask, finalSchedule.start);
				}
			}
			publishReminderContent = reminderContentAction === "push";
		}
		if (reminderProperty) {
			if (reminderEdited || (anchorUpgraded && !remoteReminderEdited)) {
				const desiredReminders = toGoogleReminders(projectedTask, finalSchedule.start, this.data.taskProperties, calendar.timeZone);
				if (googleReminderKey(desiredReminders) === remoteReminderKey) {
					syncedReminderKey = this.reminderKey(projectedTask, finalSchedule.start);
				} else {
					if (remoteReminderEdited)
						throw new GoogleCalendarError("Reminders changed in the task note and in Google Calendar. Make them agree, then refresh.", 409);
					if (writable) {
						if (!event.etag) throw new GoogleCalendarError("Google did not provide a revision for the reminders. Refresh and try again.", 409);
						fields.reminders = desiredReminders ?? { useDefault: true };
						syncedReminderKey = this.reminderKey(projectedTask, finalSchedule.start);
					}
				}
			} else if (remoteReminderEdited || !link.nativeReminders || schedule === "pull") {
				// Keep any existing Task Board reminder details if the rules still produce the native values.
				let sameRules = false;
				try {
					sameRules = googleReminderKey(toGoogleReminders(projectedTask, finalSchedule.start, this.data.taskProperties, calendar.timeZone)) === remoteReminderKey;
				} catch { /* Native reminder rules replace invalid or stale note reminders. */ }
				if (!sameRules) {
					pulledReminders = true;
					importedReminders = this.importedReminders(projectedTask, finalSchedule, event.reminders);
					this.writeField(projected, Key.Reminder, importedReminders);
				}
				syncedReminderKey = this.reminderKey(this.readTask(projected, file).task, finalSchedule.start);
			}
		}
		const projectReminders = (frontmatter: Frontmatter) => {
			if (pulledReminders) this.writeField(frontmatter, Key.Reminder, importedReminders);
		};

		if (decoded && writable) {
			const markdown = renderNote(this.portable(projected), body);
			// Refresh the complete snapshot for modeled changes without rewriting it on every read.
			if (contentAction === "push" || publishReminderContent || fields.reminders || (contentAction !== "pull" &&
				(title === "pull" || schedule === "pull" || pulledReminders || Object.keys(fields).length))) {
				if (markdown !== decoded.markdown) fields.description = googleDescriptionWithNote(decoded.description, markdown);
			}
			if (this.data.calendarView.syncEventNoteContent !== true) throw stale();
			if (fields.description) {
				if (!event.etag) throw new GoogleCalendarError("Google did not provide a revision for the linked note. Refresh and try again.", 409);
				if (await this.plugin.app.vault.read(file) !== document.content) throw stale();
			}
		}
		if (fields.reminders && await this.plugin.app.vault.read(file) !== document.content) throw stale();
		context.assertCurrent();
		const result = Object.keys(fields).length ? await context.api.updateEvent(calendar.id, event, fields) : event;
		const next = eventSnapshot(result, calendar.timeZone);
		if (!next) throw new GoogleCalendarError("The updated Google event could not be read.");
		if (fields.reminders && googleReminderKey(fields.reminders) !== googleReminderKey(result.reminders))
			throw new GoogleCalendarError("Google Calendar could not preserve the requested reminders.", 409);
		if (fields.description && splitGoogleNoteDescription(fields.description).markdown !== splitGoogleNoteDescription(result.description).markdown)
			throw new GoogleCalendarError("Google Calendar could not preserve the full note in the event description.", 409);
		context.assertCurrent();
		const nextLink = (now: Frontmatter) => {
			const updated = this.link(context, calendar.id, event.id, next, now, file);
			// A read-only event's local title/schedule are still considered unsynced.
			if (title === "push" && !fields.summary) updated.localTitle = link.localTitle;
			if (schedule === "push" && !fields.start) updated.localSchedule = link.localSchedule;
			if (link.noteContent) updated.noteContent = link.noteContent;
			if (reminderProperty) {
				updated.nativeReminders = true;
				updated.localReminders = syncedReminderKey;
			}
			return updated;
		};
		if (share) {
			project(fm, next);
			projectReminders(fm);
			const updated = nextLink(fm);
			const resultingDoc = this.fromDescription(result.description).note;
			updated.noteContent = {
				local: contentAction === "push" && !fields.description && link.noteContent?.version === 2
					? link.noteContent.local : await this.contentHash({ frontmatter: fm, body }),
				remote: resultingDoc ? await this.contentHash(resultingDoc) : "",
				version: 2,
				reminders: publishReminderContent && !writable && savedReminderContent ? savedReminderContent
					: await this.reminderContentBaseline(fm, resultingDoc?.frontmatter),
			};
			if (JSON.stringify(link) === JSON.stringify(updated) && contentAction !== "pull") return;
			fm[GOOGLE_EVENT_NOTE_KEY] = updated;
			await this.plugin.app.vault.process(file, current => {
				context.assertCurrent();
				if (current !== document.content || this.data.calendarView.syncEventNoteContent !== true) throw stale();
				return auditTaskNoteWrite(this.plugin, current, renderNote(fm, body));
			});
			await this.rescan(file);
		} else if (title === "pull" || schedule === "pull" ||
			(title === "same" && local.title === next.summary && local.title !== link.localTitle) ||
			(schedule === "same" && localKey !== link.localSchedule && local.schedule) ||
			pulledReminders || (reminderProperty && !link.nativeReminders) || syncedReminderKey !== savedReminderKey || JSON.stringify(link.event) !== JSON.stringify(next) || Object.keys(fields).length) {
			await mutate(fm => {
				project(fm, next);
				projectReminders(fm);
				fm[GOOGLE_EVENT_NOTE_KEY] = nextLink(fm);
			});
		}
	}
}
