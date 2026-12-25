import { POMODORO_HISTORY_KEY, readPomodoroHistory } from "./History.js";
import { processTaskNoteFrontmatter } from "../../../utils/task_note/TaskNoteActivityWrites.js";
import { scheduledTasks } from "./Schedule.js";
import type { PomodoroNotify } from "./Notifications.js";
import { entryRecord, entryTimestamp, withTimeSpentSummary } from "./TimeEntries.js";
import { Notice, TFile } from "obsidian";
import type TaskBoard from "../../../../main.js";
import type { customFrontmatterCache } from "../../../interfaces/TaskItem.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../../interfaces/Enums.js";
import { focusMinutes, taskNotes } from "./Selection.js";
import { isTaskNotePresentInFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";

export interface PomodoroState {
 stopped?: boolean;
 autoClearAt?: number;
 duration: number;
 remaining: number;
 runningSince?: number;
 startedAt?: number;
 taskPath?: string;
 selectedTaskPath?: string;
 entryStart?: string;
 pauseStarted?: number;
 scheduledEnd?: number;
 completionNotified?: boolean;
 lastAutoSlot?: string;
 completed: number;
 completedDay: string;
 active: boolean;
}
const DEFAULT_FOCUS_SECONDS = 25 * 60;
const AUTO_CLEAR_DELAY = 10_000;
const localDay = (now: Date) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

/** Owns the timer independently of the view. All countdowns use elapsed wall time. */
export class PomodoroManager {
 state: PomodoroState = { duration: DEFAULT_FOCUS_SECONDS, remaining: DEFAULT_FOCUS_SECONDS, completed: 0, completedDay: localDay(new Date()), active: false };
 private listeners = new Set<() => void>();
 private timer?: number;
 private destroyed = false;
 private busy = false;
 nextTaskMinutes?: number;
 nextTask?: ReturnType<typeof scheduledTasks>[number];
 private completionFailed = false;
 private lastWorkEstimate?: number;
 private notifiedStarts = new Set<string>();
 private notificationDay?: string;
 pendingTaskPath?: string;
 constructor(private plugin: TaskBoard, private notify?: PomodoroNotify, private options?: {
  storageKey: string;
  dedicated: boolean;
  canStart: (path: string) => boolean;
 }) {}
 private get storageKey() { return this.options?.storageKey ?? "task-board-pomodoro-state"; }
 initialize() {
  const saved = this.plugin.app.loadLocalStorage(this.storageKey) as (PomodoroState & { phase?: string }) | null;
  if (saved && Number.isFinite(saved.duration) && saved.duration > 0 && Number.isFinite(saved.remaining) && typeof saved.active === "boolean" && (saved.runningSince === undefined || Number.isFinite(saved.runningSince))) {
   const { phase, ...state } = saved;
   this.state = state;
   if (phase === "short-break" || phase === "long-break") this.prepare();
  }
  if (this.state.active && this.state.startedAt === undefined) this.state.startedAt = this.state.entryStart ? Date.parse(this.state.entryStart) : this.state.runningSince;
  if (!this.state.selectedTaskPath && this.state.taskPath) this.state.selectedTaskPath = this.state.taskPath;
  if (!this.state.active) this.refreshWorkDuration(true);
  void this.tick();
 }
 destroy() { this.destroyed = true; if (this.timer !== undefined) window.clearTimeout(this.timer); }
 get autoSelect() { return !this.options?.dedicated && this.plugin.settings.data.pomodoroAutoSelectNextTask; }
 refreshSchedule() {
  this.refreshWorkDuration();
  void this.tick();
 }
 private scheduleTick() {
  if (this.timer !== undefined) window.clearTimeout(this.timer);
  if (this.destroyed || (this.options?.dedicated && !this.state.active && this.state.autoClearAt === undefined)) return;
  const now = Date.now();
  const cadence = this.state.runningSince !== undefined ? 1000 : 60_000;
  const deadline = Math.min(
   this.completionFailed ? Infinity : this.stopDeadline() ?? Infinity,
   this.state.autoClearAt ?? Infinity,
   !this.state.active ? this.nextTask?.start ?? Infinity : Infinity,
  );
  const delay = Math.min(cadence - now % cadence, Math.max(1, deadline - now));
  this.timer = window.setTimeout(() => { void this.tick(); }, delay);
 }
 get isBusy() { return this.busy; }
 subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
 private save() { this.plugin.app.saveLocalStorage(this.storageKey, this.state); this.emit(); }
 private emit() { this.listeners.forEach(listener => listener()); }
 remaining(now = Date.now()) { return this.state.remaining - (this.state.runningSince === undefined ? 0 : (now - this.state.runningSince) / 1000); }
 private stopDeadline() {
  if (!this.state.active) return;
  const { runningSince, remaining, scheduledEnd, taskPath } = this.state;
  const settings = this.plugin.settings.data;
  const stopOnDuration = !taskPath || settings.pomodoroAutoStopTaskOnDurationComplete !== false;
  const durationLimit = stopOnDuration
   ? runningSince !== undefined ? runningSince + remaining * 1000 : remaining <= 0 ? Date.now() : Infinity
   : Infinity;
  const endLimit = taskPath && settings.pomodoroAutoStopTaskOnEndTime ? scheduledEnd ?? Infinity : Infinity;
  const deadline = Math.min(durationLimit, endLimit);
  return Number.isFinite(deadline) ? deadline : undefined;
 }
 private async finishIfDue(now: number, allowAutoClear = true) {
  const deadline = this.stopDeadline();
  if (deadline === undefined || deadline > now) return false;
  await this.finish(Math.max(this.state.runningSince ?? deadline, deadline), allowAutoClear);
  return true;
 }
 private async exclusive(action: () => Promise<void>): Promise<boolean> {
  if (this.busy) return false;
  this.busy = true; this.emit();
  try { await action(); return true; } catch (error) { new Notice(`Pomodoro: ${error instanceof Error ? error.message : String(error)}`); return false; }
  finally { this.busy = false; this.emit(); this.scheduleTick(); }
 }
 private async entry(path: string, start: string, end?: string, pauseToAdd?: number) {
  const file = this.plugin.app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error("Task note not found. Restore it before continuing.");
  await processTaskNoteFrontmatter(this.plugin, file, (fm: customFrontmatterCache) => {
   if (!end && pauseToAdd === undefined) {
    const tagKey = this.plugin.settings.data.taskProperties.find(p => p.key === String(Key.Tags))?.id;
    if (!isTaskNotePresentInFrontmatter(this.plugin.settings.data.taskNoteIdentifierTag, fm, tagKey)) throw new Error("Only task notes can be tracked.");
   }
   if (fm.timeEntries != null && !Array.isArray(fm.timeEntries)) throw new Error("The task's timeEntries property is not a list.");
   const entries: unknown[] = Array.isArray(fm.timeEntries) ? fm.timeEntries : [];
   if (end || pauseToAdd !== undefined) {
    const records = entries.map(entryRecord);
    const found = records.find(e => entryTimestamp(e?.startTime) === start && e?.endTime == null)
     ?? (end && pauseToAdd === undefined ? records.find(e => entryTimestamp(e?.startTime) === start && entryTimestamp(e?.endTime) === end) : undefined);
    if (!found) throw new Error("The active time entry is missing from the task note.");
    if (pauseToAdd !== undefined) {
     if (found.pauseTotal != null && (typeof found.pauseTotal !== "number" || !Number.isFinite(found.pauseTotal) || found.pauseTotal < 0)) throw new Error("The active time entry has an invalid pause total.");
     found.pauseTotal = (found.pauseTotal as number | undefined ?? 0) + pauseToAdd;
    }
    if (end) found.endTime = end;
   } else {
    if (entries.map(entryRecord).some(e => e?.startTime != null && e.endTime == null)) throw new Error("This task already has an active time entry.");
    entries.push({ startTime: start });
   }
   fm.timeEntries = withTimeSpentSummary(entries);
  });
  // Refresh the task cache even when the vault uses manual scanning.
  void this.plugin.vaultScanner.extractTasksFromFiles([file], false);
 }
 async start(taskPath?: string) { await this.exclusive(async () => {
  if (this.state.active) return;
  const now = Date.now(); const start = new Date(now).toISOString();
  const task = taskPath ? taskNotes(this.plugin).find(task => task.filePath === taskPath) : undefined;
  const scheduledEnd = task && scheduledTasks(this.plugin, now, task)[0]?.assignedEnd;
  if (this.plugin.settings.data.pomodoroAutoStopTaskOnEndTime && scheduledEnd !== undefined && scheduledEnd <= now) throw new Error("The scheduled interval has already ended.");
  if (taskPath) {
   if (this.options && !this.options.canStart(taskPath)) throw new Error("This task already has a focus session.");
   this.pendingTaskPath = taskPath;
   try { await this.entry(taskPath, start); }
   finally { this.pendingTaskPath = undefined; }
  }
  this.state = { ...this.state, active: true, startedAt: now, runningSince: now, scheduledEnd, completionNotified: false, taskPath, entryStart: taskPath ? start : undefined, pauseStarted: undefined, stopped: false, autoClearAt: undefined };
  this.save();
 }); }
 async pause() { await this.exclusive(async () => {
  if (this.state.runningSince === undefined) return;
  const now = Date.now();
  if (await this.finishIfDue(now)) return;
  const consolidate = this.plugin.settings.data.pomodoroStoreNewEntryForPause === false && this.state.taskPath && this.state.entryStart;
  if (!consolidate && this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(now).toISOString());
  this.state.remaining = this.remaining(now); this.state.runningSince = undefined;
  if (consolidate) this.state.pauseStarted = now; else this.state.entryStart = undefined;
  this.save();
 }); }
 async resume() { await this.exclusive(async () => {
  if (!this.state.active || this.state.runningSince !== undefined) return;
  const now = Date.now(); const start = new Date(now).toISOString();
  if (await this.finishIfDue(now)) return;
  if (this.state.taskPath && this.state.entryStart && this.state.pauseStarted !== undefined) {
   await this.entry(this.state.taskPath, this.state.entryStart, undefined, Math.max(0, Math.floor((now - this.state.pauseStarted) / 1000)));
  } else if (this.state.taskPath) {
   await this.entry(this.state.taskPath, start);
   this.state.entryStart = start;
  }
  this.state.pauseStarted = undefined; this.state.runningSince = now; this.save();
 }); }
 async stop() { await this.exclusive(async () => {
  const now = Date.now();
  if (!this.state.active || await this.finishIfDue(now, false)) return;
  if (this.state.taskPath && this.state.entryStart) await this.closeEntry(now);
  this.recordHistory(now, false);
  this.prepare(true);
  this.updateSchedule(now, false);
 }); }
 setDuration(minutes: number) { if (!this.busy && !this.state.active && Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= Math.floor(Number.MAX_SAFE_INTEGER / 60000)) { this.state.duration = minutes * 60; this.state.remaining = minutes * 60; this.save(); } }
 async adjustDuration(delta: 5 | -5) { await this.exclusive(async () => {
  const now = Date.now();
  if (await this.finishIfDue(now)) return;
  const seconds = Math.max(60 - this.state.duration, delta * 60);
  this.state.duration += seconds;
  this.state.remaining += seconds;
  this.save();
  await this.finishIfDue(Date.now());
 }); }
 selectedTask() { return this.state.selectedTaskPath ? taskNotes(this.plugin).find(task => task.filePath === this.state.selectedTaskPath) : undefined; }
 private workMinutes() { return focusMinutes(this.selectedTask(), this.plugin.settings.data.pomodoroInitialDuration, this.plugin.settings.data.timeEstimateProperty); }
 selectTask(path?: string) {
  if (this.busy || this.state.active) return;
  if (path && !taskNotes(this.plugin).some(task => task.filePath === path)) return;
  this.state.selectedTaskPath = path;
  this.state.stopped = false;
  this.state.autoClearAt = undefined;
  this.refreshWorkDuration(true);
  this.scheduleTick();
 }
 refreshWorkDuration(force = false) {
  if (this.busy || this.state.active) return;
  const minutes = this.workMinutes();
  if (force || minutes !== this.lastWorkEstimate) {
   this.lastWorkEstimate = minutes;
   this.state.duration = this.state.remaining = minutes * 60;
   this.save();
  }
 }
 private prepare(stopped = false, autoClearAt?: number) {
  this.completionFailed = false;
  const minutes = this.workMinutes();
  this.lastWorkEstimate = minutes;
  this.state = { ...this.state, duration: minutes * 60, remaining: minutes * 60, active: false, startedAt: undefined, runningSince: undefined, taskPath: undefined, entryStart: undefined, pauseStarted: undefined, scheduledEnd: undefined, stopped, autoClearAt };
  this.save();
 }
 discard() { if (!this.busy && this.state.active) this.prepare(); }
 private async finish(at: number, allowAutoClear: boolean) {
  const { taskPath, entryStart, selectedTaskPath } = this.state;
  if (taskPath && entryStart) await this.closeEntry(at);
  this.recordHistory(at, true);
  const day = localDay(new Date(at));
  this.state.completed = (this.state.completedDay === day ? this.state.completed : 0) + 1;
  this.state.completedDay = day;
  const clear = allowAutoClear && taskPath && taskPath === selectedTaskPath && this.plugin.settings.data.pomodoroAutoClearTaskOnStop;
  this.prepare(true, clear ? Date.now() + AUTO_CLEAR_DELAY : undefined);
  this.updateSchedule(Date.now(), false);
  new Notice("Focus session completed.");
 }
 private recordHistory(at: number, completed: boolean) {
  const { startedAt, taskPath, duration, remaining, runningSince } = this.state;
  if (startedAt === undefined) return;
  const task = taskPath ? taskNotes(this.plugin).find(item => item.filePath === taskPath) : undefined;
  const seconds = Math.max(0, duration - remaining + (runningSince === undefined ? 0 : Math.max(0, at - runningSince) / 1000));
  const history = readPomodoroHistory(this.plugin.app.loadLocalStorage(POMODORO_HISTORY_KEY));
  // A restored timer can retry completion after history was saved but before state was saved.
  if (history.some(entry => entry.startedAt === startedAt && entry.endedAt === at && entry.taskPath === taskPath)) return;
  history.push({ startedAt, endedAt: at, seconds, taskPath, taskTitle: task?.title, completed });
  this.plugin.app.saveLocalStorage(POMODORO_HISTORY_KEY, history);
 }
 private async closeEntry(at: number) {
  const { taskPath, entryStart, pauseStarted } = this.state;
  if (!taskPath || !entryStart) return;
  const pause = pauseStarted === undefined ? undefined : Math.max(0, Math.floor((at - pauseStarted) / 1000));
  await this.entry(taskPath, entryStart, new Date(at).toISOString(), pause);
 }
 private updateSchedule(now: number, select = true) {
  this.nextTaskMinutes = undefined;
  this.nextTask = undefined;
  if (this.state.active) return;
  const slots = this.options?.dedicated ? [] : scheduledTasks(this.plugin, now);
  this.nextTask = slots.find(slot => slot.start > now);
  const current = this.autoSelect ? slots.filter(slot => slot.start <= now).at(-1) : undefined;
  if (this.autoSelect && this.nextTask) this.nextTaskMinutes = Math.ceil((this.nextTask.start - now) / 60_000);

  if (this.state.autoClearAt !== undefined) {
   if (!this.plugin.settings.data.pomodoroAutoClearTaskOnStop) {
    this.state.autoClearAt = undefined;
    this.save();
   } else if (select && now >= this.state.autoClearAt) {
    if (current && current.task.filePath === this.state.selectedTaskPath) this.state.lastAutoSlot = current.key;
    this.selectTask();
    return;
   } else return; // Keep the stopped task visible throughout the grace period.
  }

  if (current && current.end > now && this.state.lastAutoSlot !== current.key) {
   if (current.task.filePath === this.state.selectedTaskPath) {
    this.state.lastAutoSlot = current.key;
    this.save();
   } else if (select) {
    this.state.lastAutoSlot = current.key;
    this.selectTask(current.task.filePath);
   }
  }
 }
 private checkNotifications(now: number, autoStopping: boolean) {
  const settings = this.plugin.settings.data;
  if (!this.notify || !settings.reminderDelivery) return;

  if (!this.options?.dedicated && settings.pomodoroNotifyOnTaskStart) {
   const day = localDay(new Date(now));
   const storageKey = "task-board-pomodoro-start-notifications";
   if (this.notificationDay !== day) {
    this.notificationDay = day;
    const saved = this.plugin.app.loadLocalStorage(storageKey) as { day?: string; keys?: string[] } | null;
    this.notifiedStarts = new Set(saved?.day === day && Array.isArray(saved.keys) ? saved.keys : []);
   }
   for (const slot of scheduledTasks(this.plugin, now)) {
    if (now < slot.start || now >= slot.end || this.notifiedStarts.has(slot.key)) continue;
    this.notifiedStarts.add(slot.key);
    this.plugin.app.saveLocalStorage(storageKey, { day, keys: [...this.notifiedStarts] });
    if (this.state.active && this.state.taskPath === slot.task.filePath) continue;
    this.notify(slot.task, slot.key, "start", async () => {
     const at = Date.now();
     if (!scheduledTasks(this.plugin, at).some(current => current.key === slot.key && current.start <= at && at < current.end)) return true;
     if (this.state.active || this.busy) {
      new Notice("Stop the current Pomodoro before starting another task.");
      return false;
     }
     if (this.state.selectedTaskPath !== slot.task.filePath) this.selectTask(slot.task.filePath);
     await this.start(slot.task.filePath);
     return this.state.active && this.state.taskPath === slot.task.filePath;
    });
   }
  }

  const session = this.state;
  if (!settings.pomodoroNotifyOnDurationComplete || !session.active || !session.taskPath || session.completionNotified) return;
  const task = taskNotes(this.plugin).find(item => item.filePath === session.taskPath);
  if (!task) return;
  const assignedMinutes = Number(task[Key.Duration]);
  const durationReached = Number.isFinite(assignedMinutes) && assignedMinutes > 0 &&
   session.duration - this.remaining(now) >= assignedMinutes * 60;
  if (!durationReached && (session.scheduledEnd === undefined || session.scheduledEnd > now)) return;
  session.completionNotified = true;
  this.save();
  this.notify(task, "pomodoro-completion", "complete", autoStopping ? undefined : async () => {
   if (this.state !== session || !session.active) return true;
   await this.stop();
   return this.state !== session || !session.active;
  });
 }
 private async tick() {
  if (this.busy || this.destroyed) return;
  const now = Date.now();
  const deadline = this.stopDeadline();
  this.checkNotifications(now, deadline !== undefined && deadline <= now && !this.completionFailed);
  if (deadline !== undefined && now >= deadline && !this.completionFailed) {
   const ok = await this.exclusive(async () => { await this.finishIfDue(now); });
   if (!ok) this.completionFailed = true;
  } else {
   this.updateSchedule(now);
   this.emit();
  }
  this.scheduleTick();
 }
 rename(oldPath: string, newPath: string) {
  let changed = false;
  for (const key of ["taskPath", "selectedTaskPath"] as const) {
   const path = this.state[key];
   if (path === oldPath || path?.startsWith(oldPath + "/")) { this.state[key] = newPath + path.slice(oldPath.length); changed = true; }
  }
  if (changed) this.save();
 }
}
