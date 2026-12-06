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
   return { entry, manager, startedAt, elapsed };
  });
 }
 private update = () => {
  const signature = JSON.stringify(this.details().map(({ entry, manager, elapsed }) => [entry, manager?.state.runningSince, elapsed]));
  if (signature !== this.signature) { this.signature = signature; this.render(); }
 };
 private render = () => {
  this.contentEl.empty();
  this.contentEl.createEl("h2", { text: "Pomodoro sessions" });
  if (!this.sessions.entries.length) this.contentEl.createEl("p", { text: "No active Pomodoro sessions." });
  for (const { entry, manager, startedAt, elapsed } of this.details()) {
   const task = this.sessions.task(entry);
   const card = this.contentEl.createDiv({ cls: "tb-pomodoro-session-card" });
   card.createEl("h3", { text: task?.title ?? "Task not found" });
   if (!task) {
    card.createDiv({ text: entry.filePath });
    const remove = card.createEl("button", { cls: "clickable-icon tb-pomodoro-remove", attr: { "aria-label": "Remove missing task session", title: "Remove missing task session" } });
    setIcon(remove, "trash-2");
    remove.onclick = () => { void this.sessions.removeMissing(entry); };
    continue;
   }
   const status = !manager?.state.active ? "Timer unavailable" : manager.state.runningSince === undefined ? "Paused" : "In focus";
   card.createDiv({ text: status });
   if (startedAt !== undefined && elapsed !== undefined) {
    card.createDiv({ text: `Started ${new Date(startedAt).toLocaleString()} · ${elapsed} min elapsed` });
   }
   card.tabIndex = 0;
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
