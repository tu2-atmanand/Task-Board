import { scheduledTasks } from "./Schedule.js";
import { formatClockTime } from "../../../utils/TimeEstimate.js";
import { entryRecord, entryTimestamp, withTimeSpentSummary } from "./TimeEntries.js";
import { Notice, TFile } from "obsidian";
import type TaskBoard from "../../../../main.js";
import type { customFrontmatterCache } from "../../../interfaces/TaskItem.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../../interfaces/Enums.js";
import { focusEstimate, focusMinutes, taskNotes } from "./Selection.js";
import { isTaskNotePresentInFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";

export type Phase = "work" | "short-break" | "long-break";
export interface PomodoroState {
 phase: Phase;
 duration: number;
 remaining: number;
 runningSince?: number;
 taskPath?: string;
 selectedTaskPath?: string;
 entryStart?: string;
 scheduledEnd?: number;
 lastAutoSlot?: string;
 completed: number;
 completedDay: string;
 active: boolean;
}
const durations: Record<Phase, number> = { work: 25 * 60, "short-break": 5 * 60, "long-break": 15 * 60 };
const localDay = (now: Date) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

/** Owns the timer independently of the view. All countdowns use elapsed wall time. */
export class PomodoroManager {
 state: PomodoroState = { phase: "work", duration: durations.work, remaining: durations.work, completed: 0, completedDay: localDay(new Date()), active: false };
 private listeners = new Set<() => void>();
 private timer?: number;
 private destroyed = false;
 private busy = false;
 nextTaskMinutes?: number;
 private completionFailed = false;
 private lastWorkEstimate?: number;
 constructor(private plugin: TaskBoard) {}
 initialize() {
  const saved = this.plugin.app.loadLocalStorage("task-board-pomodoro-state") as PomodoroState | null;
  if (saved && ["work", "short-break", "long-break"].includes(saved.phase) && Number.isFinite(saved.duration) && saved.duration > 0 && Number.isFinite(saved.remaining) && typeof saved.active === "boolean" && (saved.runningSince === undefined || Number.isFinite(saved.runningSince))) this.state = saved;
  if (!this.state.selectedTaskPath && this.state.taskPath) this.state.selectedTaskPath = this.state.taskPath;
  if (!this.state.active && this.state.phase === "work") this.refreshWorkDuration(true);
  void this.tick();
 }
 destroy() { this.destroyed = true; if (this.timer !== undefined) window.clearTimeout(this.timer); }
 get autoSelect() { return this.plugin.settings.data.pomodoroAutoSelectNextTask; }
 refreshSchedule() {
  if (!this.busy && this.autoSelect && !this.state.active && this.state.phase !== "work") this.prepare("work");
  this.refreshWorkDuration();
  void this.tick();
 }
 private scheduleTick() {
  if (this.timer !== undefined) window.clearTimeout(this.timer);
  if (this.destroyed) return;
  const now = Date.now();
  const cadence = this.state.runningSince !== undefined ? 1000 : 60_000;
  const deadline = this.stopDeadline();
  const delay = deadline !== undefined && !this.completionFailed ? Math.min(cadence - now % cadence, Math.max(1, deadline - now)) : cadence - now % cadence;
  this.timer = window.setTimeout(() => { void this.tick(); }, delay);
 }
 get isBusy() { return this.busy; }
 subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
 private save() { this.plugin.app.saveLocalStorage("task-board-pomodoro-state", this.state); this.emit(); }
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
 private async finishIfDue(now: number) {
  const deadline = this.stopDeadline();
  if (deadline === undefined || deadline > now) return false;
  await this.finish(Math.max(this.state.runningSince ?? deadline, deadline));
  return true;
 }
 private async exclusive(action: () => Promise<void>): Promise<boolean> {
  if (this.busy) return false;
  this.busy = true; this.emit();
  try { await action(); return true; } catch (error) { new Notice(`Pomodoro: ${error instanceof Error ? error.message : String(error)}`); return false; }
  finally { this.busy = false; this.emit(); this.scheduleTick(); }
 }
 private async entry(path: string, start: string, end?: string) {
  const file = this.plugin.app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error("Task note not found. Restore it before continuing.");
  await this.plugin.app.fileManager.processFrontMatter(file, (fm: customFrontmatterCache) => {
   if (!end) {
    const tagKey = this.plugin.settings.data.taskProperties.find(p => p.key === String(Key.Tags))?.id;
    if (!isTaskNotePresentInFrontmatter(this.plugin.settings.data.taskNoteIdentifierTag, fm, tagKey)) throw new Error("Only task notes can be tracked.");
   }
   if (fm.timeEntries != null && !Array.isArray(fm.timeEntries)) throw new Error("The task's timeEntries property is not a list.");
   const entries: unknown[] = Array.isArray(fm.timeEntries) ? fm.timeEntries : [];
   if (end) {
    const found = entries.map(entryRecord).find(e => entryTimestamp(e?.startTime) === start);
    if (!found) throw new Error("The active time entry is missing from the task note.");
    if (found.endTime && entryTimestamp(found.endTime) !== end) throw new Error("The active time entry was already changed.");
    found.endTime = end;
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
  const task = taskPath && this.state.phase === "work" ? taskNotes(this.plugin).find(task => task.filePath === taskPath) : undefined;
  const scheduledEnd = task && scheduledTasks(this.plugin, now, task)[0]?.assignedEnd;
  if (this.plugin.settings.data.pomodoroAutoStopTaskOnEndTime && scheduledEnd !== undefined && scheduledEnd <= now) throw new Error("The scheduled interval has already ended.");
  if (this.state.phase === "work" && taskPath) await this.entry(taskPath, start);
  this.state = { ...this.state, active: true, runningSince: now, scheduledEnd, taskPath: this.state.phase === "work" ? taskPath : undefined, entryStart: this.state.phase === "work" && taskPath ? start : undefined };
  this.save();
 }); }
 async pause() { await this.exclusive(async () => {
  if (this.state.runningSince === undefined) return;
  const now = Date.now();
  if (await this.finishIfDue(now)) return;
  if (this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(now).toISOString());
  this.state.remaining = this.remaining(now); this.state.runningSince = undefined; this.state.entryStart = undefined; this.save();
 }); }
 async resume() { await this.exclusive(async () => {
  if (!this.state.active || this.state.runningSince !== undefined) return;
  const now = Date.now(); const start = new Date(now).toISOString();
  if (await this.finishIfDue(now)) return;
  if (this.state.taskPath) await this.entry(this.state.taskPath, start);
  this.state.runningSince = now; this.state.entryStart = this.state.taskPath ? start : undefined; this.save();
 }); }
 async stop() { await this.exclusive(async () => {
  const now = Date.now();
  if (await this.finishIfDue(now)) return;
  if (this.state.runningSince !== undefined && this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(now).toISOString());
  this.prepare("work");
 }); }
 skipBreak() { if (!this.state.active && this.state.phase !== "work") this.prepare("work"); }
 setDuration(minutes: number) { if (!this.busy && !this.state.active && Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= Math.floor(Number.MAX_SAFE_INTEGER / 60000)) { this.state.duration = minutes * 60; this.state.remaining = minutes * 60; this.save(); } }
 async adjustDuration(delta: 5 | -5) { await this.exclusive(async () => {
  const now = Date.now();
  if (await this.finishIfDue(now)) return;
  const path = this.state.active ? this.state.taskPath : this.state.selectedTaskPath;
  const task = path && this.state.phase === "work" ? taskNotes(this.plugin).find(item => item.filePath === path) : undefined;
  const settings = this.plugin.settings.data;
  let seconds = delta * 60;
  if (task) {
   const file = this.plugin.app.vault.getFileByPath(task.filePath);
   if (!file) throw new Error("Task note not found.");
   const property = (key: Key) => settings.taskProperties.find(item => item.key === String(key))?.id || key;
   const timeKey = property(Key.Time);
   const durationKey = property(Key.Duration);
   let wroteEstimate = false;
   await this.plugin.app.fileManager.processFrontMatter(file, (fm: customFrontmatterCache) => {
    if (!isTaskNotePresentInFrontmatter(settings.taskNoteIdentifierTag, fm, property(Key.Tags))) throw new Error("Only task notes can be tracked.");
    const current = { ...task, time: typeof fm[timeKey] === "string" ? fm[timeKey] : undefined, duration: Number(fm[durationKey]) };
    const estimate = focusEstimate(current, settings.timeEstimateProperty);
    if (!estimate) return;
    const minutes = estimate.minutes + delta;
    if (minutes < 1 || (estimate.key === Key.Time && estimate.start + minutes > 1440)) throw new Error("The adjusted estimate must fit inside the scheduled day.");
    if (estimate.key === Key.Time) fm[timeKey] = `${formatClockTime(estimate.start)} - ${formatClockTime(estimate.start + minutes)}`;
    else fm[durationKey] = minutes;
    wroteEstimate = true;
   });
   if (wroteEstimate) {
    if (this.state.scheduledEnd !== undefined) this.state.scheduledEnd += seconds * 1000;
    await this.plugin.vaultScanner.extractTasksFromFiles([file], false);
    this.lastWorkEstimate = this.workMinutes();
   }
  }
  seconds = Math.max(60 - this.state.duration, seconds);
  this.state.duration += seconds;
  this.state.remaining += seconds;
  this.save();
  await this.finishIfDue(Date.now());
 }); }
 selectedTask() { return this.state.selectedTaskPath ? taskNotes(this.plugin).find(task => task.filePath === this.state.selectedTaskPath) : undefined; }
 private workMinutes() { return focusMinutes(this.selectedTask(), this.plugin.settings.data.pomodoroInitialDuration, this.plugin.settings.data.timeEstimateProperty); }
 selectTask(path?: string) {
  if (this.busy || this.state.active || this.state.phase !== "work") return;
  if (path && !taskNotes(this.plugin).some(task => task.filePath === path)) return;
  this.state.selectedTaskPath = path;
  this.refreshWorkDuration(true);
 }
 refreshWorkDuration(force = false) {
  if (this.busy || this.state.active || this.state.phase !== "work") return;
  const minutes = this.workMinutes();
  if (force || minutes !== this.lastWorkEstimate) {
   this.lastWorkEstimate = minutes;
   this.state.duration = this.state.remaining = minutes * 60;
   this.save();
  }
 }
 private prepare(phase: Phase) {
  this.completionFailed = false;
  const duration = phase === "work" ? this.workMinutes() * 60 : durations[phase];
  if (phase === "work") this.lastWorkEstimate = duration / 60;
  this.state = { ...this.state, phase, duration, remaining: duration, active: false, runningSince: undefined, taskPath: undefined, entryStart: undefined, scheduledEnd: undefined }; this.save();
 }
 private async finish(at: number) {
  if (this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(at).toISOString());
  const work = this.state.phase === "work";
  const day = localDay(new Date(at));
  if (work) { this.state.completed = (this.state.completedDay === day ? this.state.completed : 0) + 1; this.state.completedDay = day; }
  const breaks = work && !this.autoSelect && !this.state.taskPath;
  this.prepare(breaks ? (this.state.completed % 4 === 0 ? "long-break" : "short-break") : "work");
  new Notice(work ? breaks ? "Focus session completed. Time for a break!" : "Focus session completed." : "Break completed. Ready to focus?");
 }
 private updateSchedule(now: number) {
  this.nextTaskMinutes = undefined;
  if (!this.autoSelect || this.state.active) return;
  if (this.state.phase !== "work") this.prepare("work");
  const slots = scheduledTasks(this.plugin, now);
  const current = slots.filter(slot => slot.start <= now).at(-1);
  if (current && current.end > now && this.state.lastAutoSlot !== current.key) {
   this.state.lastAutoSlot = current.key;
   this.selectTask(current.task.filePath);
  }
  const next = slots.find(slot => slot.start > now);
  if (next) this.nextTaskMinutes = Math.ceil((next.start - now) / 60_000);
 }
 private async tick() {
  if (this.busy || this.destroyed) return;
  const now = Date.now();
  const deadline = this.stopDeadline();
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
