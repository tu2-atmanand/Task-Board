import { ItemView, type WorkspaceLeaf } from "obsidian";
import type TaskBoard from "../../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../../interfaces/Enums.js";
import { isTaskNotePresentInFrontmatter } from "../../../utils/task_note/TaskNoteUtils.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { formatClockTime } from "../../../utils/TimeEstimate.js";
import { PomodoroManager } from "./PomodoroManager.js";
import { todayItems } from "./Timeline.js";

export const VIEW_TYPE_POMODORO = "task-board-pomodoro";
export class PomodoroView extends ItemView {
 private unsubscribe?: () => void;
 private cacheUpdated = () => this.queueRefresh();
 private refreshTimer?: number;
 private lastTimelineMinute = "";
 private lastSignature = "";
 private timerEl!: HTMLElement;
 private statusEl!: HTMLElement;
 private circle!: HTMLElement;
 private select!: HTMLSelectElement;
 private startButton!: HTMLButtonElement;
 private pauseButton!: HTMLButtonElement;
 private stopButton!: HTMLButtonElement;
 private skipButton!: HTMLButtonElement;
 private minus!: HTMLButtonElement;
 private plus!: HTMLButtonElement;
 private stats!: HTMLElement;
 private timeline!: HTMLElement;
 private date!: HTMLElement;
 constructor(leaf: WorkspaceLeaf, private plugin: TaskBoard, private manager: PomodoroManager) { super(leaf); }
 getViewType() { return VIEW_TYPE_POMODORO; }
 getDisplayText() { return "Pomodoro"; }
 getIcon() { return "timer"; }
 async onOpen() {
  this.contentEl.empty();
  const root = this.contentEl.createDiv({ cls: "tb-pomodoro" });
  const layout = root.createDiv({ cls: "tb-pomodoro-layout" });
  const main = layout.createDiv({ cls: "tb-pomodoro-main" });
  this.statusEl = main.createDiv({ cls: "tb-pomodoro-kicker" });
  this.circle = main.createDiv({ cls: "tb-pomodoro-circle" });
  const inner = this.circle.createDiv({ cls: "tb-pomodoro-circle-inner" });
  this.timerEl = inner.createDiv({ cls: "tb-pomodoro-time" });
  const adjust = inner.createDiv({ cls: "tb-pomodoro-adjust" });
  this.minus = adjust.createEl("button", { text: "−", attr: { "aria-label": "Subtract one minute" } });
  adjust.createSpan({ text: "min" });
  this.plus = adjust.createEl("button", { text: "+", attr: { "aria-label": "Add one minute" } });
  this.minus.onclick = () => this.manager.setDuration(this.manager.state.duration / 60 - 1);
  this.plus.onclick = () => this.manager.setDuration(this.manager.state.duration / 60 + 1);
  const task = main.createDiv({ cls: "tb-pomodoro-task" });
  const label = task.createEl("label", { text: "Focus on a task note", attr: { for: `pomodoro-task-${this.leaf.id}` } });
  this.select = task.createEl("select", { attr: { id: label.htmlFor, "aria-label": "Choose a task note" } });
  const controls = main.createDiv({ cls: "tb-pomodoro-controls" });
  this.startButton = controls.createEl("button", { cls: "mod-cta" });
  this.pauseButton = controls.createEl("button", { text: "Pause" });
  this.stopButton = controls.createEl("button", { text: "Stop" });
  this.skipButton = controls.createEl("button", { text: "Skip break" });
  this.startButton.onclick = () => { if (this.manager.state.active) void this.manager.resume(); else void this.manager.start(this.select.value || undefined); };
  this.pauseButton.onclick = () => { void this.manager.pause(); };
  this.stopButton.onclick = () => { void this.manager.stop(); };
  this.skipButton.onclick = () => this.manager.skipBreak();
  this.stats = main.createDiv({ cls: "tb-pomodoro-stats" });
  const details = layout.createEl("details", { cls: "tb-pomodoro-timeline" }); details.open = true;
  details.createEl("summary", { text: "Today’s timeline" });
  this.date = details.createDiv({ cls: "tb-pomodoro-date" });
  this.timeline = details.createDiv();
  this.unsubscribe = this.manager.subscribe(() => this.update());
  eventEmitter.on("TASKS_CACHE_UPDATED", this.cacheUpdated);
  this.registerEvent(this.app.metadataCache.on("changed", () => this.queueRefresh()));
  this.registerEvent(this.app.vault.on("rename", () => this.queueRefresh()));
  this.registerEvent(this.app.vault.on("delete", () => this.queueRefresh()));
  this.refreshTasks(); this.update();
 }
 async onClose() { eventEmitter.off("TASKS_CACHE_UPDATED", this.cacheUpdated); this.unsubscribe?.(); if (this.refreshTimer !== undefined) window.clearTimeout(this.refreshTimer); this.contentEl.empty(); }
 private queueRefresh() { if (this.refreshTimer !== undefined) window.clearTimeout(this.refreshTimer); this.refreshTimer = window.setTimeout(() => this.refreshTasks(), 500); }
 private refreshTasks() {
  const selected = this.select.value || this.manager.state.taskPath || "";
  this.select.empty(); this.select.createEl("option", { text: "No task selected", value: "" });
  const tasks = [...Object.values(this.plugin.vaultScanner.tasksCache.Pending).flat(), ...Object.values(this.plugin.vaultScanner.tasksCache.Completed).flat()]
   .filter(t => {
    const file = this.app.vault.getFileByPath(t.filePath);
    const fm = file && this.app.metadataCache.getFileCache(file)?.frontmatter;
    const key = this.plugin.settings.data.taskProperties.find(p => p.key === String(Key.Tags))?.id;
    return isTaskNotePresentInFrontmatter(this.plugin.settings.data.taskNoteIdentifierTag, fm || undefined, key);
   })
   .sort((a, b) => a.title.localeCompare(b.title));
  for (const task of tasks) this.select.createEl("option", { text: `${task.title} (${task.filePath})`, value: task.filePath });
  this.select.value = selected; if (this.select.selectedIndex < 0) this.select.value = "";
  this.renderTimeline();
 }
 private update() {
  const state = this.manager.state; const remaining = this.manager.remaining();
  const seconds = Math.ceil(remaining); this.timerEl.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  this.circle.style.setProperty("--progress", String(Math.max(0, Math.min(100, (1 - remaining / state.duration) * 100))));
  this.statusEl.textContent = `${state.phase === "work" ? "Focus" : state.phase === "short-break" ? "Short break" : "Long break"} · ${state.active ? state.runningSince === undefined ? "Paused" : "In progress" : "Ready"}`;
  this.startButton.textContent = state.active ? "Resume" : state.phase === "work" ? "Start focus" : "Start break";
  this.startButton.hidden = state.active && state.runningSince !== undefined;
  this.pauseButton.hidden = !state.active || state.runningSince === undefined;
  this.stopButton.hidden = !state.active; this.skipButton.hidden = state.active || state.phase === "work";
  this.select.disabled = state.active || state.phase !== "work";
  this.minus.disabled = this.plus.disabled = state.active;
  const today = new Date(); const day = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
  this.stats.textContent = `${state.completedDay === day ? state.completed : 0} focus sessions completed today`;
  const minute = `${day}-${today.getHours()}-${today.getMinutes()}`;
  if (minute !== this.lastTimelineMinute) { this.lastTimelineMinute = minute; this.renderTimeline(); }
  const signature = `${state.active}-${state.taskPath ?? ""}`;
  if (signature !== this.lastSignature) { this.lastSignature = signature; if (state.taskPath) this.select.value = state.taskPath; }
 }
 private renderTimeline() {
  if (!this.timeline) return;
  const now = new Date(); this.date.textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const oldScroll = this.timeline.querySelector<HTMLElement>(".tb-pomodoro-scroll")?.scrollTop;
  this.timeline.empty(); const items = todayItems(this.plugin, now);
  const allDay = this.timeline.createDiv({ cls: "tb-pomodoro-all-day" });
  for (const item of items.filter(i => i.start === null)) {
   const button = allDay.createEl("button", { text: `All day · ${item.task.title}` });
   button.onclick = () => { void this.app.workspace.openLinkText(item.task.filePath, "", false); };
  }
  const scroll = this.timeline.createDiv({ cls: "tb-pomodoro-scroll" }); const grid = scroll.createDiv({ cls: "tb-pomodoro-grid" });
  for (let hour = 0; hour < 24; hour++) { const label = grid.createDiv({ cls: "tb-pomodoro-hour", text: formatClockTime(hour * 60) }); label.style.top = `${hour * 48}px`; }
  const timed = items.filter(i => i.start !== null && i.end !== null);
  // Assign overlapping cards to lanes within each connected group.
  for (let i = 0; i < timed.length;) {
   let j = i + 1; let groupEnd = timed[i].end!;
   while (j < timed.length && timed[j].start! < groupEnd) { groupEnd = Math.max(groupEnd, timed[j].end!); j++; }
   const lanes: number[] = []; const group = timed.slice(i, j).map(item => { let lane = lanes.findIndex(end => end <= item.start!); if (lane < 0) { lane = lanes.length; lanes.push(0); } lanes[lane] = item.end!; return { item, lane }; });
   for (const { item, lane } of group) {
    const button = grid.createEl("button", { cls: "tb-pomodoro-event", text: `${formatClockTime(item.start!)} · ${item.task.title}`, attr: { title: item.task.title } });
    button.style.top = `${item.start! * .8}px`; button.style.height = `${Math.max(20, (item.end! - item.start!) * .8)}px`;
    button.style.left = `calc(${lane * 100 / lanes.length}% + 4px)`; button.style.width = `calc(${100 / lanes.length}% - 6px)`;
    button.onclick = () => { void this.app.workspace.openLinkText(item.task.filePath, "", false); };
   }
   i = j;
  }
  const line = grid.createDiv({ cls: "tb-pomodoro-now", attr: { "aria-label": "Current time" } }); line.style.top = `${(now.getHours() * 60 + now.getMinutes()) * .8}px`;
  scroll.scrollTop = oldScroll ?? Math.max(0, (now.getHours() * 60 + now.getMinutes()) * .8 - 100);
 }
}
