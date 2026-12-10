import type TaskBoard from "../../../main.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { canWrite, type GoogleCalendar, type GoogleCalendarApi, type GoogleEvent, type GoogleEventFields } from "./GoogleCalendarApi.js";
import { GoogleCalendarError } from "./GoogleOAuth.js";
import { applyGoogleSchedule, ensureTaskId, taskEventTitle } from "./TaskCalendarFiles.js";
import { getTaskSchedule, scheduleKey, scheduleToTaskFields } from "./TaskSchedule.js";

export interface Binding {
	calendarId: string;
	eventId: string;
	taskSchedule: string;
	googleSchedule: string;
	titleHash: string;
	deleted?: boolean;
}

/** Remote changes to unrelated fields (including title) do not cause a schedule write. */
export function planScheduleChange(binding: Binding, taskSchedule: string, googleSchedule: string) {
	const local = taskSchedule !== binding.taskSchedule;
	const remote = googleSchedule !== binding.googleSchedule;
	if (taskSchedule === googleSchedule) return "none";
	return local && remote ? "conflict" : local ? "push" : remote ? "pull" : "none";
}

async function hash(value: string) {
	const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export class GoogleCalendarSync {
	constructor(private readonly plugin: TaskBoard) {}

	private tasks() {
		const { Pending, Completed } = this.plugin.vaultScanner.tasksCache;
		return [...Object.values(Pending).flat(), ...Object.values(Completed).flat()];
	}

	eligible(task: taskItem, automatic = false) {
		return !!getTaskSchedule(this.plugin.settings.data, task, automatic);
	}

	async run(context: SyncContext, manualTask?: taskItem) {
		const { target, bindings, auto, assertCurrent, assertAuto } = context;
		const tasks = this.tasks();
		const idCounts = new Map<string, number>();
		const remote = new Map<string, Map<string, GoogleEvent>>();
		for (const task of tasks) {
			if (task.legacyId) {
				const id = String(task.legacyId);
				idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
			}
		}
		const candidates = manualTask ? [manualTask] : tasks.filter(task =>
			!task.googleCalendarEvent && !bindings[String(task.legacyId)]?.deleted &&
			(bindings[String(task.legacyId)] || (auto && target && this.eligible(task, true))));
		let firstError: unknown;
		let changed = false;
		for (const task of candidates) {
			assertCurrent();
			try {
				if (task.legacyId && (idCounts.get(String(task.legacyId)) ?? 0) > 1)
					throw new GoogleCalendarError("Multiple tasks share an ID. Give them different IDs before syncing.", 409);
				const binding = bindings[String(task.legacyId)];
				const calendar = binding ? context.calendars.find(c => c.id === binding.calendarId) : target;
				if (!calendar || !canWrite(calendar)) throw new GoogleCalendarError("Choose a writable Google Calendar for task events.", 409);
				if (!manualTask && !binding) assertAuto();
				changed = await this.syncTask(context, calendar, task, remote, !!manualTask, !!binding) || changed;
			} catch (error) {
				firstError ??= error;
				if (!(error instanceof GoogleCalendarError) || [0, 401, 403, 429].includes(error.status)) break;
			}
		}
		return { changed, error: firstError };
	}

	private async syncTask(
		context: SyncContext, calendar: GoogleCalendar, task: taskItem, remote: Map<string, Map<string, GoogleEvent>>, manual: boolean, linked: boolean,
	) {
		const { api, bindings, assertCurrent, assertAuto, save, vaultId } = context;
		const settings = this.plugin.settings.data;
		const local = getTaskSchedule(settings, task, !manual && !linked);
		if (!local) {
			if (manual) throw new GoogleCalendarError("Set the task's universal date before syncing.");
			return false;
		}
		const assertCanWrite = !manual && !linked ? assertAuto : assertCurrent;
		if (!manual && !remote.has(calendar.id)) {
			// One paginated lookup per destination per run, including events outside the current view.
			const rows = await api.listTaskEvents(calendar.id, vaultId);
			assertCanWrite();
			remote.set(calendar.id, new Map(rows.map(row => [row.id, row])));
		}
		const legacyId = await ensureTaskId(this.plugin, task, assertCanWrite);
		assertCanWrite();
		const { Pending, Completed } = this.plugin.vaultScanner.tasksCache;
		const currentFile = [...Pending[task.filePath] ?? [], ...Completed[task.filePath] ?? []];
		const fresh = (task.legacyId ? currentFile : this.tasks()).filter(item => String(item.legacyId) === legacyId);
		if (fresh.length !== 1 || (task.legacyId && fresh[0].title !== task.title) ||
			scheduleKey(getTaskSchedule(settings, fresh[0], false) ?? {}) !== scheduleKey(local))
			throw new GoogleCalendarError("A task changed before it could be synced. Rescan its file and try again.", 409);
		task = fresh[0];
		const eventId = bindings[legacyId]?.eventId ?? `taskboard${await hash(`${vaultId}:${legacyId}`)}`;
		const existing = bindings[legacyId];
		if (existing?.deleted) throw new GoogleCalendarError("The linked event was deleted in Google Calendar.", 410);
		const summary = taskEventTitle(this.plugin, task);
		const titleHash = await hash(summary);
		const localKey = scheduleKey(local);
		assertCanWrite();
		let event = remote.get(calendar.id)?.get(eventId);
		if (manual || (existing && !event)) {
			try { event = await api.getEvent(calendar.id, eventId); }
			catch (error) {
				if (!(error instanceof GoogleCalendarError) || ![404, 410].includes(error.status)) throw error;
			}
		}
		assertCanWrite();
		if ((existing && !event) || event?.status === "cancelled") {
			bindings[legacyId] = {
				calendarId: calendar.id, eventId, taskSchedule: localKey, googleSchedule: localKey, titleHash, deleted: true,
			};
			save();
			if (manual) throw new GoogleCalendarError("The linked event was deleted in Google Calendar.", 410);
			return true;
		}
		if (event && event.extendedProperties?.private?.taskBoardVault !== vaultId)
			throw new GoogleCalendarError("The existing Google event does not belong to this vault.", 409);
		let changed = false;
		if (!event) {
			try {
				event = await api.createEvent(calendar.id, {
					id: eventId, summary, start: local.start, end: local.end,
					extendedProperties: { private: { taskBoardVault: vaultId } },
				});
				changed = true;
			} catch (error) {
				if (!(error instanceof GoogleCalendarError) || error.status !== 409) throw error;
				assertCanWrite();
				event = await api.getEvent(calendar.id, eventId);
				if (event.extendedProperties?.private?.taskBoardVault !== vaultId || event.status === "cancelled") throw error;
			}
			assertCanWrite();
			remote.get(calendar.id)?.set(eventId, event);
		}
		let taskSchedule = localKey;
		if (existing) {
			const remoteKey = scheduleKey(event);
			const action = planScheduleChange(existing, localKey, remoteKey);
			const fields: GoogleEventFields = {};
			if (existing.titleHash !== titleHash) fields.summary = summary;
			if (action === "conflict" && !manual)
				throw new GoogleCalendarError("A task and its linked Google event were rescheduled independently. Use Sync to Google Calendar on the task to keep its schedule.", 409);
			if (action === "push" || action === "conflict") {
				fields.start = local.start;
				fields.end = local.end;
			}
			if (action === "pull") {
				if (task.recurrence) throw new GoogleCalendarError("Change a recurring task's schedule in Task Board.", 409);
				const changes = scheduleToTaskFields(settings, local, event);
				const next = changes && getTaskSchedule(settings, { ...task, ...changes }, false);
				if (!next || scheduleKey(next) !== remoteKey)
					throw new GoogleCalendarError("A linked Google event changed to a schedule the task cannot represent.", 409);
				await applyGoogleSchedule(this.plugin, task, local, changes, remoteKey, assertCurrent);
				taskSchedule = remoteKey;
				changed = true;
			}
			assertCurrent();
			if (Object.keys(fields).length) {
				event = await api.updateEvent(calendar.id, event, fields);
				changed = true;
			}
		}
		assertCanWrite();
		const next = { calendarId: calendar.id, eventId, taskSchedule, googleSchedule: scheduleKey(event), titleHash };
		if (JSON.stringify(existing) !== JSON.stringify(next)) {
			bindings[legacyId] = next;
			save();
		}
		return changed;
	}
}

interface SyncContext {
	api: GoogleCalendarApi;
	calendars: GoogleCalendar[];
	target?: GoogleCalendar;
	bindings: Record<string, Binding>;
	auto: boolean;
	vaultId: string;
	assertCurrent: () => void;
	assertAuto: () => void;
	save: () => void;
}
