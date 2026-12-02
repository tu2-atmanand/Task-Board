import { ItemView, type WorkspaceLeaf } from "obsidian";
import type TaskBoard from "../../../../main.js";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { getAllUIVisibleTaskProperties, viewTypeNames } from "../../../interfaces/Enums.js";
import TaskCardParent from "../../../ui/components/task_card/TaskCardParent.js";
import { openTaskSelector } from "../../../ui/modals/TaskSelectorWithCreateModal.js";
import { taskNotes } from "./Selection.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { DEFAULT_DATE_FORMAT } from "../../../interfaces/Constants.js";
import { CalendarDayView } from "../../../ui/task_board_views/CalendarView/CalendarView.js";
import { PomodoroManager } from "./PomodoroManager.js";

export const VIEW_TYPE_POMODORO = "task-board-pomodoro";
export class PomodoroView extends ItemView {
 private unsubscribe?: () => void;
 private cacheUpdated = () => this.queueRefresh();
 private refreshTimer?: number;
 private lastSignature = "";
 private timerEl!: HTMLElement;
 private statusEl!: HTMLElement;
 private circle!: HTMLElement;
 private taskSelector!: HTMLElement;
 private clearButton!: HTMLButtonElement;
 private cardRoot?: Root;
 private startButton!: HTMLButtonElement;
 private stopButton!: HTMLButtonElement;
 private skipButton!: HTMLButtonElement;
 private minus!: HTMLButtonElement;
 private plus!: HTMLButtonElement;
 private nextTask!: HTMLElement;
 private stats!: HTMLElement;
 private calendarRoot?: Root;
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
  this.minus = adjust.createEl("button", { text: "−", attr: { "aria-label": "Subtract five minutes" } });
  adjust.createSpan({ text: "5 min" });
  this.plus = adjust.createEl("button", { text: "+", attr: { "aria-label": "Add five minutes" } });
  this.minus.onclick = () => void this.manager.adjustDuration(-5);
  this.plus.onclick = () => void this.manager.adjustDuration(5);
  const task = main.createDiv({ cls: "tb-pomodoro-task" });
  task.createDiv({ cls: "tb-pomodoro-task-label", text: "Focus on a task note" });
  this.taskSelector = task.createSpan({ cls: "tb-pomodoro-task-selector", text: "Choose a task note…", attr: { role: "button", tabindex: "0", "aria-label": "Choose a task note" } });
  const choose = () => {
   if (this.manager.isBusy || this.manager.state.active || this.manager.state.phase !== "work") return;
   openTaskSelector(this.plugin, taskNotes(this.plugin), selected => {
    if (selected) this.manager.selectTask(selected.filePath);
   }, { title: "Choose a task note", placeholder: "Search task notes" });
  };
  this.taskSelector.onclick = choose;
  this.taskSelector.onkeydown = event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(); } };
  this.clearButton = task.createEl("button", { text: "Clear task", cls: "tb-pomodoro-clear" });
  this.clearButton.onclick = () => this.manager.selectTask();
  const card = task.createDiv({ cls: "tb-pomodoro-card" });
  this.cardRoot = createRoot(card);
  const controls = main.createDiv({ cls: "tb-pomodoro-controls" });
  this.startButton = controls.createEl("button", { cls: "tb-pomodoro-start" });
  this.stopButton = controls.createEl("button", { text: "Stop" });
  this.skipButton = controls.createEl("button", { text: "Skip break" });
  this.startButton.onclick = () => {
   const state = this.manager.state;
   if (!state.active) void this.manager.start(state.selectedTaskPath);
   else if (state.runningSince === undefined) void this.manager.resume();
   else void this.manager.pause();
  };
  this.stopButton.onclick = () => { void this.manager.stop(); };
  this.skipButton.onclick = () => this.manager.skipBreak();
  this.nextTask = main.createDiv({ cls: "tb-pomodoro-stats" });
  this.stats = main.createDiv({ cls: "tb-pomodoro-stats" });
  const details = layout.createEl("details", { cls: "tb-pomodoro-timeline" }); details.open = true;
  details.createEl("summary", { text: "Today’s timeline" });
  this.calendarRoot = createRoot(details.createDiv({ cls: "tb-pomodoro-calendar" }));
  this.unsubscribe = this.manager.subscribe(() => this.update());
  eventEmitter.on("TASKS_CACHE_UPDATED", this.cacheUpdated);
  this.registerEvent(this.app.metadataCache.on("changed", () => this.queueRefresh()));
  this.registerEvent(this.app.vault.on("rename", () => this.queueRefresh()));
  this.registerEvent(this.app.vault.on("delete", () => this.queueRefresh()));
  this.refreshTasks(); this.update();
 }
 async onClose() { eventEmitter.off("TASKS_CACHE_UPDATED", this.cacheUpdated); this.unsubscribe?.(); this.cardRoot?.unmount(); this.cardRoot = undefined; this.calendarRoot?.unmount(); this.calendarRoot = undefined; if (this.refreshTimer !== undefined) window.clearTimeout(this.refreshTimer); this.contentEl.empty(); }
 private queueRefresh() { if (this.refreshTimer !== undefined) window.clearTimeout(this.refreshTimer); this.refreshTimer = window.setTimeout(() => this.refreshTasks(), 500); }
 private refreshTasks() {
  this.renderTaskCard();
  this.renderTimeline();
 }
 private renderTaskCard() {
  const task = this.manager.selectedTask();
  this.taskSelector.textContent = task ? "Change task…" : this.manager.state.selectedTaskPath ? "Task unavailable · choose another…" : "Choose a task note…";
  this.clearButton.hidden = !this.manager.state.selectedTaskPath;
  this.cardRoot?.render(task ? React.createElement(TaskCardParent, {
   key: task.filePath, plugin: this.plugin, task, parentComponent: this,
   dataAttributeIndex: 0, activeBoardID: "", activeViewIndex: 0,
   activeViewType: viewTypeNames.list,
   propertiesVisibleInUI: getAllUIVisibleTaskProperties(this.plugin.settings.data.taskProperties),
  }) : null);
 }
 private update() {
  const state = this.manager.state; const remaining = this.manager.remaining();
  const seconds = Math.ceil(Math.abs(remaining)); this.timerEl.textContent = `${remaining < 0 ? "+" : ""}${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  this.circle.style.setProperty("--progress", String(Math.max(0, Math.min(100, (1 - remaining / state.duration) * 100))));
  this.statusEl.textContent = `${state.phase === "work" ? "Focus" : state.phase === "short-break" ? "Short break" : "Long break"} · ${state.active ? state.runningSince === undefined ? "Paused" : "In progress" : "Ready"}`;
  const running = state.active && state.runningSince !== undefined;
  this.startButton.textContent = running ? "Pause" : state.active ? "Resume" : state.phase === "work" ? "Start focus" : "Start break";
  this.startButton.classList.toggle("is-running", running);
  this.startButton.disabled = this.stopButton.disabled = this.skipButton.disabled = this.manager.isBusy;
  this.stopButton.hidden = !state.active; this.skipButton.hidden = this.manager.autoSelect || state.active || state.phase === "work";
  const next = this.manager.nextTaskMinutes;
  this.nextTask.hidden = state.active || next === undefined;
  this.nextTask.textContent = next === undefined ? "" : `Next task in ${next} ${next === 1 ? "min" : "mins"}`;
  const selectionDisabled = this.manager.isBusy || state.active || state.phase !== "work";
  this.taskSelector.setAttribute("aria-disabled", String(selectionDisabled));
  this.taskSelector.tabIndex = selectionDisabled ? -1 : 0;
  this.clearButton.disabled = selectionDisabled;
  this.minus.disabled = this.plus.disabled = this.manager.isBusy;
  const today = new Date(); const day = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
  this.stats.textContent = `${state.completedDay === day ? state.completed : 0} focus sessions completed today`;
  const signature = state.selectedTaskPath ?? "";
  if (signature !== this.lastSignature) { this.lastSignature = signature; this.renderTaskCard(); }
 }
 private renderTimeline() {
  const { Pending, Completed } = this.plugin.vaultScanner.tasksCache;
  this.calendarRoot?.render(React.createElement(CalendarDayView, {
   plugin: this.plugin,
   tasks: { Pending: Object.values(Pending).flat(), Completed: Object.values(Completed).flat() },
   dateFormat: this.plugin.settings.data.dateFormat || DEFAULT_DATE_FORMAT,
  }));
 }
}
