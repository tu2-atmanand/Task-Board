import { entryRecord, entryTimestamp, withTimeSpentSummary } from "./TimeEntries.js";
import { Notice, TFile } from "obsidian";
import type TaskBoard from "../../../../main.js";
import type { customFrontmatterCache } from "../../../interfaces/TaskItem.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../../interfaces/Enums.js";
import { focusMinutes, taskNotes } from "./Selection.js";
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
 private busy = false;
 private completionFailed = false;
 private lastWorkEstimate?: number;
 constructor(private plugin: TaskBoard) {}
 initialize() {
  const saved = this.plugin.app.loadLocalStorage("task-board-pomodoro-state") as PomodoroState | null;
  if (saved && ["work", "short-break", "long-break"].includes(saved.phase) && Number.isFinite(saved.duration) && saved.duration > 0 && Number.isFinite(saved.remaining) && saved.remaining >= 0 && typeof saved.active === "boolean" && (saved.runningSince === undefined || Number.isFinite(saved.runningSince))) this.state = saved;
  if (!this.state.selectedTaskPath && this.state.taskPath) this.state.selectedTaskPath = this.state.taskPath;
  if (!this.state.active && this.state.phase === "work") this.refreshWorkDuration(true);
  this.timer = window.setInterval(() => { void this.tick(); }, 1000);
  void this.tick();
 }
 destroy() { if (this.timer !== undefined) window.clearInterval(this.timer); }
 get isBusy() { return this.busy; }
 subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
 private save() { this.plugin.app.saveLocalStorage("task-board-pomodoro-state", this.state); this.emit(); }
 private emit() { this.listeners.forEach(listener => listener()); }
 remaining(now = Date.now()) { return Math.max(0, this.state.remaining - (this.state.runningSince === undefined ? 0 : (now - this.state.runningSince) / 1000)); }
 private async exclusive(action: () => Promise<void>): Promise<boolean> {
  if (this.busy) return false;
  this.busy = true; this.emit();
  try { await action(); return true; } catch (error) { new Notice(`Pomodoro: ${error instanceof Error ? error.message : String(error)}`); return false; }
  finally { this.busy = false; this.emit(); }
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
  if (this.state.phase === "work" && taskPath) await this.entry(taskPath, start);
  this.state = { ...this.state, active: true, runningSince: now, taskPath: this.state.phase === "work" ? taskPath : undefined, entryStart: this.state.phase === "work" && taskPath ? start : undefined };
  this.save();
 }); }
 async pause() { await this.exclusive(async () => {
  if (this.state.runningSince === undefined) return;
  const now = Date.now();
  if (this.remaining(now) <= 0) { await this.finish(this.state.runningSince + this.state.remaining * 1000); return; }
  if (this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(now).toISOString());
  this.state.remaining = this.remaining(now); this.state.runningSince = undefined; this.state.entryStart = undefined; this.save();
 }); }
 async resume() { await this.exclusive(async () => {
  if (!this.state.active || this.state.runningSince !== undefined) return;
  const now = Date.now(); const start = new Date(now).toISOString();
  if (this.state.taskPath) await this.entry(this.state.taskPath, start);
  this.state.runningSince = now; this.state.entryStart = this.state.taskPath ? start : undefined; this.save();
 }); }
 async stop() { await this.exclusive(async () => {
  const now = Date.now();
  if (this.state.runningSince !== undefined && this.remaining(now) <= 0) { await this.finish(this.state.runningSince + this.state.remaining * 1000); return; }
  if (this.state.runningSince !== undefined && this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(now).toISOString());
  this.prepare("work");
 }); }
 skipBreak() { if (!this.state.active && this.state.phase !== "work") this.prepare("work"); }
 setDuration(minutes: number) { if (!this.busy && !this.state.active && Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= Math.floor(Number.MAX_SAFE_INTEGER / 60000)) { this.state.duration = minutes * 60; this.state.remaining = minutes * 60; this.save(); } }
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
  this.state = { ...this.state, phase, duration, remaining: duration, active: false, runningSince: undefined, taskPath: undefined, entryStart: undefined }; this.save();
 }
 private async finish(at: number) {
  if (this.state.taskPath && this.state.entryStart) await this.entry(this.state.taskPath, this.state.entryStart, new Date(at).toISOString());
  const work = this.state.phase === "work";
  const day = localDay(new Date(at));
  if (work) { this.state.completed = (this.state.completedDay === day ? this.state.completed : 0) + 1; this.state.completedDay = day; }
  this.prepare(work ? (this.state.completed % 4 === 0 ? "long-break" : "short-break") : "work");
  new Notice(work ? "Focus session completed. Time for a break!" : "Break completed. Ready to focus?");
 }
 private async tick() {
  if (this.busy) return;
  if (this.state.runningSince !== undefined && this.remaining() <= 0 && !this.completionFailed) { const ok = await this.exclusive(async () => { if (this.state.runningSince !== undefined && this.remaining() <= 0) await this.finish(this.state.runningSince + this.state.remaining * 1000); }); if (!ok) this.completionFailed = true; }
  else this.emit();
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
