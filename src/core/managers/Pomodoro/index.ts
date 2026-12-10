import { eventEmitter } from "../../../services/EventEmitter.js";
import type TaskBoard from "../../../../main.js";
import { pomodoroNotifications } from "./Notifications.js";
import { PomodoroSessions } from "./Sessions.js";
import { PomodoroSessionListView, VIEW_TYPE_POMODORO_SESSIONS } from "./SessionListView.js";
import { PomodoroView, VIEW_TYPE_POMODORO } from "./PomodoroView.js";

export function registerPomodoro(plugin: TaskBoard) {
 const notifications = pomodoroNotifications(plugin);
 const sessions = new PomodoroSessions(plugin, notifications.notify);
 plugin.pomodoroSessions = sessions;
 // Backfill existing history for already indexed notes after upgrading.
 plugin.app.workspace.onLayoutReady(() => {
  const { Pending, Completed } = plugin.vaultScanner.tasksCache;
  const files = [...new Set([...Object.keys(Pending), ...Object.keys(Completed)])].flatMap(path => {
   if ([...(Pending[path] ?? []), ...(Completed[path] ?? [])].some(task => Array.isArray(task.timeEntries))) return [];
   const file = plugin.app.vault.getFileByPath(path);
   return file && Array.isArray(plugin.app.metadataCache.getFileCache(file)?.frontmatter?.timeEntries) ? [file] : [];
  });
  if (files.length) void plugin.vaultScanner.extractTasksFromFiles(files, false);
 });
 const refresh = sessions.refresh;
 eventEmitter.on("POMODORO_SETTINGS_CHANGED", refresh);
 eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
 eventEmitter.on("REMINDER_DELIVERY_CHANGED", refresh);
 window.addEventListener("focus", refresh);
 plugin.register(() => { notifications.destroy(); window.removeEventListener("focus", refresh); eventEmitter.off("REMINDER_DELIVERY_CHANGED", refresh); sessions.destroy(); eventEmitter.off("POMODORO_SETTINGS_CHANGED", refresh); eventEmitter.off("TASKS_CACHE_UPDATED", refresh); });
 plugin.registerEvent(plugin.app.vault.on("rename", (file, oldPath) => sessions.rename(oldPath, file.path)));
 plugin.registerView(VIEW_TYPE_POMODORO, leaf => new PomodoroView(leaf, plugin, sessions.primary));
 plugin.registerView(VIEW_TYPE_POMODORO_SESSIONS, leaf => new PomodoroSessionListView(leaf, plugin, sessions));
 plugin.addCommand({ id: "open-pomodoro", name: "Open Pomodoro", callback: () => { void openPomodoro(plugin); } });
 plugin.addRibbonIcon("timer", "Open Pomodoro", () => { void openPomodoro(plugin); });
}

async function openSidebar(plugin: TaskBoard, type: string) {
 const workspace = plugin.app.workspace;
 const existing = workspace.getLeavesOfType(type)[0];
 const leaf = existing ?? workspace.getRightLeaf(false) ?? workspace.getLeaf("tab");
 if (!existing) await leaf.setViewState({ type, active: true });
 await workspace.revealLeaf(leaf);
 return leaf;
}

export async function openPomodoro(plugin: TaskBoard, path?: string) {
 const sessions = plugin.pomodoroSessions;
 if (!sessions) return;
 const leaf = await openSidebar(plugin, VIEW_TYPE_POMODORO);
 if (leaf.view instanceof PomodoroView) {
  const primary = sessions.primary;
  const [only] = sessions.entries;
  const single = !primary.state.active && sessions.entries.length === 1 && only ? sessions.active(only.filePath) : undefined;
  const manager = path
   ? sessions.active(path) ?? (primary.state.active || primary.isBusy ? sessions.forTask(path) : primary)
   : single ?? primary;
  if (path && !manager.state.active) manager.selectTask(path);
  leaf.view.showManager(manager);
 }
}

export async function openPomodoroSessions(plugin: TaskBoard) {
 await openSidebar(plugin, VIEW_TYPE_POMODORO_SESSIONS);
}
