import { Component, ItemView, Modal, setIcon, type WorkspaceLeaf } from "obsidian";
import type TaskBoard from "../../../../main.js";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { viewTypeNames } from "../../../interfaces/Enums.js";
import TaskCardParent from "../../../ui/components/task_card/TaskCardParent.js";
import { openTaskSelector } from "../../../ui/modals/TaskSelectorWithCreateModal.js";
import { POMODORO_PROPERTIES_CHANGED, showPomodoroOptions, visiblePomodoroProperties } from "./Options.js";
import { taskNotes } from "./Selection.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { DEFAULT_DATE_FORMAT } from "../../../interfaces/Constants.js";
import { CalendarDayView } from "../../../ui/task_board_views/CalendarView/CalendarView.js";
import { PomodoroManager } from "./PomodoroManager.js";

export const VIEW_TYPE_POMODORO = "task-board-pomodoro";
export class PomodoroView extends ItemView {
 private panel: PomodoroPanel;
 private expanded?: PomodoroModal;
 constructor(leaf: WorkspaceLeaf, plugin: TaskBoard, manager: PomodoroManager) {
  super(leaf);
  this.panel = new PomodoroPanel(this.contentEl, plugin, manager, current => {
   if (this.expanded) return;
   this.expanded = new PomodoroModal(plugin, current, () => { this.expanded = undefined; });
   this.expanded.open();
  });
 }
 getViewType() { return VIEW_TYPE_POMODORO; }
 getDisplayText() { return "Pomodoro"; }
 getIcon() { return "timer"; }
 showManager(manager: PomodoroManager) { this.panel.showManager(manager); }
 async onOpen() { this.addChild(this.panel); this.panel.load(); }
 async onClose() {
  this.expanded?.close();
  this.removeChild(this.panel);
 }
}

class PomodoroModal extends Modal {
 private panel?: PomodoroPanel;
 constructor(private plugin: TaskBoard, private manager: PomodoroManager, private closed: () => void) { super(plugin.app); }
 onOpen() {
  this.setTitle("Pomodoro");
  this.modalEl.addClass("tb-pomodoro-modal");
  this.contentEl.tabIndex = -1;
  this.panel = new PomodoroPanel(this.contentEl, this.plugin, this.manager);
  this.panel.load();
  this.scope.register([], null, event => {
   if (event.code !== "Space" && event.key !== " ") return;
   const target = event.target as HTMLElement | null;
   if (!target || !this.modalEl.contains(target) || target.closest(
    "button, input, textarea, select, a, summary, [contenteditable], [role=button], [role=listbox]",
   )) return;
   if (!event.repeat) this.panel?.toggleFocus();
   return false;
  });
  this.contentEl.focus();
 }
 onClose() {
  this.panel?.unload();
  this.panel = undefined;
  this.closed();
 }
}

class PomodoroPanel extends Component {
 private mounted = false;
 private get host() { return this.contentEl.ownerDocument.defaultView ?? window; }
 private unsubscribe?: () => void;
 private propertiesUpdated = () => this.renderTaskCard();
 private resizeObserver?: ResizeObserver;
 private wideTimeline = false;
 private narrowTimelineOpen = true;
 private cacheUpdated = () => this.queueRefresh();
 private refreshTimer?: number;
 private lastSignature = "";
 private timerEl!: HTMLElement;
 private assignedEl!: HTMLElement;
 private clockEl!: HTMLElement;
 private statusEl!: HTMLElement;
 private circle!: HTMLElement;
 private taskSelector!: HTMLElement;
 private clearButton!: HTMLButtonElement;
 private cardRoot?: Root;
 private startButton!: HTMLButtonElement;
 private stopButton!: HTMLButtonElement;
 private minus!: HTMLButtonElement;
 private plus!: HTMLButtonElement;
 private nextTask!: HTMLElement;
 private stats!: HTMLElement;
 private calendarRoot?: Root;
 constructor(private contentEl: HTMLElement, private plugin: TaskBoard, private manager: PomodoroManager,
  private openExpanded?: (manager: PomodoroManager) => void) { super(); }
 showManager(manager: PomodoroManager) {
  if (this.manager === manager) return;
  const previous = this.manager;
  this.unsubscribe?.();
  this.manager = manager;
  if (!this.mounted) return;
  this.unsubscribe = manager.subscribe(() => this.update());
  this.plugin.pomodoroSessions?.attach(manager);
  this.plugin.pomodoroSessions?.detach(previous);
  this.update();
 }
 onload() {
  this.mounted = true;
  this.contentEl.empty();
  const root = this.contentEl.createDiv({ cls: "tb-pomodoro" });
  const layout = root.createDiv({ cls: "tb-pomodoro-layout" });
  const main = layout.createDiv({ cls: "tb-pomodoro-main" });
  const toolbar = main.createDiv({ cls: "tb-pomodoro-toolbar" });
  this.statusEl = toolbar.createDiv({ cls: "tb-pomodoro-kicker" });
  const options = toolbar.createEl("button", { cls: "clickable-icon tb-pomodoro-options", attr: { type: "button", "aria-label": "Pomodoro options", "aria-haspopup": "menu" } });
  options.onclick = () => showPomodoroOptions(this.plugin, options);
  setIcon(options, "more-vertical");
  if (this.openExpanded) {
   const expanded = toolbar.createEl("button", { cls: "clickable-icon tb-pomodoro-expand",
    attr: { type: "button", "aria-label": "Open Pomodoro in a modal", "aria-haspopup": "dialog", title: "Open Pomodoro in a modal" } });
   setIcon(expanded, "maximize-2");
   expanded.onclick = () => this.openExpanded?.(this.manager);
  }
  this.nextTask = main.createDiv({ cls: "tb-pomodoro-next-task" });
  this.circle = main.createDiv({ cls: "tb-pomodoro-circle" });
  const inner = this.circle.createDiv({ cls: "tb-pomodoro-circle-inner" });
  this.timerEl = inner.createDiv({ cls: "tb-pomodoro-time" });
  this.assignedEl = this.timerEl.createSpan({ cls: "tb-pomodoro-assigned" });
  this.clockEl = this.timerEl.createSpan();
  const adjust = inner.createDiv({ cls: "tb-pomodoro-adjust" });
  this.minus = adjust.createEl("button", { text: "−", attr: { "aria-label": "Subtract five minutes" } });
  adjust.createSpan({ text: "5 min" });
  this.plus = adjust.createEl("button", { text: "+", attr: { "aria-label": "Add five minutes" } });
  this.minus.onclick = () => void this.manager.adjustDuration(-5);
  this.plus.onclick = () => void this.manager.adjustDuration(5);
  const task = main.createDiv({ cls: "tb-pomodoro-task" });
  this.taskSelector = task.createSpan({ cls: "tb-pomodoro-task-selector", text: "Choose a task note…", attr: { role: "button", tabindex: "0", "aria-label": "Choose a task note" } });
  const choose = () => {
   if (this.manager.isBusy || this.manager.state.active) return;
   openTaskSelector(this.plugin, taskNotes(this.plugin), selected => {
    if (selected) this.manager.selectTask(selected.filePath);
   }, { title: "Choose a task note", placeholder: "Search task notes" });
  };
  this.taskSelector.onclick = choose;
  this.taskSelector.onkeydown = event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(); } };
  const card = task.createDiv({ cls: "tb-pomodoro-card" });
  this.cardRoot = createRoot(card);
  const controls = main.createDiv({ cls: "tb-pomodoro-controls" });
  this.startButton = controls.createEl("button", { cls: "tb-pomodoro-start" });
  this.stopButton = controls.createEl("button", { text: "Stop" });
  this.clearButton = controls.createEl("button", { text: "Clear task", cls: "tb-pomodoro-clear" });
  this.clearButton.onclick = () => {
   this.manager.selectTask();
   const primary = this.plugin.pomodoroSessions?.primary;
   if (primary) this.showManager(primary);
  };
  this.startButton.onclick = () => this.toggleFocus();
  this.stopButton.onclick = () => { void this.manager.stop(); };
  this.stats = main.createDiv({ cls: "tb-pomodoro-stats" });
  const details = layout.createEl("details", { cls: "tb-pomodoro-timeline" }); details.open = true;
  details.createEl("summary", { text: "Today’s timeline" });
  details.addEventListener("toggle", () => { if (!this.wideTimeline) this.narrowTimelineOpen = details.open; });
  const updateTimelineLayout = (width: number) => {
   const wide = width > 650;
   if (wide === this.wideTimeline) return;
   if (wide) this.narrowTimelineOpen = details.open;
   this.wideTimeline = wide;
   details.open = wide || this.narrowTimelineOpen;
  };
  updateTimelineLayout(root.clientWidth);
  this.resizeObserver = new this.host.ResizeObserver(entries => { if (entries[0]) updateTimelineLayout(entries[0].contentRect.width); });
  this.resizeObserver.observe(root);
  this.calendarRoot = createRoot(details.createDiv({ cls: "tb-pomodoro-calendar" }));
  this.plugin.pomodoroSessions?.attach(this.manager);
  this.unsubscribe = this.manager.subscribe(() => this.update());
  eventEmitter.on("TASKS_CACHE_UPDATED", this.cacheUpdated);
  eventEmitter.on(POMODORO_PROPERTIES_CHANGED, this.propertiesUpdated);
  this.registerEvent(this.plugin.app.metadataCache.on("changed", () => this.queueRefresh()));
  this.registerEvent(this.plugin.app.vault.on("rename", () => this.queueRefresh()));
  this.registerEvent(this.plugin.app.vault.on("delete", () => this.queueRefresh()));
  this.refreshTasks(); this.update();
 }
 toggleFocus() {
  if (this.manager.isBusy) return;
  const state = this.manager.state;
  if (!state.active) {
   const primary = this.plugin.pomodoroSessions?.primary;
   if (!state.selectedTaskPath && primary && primary !== this.manager) {
    this.showManager(primary);
    if (!primary.state.active) void primary.start(primary.state.selectedTaskPath);
   } else void this.manager.start(state.selectedTaskPath);
  } else if (state.runningSince === undefined) void this.manager.resume();
  else void this.manager.pause();
 }
 onunload() {
  this.mounted = false;
  eventEmitter.off("TASKS_CACHE_UPDATED", this.cacheUpdated);
  eventEmitter.off(POMODORO_PROPERTIES_CHANGED, this.propertiesUpdated);
  this.resizeObserver?.disconnect();
  this.unsubscribe?.();
  this.plugin.pomodoroSessions?.detach(this.manager);
  this.cardRoot?.unmount();
  this.calendarRoot?.unmount();
  this.host.clearTimeout(this.refreshTimer);
  this.refreshTimer = undefined;
  this.lastSignature = "";
  this.contentEl.empty();
 }
 private queueRefresh() {
  this.host.clearTimeout(this.refreshTimer);
  this.refreshTimer = this.host.setTimeout(() => this.refreshTasks(), 500);
 }
 private refreshTasks() {
  this.renderTaskCard();
  this.renderTimeline();
 }
 private renderTaskCard() {
  const task = this.manager.selectedTask();
  this.taskSelector.textContent = "Choose a task note…";
  this.cardRoot?.render(task ? React.createElement(TaskCardParent, {
   key: task.filePath, plugin: this.plugin, task, parentComponent: this,
   dataAttributeIndex: 0, activeBoardID: "", activeViewIndex: 0,
   activeViewType: viewTypeNames.list,
   propertiesVisibleInUI: visiblePomodoroProperties(this.plugin),
  }) : null);
 }
 private update() {
  const state = this.manager.state; const remaining = this.manager.remaining();
  const seconds = Math.ceil(Math.abs(remaining));
  this.assignedEl.hidden = remaining >= 0;
  this.assignedEl.textContent = `${state.duration / 60}min`;
  this.clockEl.textContent = `${remaining < 0 ? "+ " : ""}${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  this.circle.style.setProperty("--progress", String(Math.max(0, Math.min(100, (1 - remaining / state.duration) * 100))));
  this.circle.classList.toggle("is-rectangle", this.plugin.settings.data.pomodoroTimerStyle === "rectangle");
  this.statusEl.textContent = state.active ? "Focus" : state.selectedTaskPath ? "Ready" : "Relax";
  const running = state.active && state.runningSince !== undefined;
  this.circle.classList.toggle("paused", state.active && !running);
  this.startButton.textContent = running ? "Pause" : state.active ? "Resume" : "Start focus";
  this.startButton.classList.toggle("is-running", running);
  this.startButton.disabled = this.stopButton.disabled = this.manager.isBusy;
  this.stopButton.hidden = !state.active;
  const next = this.manager.nextTaskMinutes;
  this.nextTask.hidden = state.active || next === undefined || Boolean(state.selectedTaskPath && !state.stopped);
  this.nextTask.textContent = next === undefined ? "" : `Next task in ${next} ${next === 1 ? "min" : "mins"}`;
  const selectionDisabled = this.manager.isBusy || state.active;
  this.taskSelector.hidden = Boolean(state.selectedTaskPath);
  this.taskSelector.setAttribute("aria-disabled", String(selectionDisabled));
  this.taskSelector.tabIndex = selectionDisabled ? -1 : 0;
  this.clearButton.hidden = !state.selectedTaskPath || state.active;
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
   showHeaderControls: false,
  }));
 }
}
