import { format } from "date-fns";
import { formatClockTime } from "../../../utils/TimeEstimate.js";
import { focusEstimate } from "./Selection.js";
import { scheduledTasks } from "./Schedule.js";
import { ItemView, Menu, setIcon, type WorkspaceLeaf } from "obsidian";
import type TaskBoard from "../../../../main.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { openEditTaskNoteModal } from "../../../ui/modals/OpenModals.js";
import type { PomodoroSessions } from "./Sessions.js";

export const VIEW_TYPE_POMODORO_SESSIONS = "task-board-pomodoro-sessions";

export class PomodoroSessionListView extends ItemView {
 private unsubscribe?: () => void;
 private signature = "";
 constructor(leaf: WorkspaceLeaf, private plugin: TaskBoard, private sessions: PomodoroSessions) { super(leaf); }
 getViewType() { return VIEW_TYPE_POMODORO_SESSIONS; }
 getDisplayText() { return "Pomodoro sessions"; }
 getIcon() { return "timer"; }
 async onOpen() {
  this.unsubscribe = this.sessions.subscribe(this.update);
  eventEmitter.on("TASKS_CACHE_UPDATED", this.render);
  this.registerEvent(this.app.vault.on("delete", this.render));
  this.render();
 }
 async onClose() {
  this.unsubscribe?.();
  eventEmitter.off("TASKS_CACHE_UPDATED", this.render);
  this.contentEl.empty();
 }
 private details() {
  return this.sessions.entries.map(entry => {
   const manager = this.sessions.get(entry.sessionKey);
   const startedAt = entry.startedAt ?? manager?.state.startedAt;
   const elapsed = startedAt === undefined ? undefined : Math.max(0, Math.floor((Date.now() - startedAt) / 60_000));
   const remaining = manager ? Math.ceil(manager.remaining() / 60) : undefined;
   return { entry, manager, startedAt, elapsed, remaining };
  });
 }
 private update = () => {
  const signature = JSON.stringify(this.details().map(({ entry, manager, elapsed, remaining }) => [entry, manager?.state.runningSince, manager?.state.duration, elapsed, remaining]));
  if (signature !== this.signature) { this.signature = signature; this.render(); }
 };
 private render = () => {
  const focused = this.contentEl.ownerDocument.activeElement as HTMLElement | null;
  const focusedKey = this.contentEl.contains(focused) ? focused?.dataset.sessionKey : undefined;
  this.contentEl.empty();
  this.contentEl.createDiv({ cls: "tb-pomodoro-sessions-heading", text: "Pomodoro sessions", attr: { role: "heading", "aria-level": "2" } });
  if (!this.sessions.entries.length) this.contentEl.createEl("p", { text: "No active Pomodoro sessions." });
  for (const { entry, manager, startedAt, elapsed, remaining } of this.details()) {
   const task = this.sessions.task(entry);
   if (!task) {
    const card = this.contentEl.createDiv({ cls: "tb-pomodoro-session-card" });
    card.createDiv({ cls: "tb-pomodoro-session-title", text: "Task not found" });
    card.createDiv({ text: entry.filePath });
    const remove = card.createEl("button", { cls: "clickable-icon tb-pomodoro-remove", attr: { "aria-label": "Remove missing task session", title: "Remove missing task session" } });
    setIcon(remove, "trash-2");
    remove.onclick = () => { void this.sessions.removeMissing(entry); };
    continue;
   }
   const status = !manager?.state.active ? "Timer unavailable" : manager.state.runningSince === undefined ? "Paused" : "In focus";
   const stateClass = status === "Paused" ? "is-paused" : status === "In focus" ? "is-active" : "";
   const card = this.contentEl.createEl("button", { cls: `tb-pomodoro-session-card ${stateClass}`, attr: { type: "button" } });
   card.dataset.sessionKey = entry.sessionKey;
   card.onclick = () => { void this.plugin.openPomodoro(entry.filePath); };
   const header = card.createSpan({ cls: "tb-pomodoro-session-header" });
   header.createSpan({ cls: "tb-pomodoro-session-title", text: task.title });
   header.createSpan({ cls: "tb-pomodoro-session-status", text: status });
   const schedule = scheduledTasks(this.plugin, startedAt ?? Date.now(), task)[0];
   const estimate = focusEstimate(task, this.plugin.settings.data.timeEstimateProperty);
   const assigned = schedule?.assignedEnd !== undefined
    ? `${format(schedule.start, "HH:mm")} – ${format(schedule.assignedEnd, "HH:mm")}`
    : estimate?.key === "time" ? `${formatClockTime(estimate.start)} – ${formatClockTime(estimate.end)}` : "Not scheduled";
   card.createSpan({ cls: "tb-pomodoro-session-detail", text: `Assigned · ${assigned}` });
   if (startedAt !== undefined) {
    card.createSpan({ cls: "tb-pomodoro-session-detail", text: `Started · ${format(startedAt, "MMM d, HH:mm")} · ${elapsed} min elapsed` });
   }
   if (manager?.state.active && remaining !== undefined) {
    const duration = manager.state.duration;
    const remainingLabel = remaining >= 0 ? `${remaining} min left` : `+ ${-remaining} min`;
    const bar = card.createSpan({ cls: "tb-pomodoro-session-progress" });
    bar.createEl("progress", { attr: {
     "aria-label": "Focus progress", "aria-valuetext": remainingLabel, max: String(duration),
     value: String(Math.max(0, Math.min(duration, duration - remaining * 60))),
    } });
    bar.createSpan({ cls: "tb-pomodoro-session-detail", text: remainingLabel, attr: { "aria-hidden": "true" } });
   }
   if (focusedKey === entry.sessionKey) card.focus({ preventScroll: true });
   card.oncontextmenu = event => {
    event.preventDefault();
    const menu = new Menu();
    menu.addItem(item => item.setTitle("Open in Pomodoro").setIcon("timer").onClick(() => this.plugin.openPomodoro(entry.filePath)));
    if (manager?.state.active) menu.addItem(item => item.setTitle("Stop focus").setIcon("square").onClick(() => manager.stop()));
    menu.addItem(item => item.setTitle("Open task editor").setIcon("pencil").onClick(() => openEditTaskNoteModal(this.plugin, task)));
    menu.addItem(item => item.setTitle("Open task in file").setIcon("file-text").onClick(() => this.app.workspace.openLinkText(entry.filePath, "", false)));
    menu.showAtMouseEvent(event);
   };
  }
 };
}
