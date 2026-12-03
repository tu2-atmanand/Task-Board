import { eventEmitter } from "../../../services/EventEmitter.js";
import type TaskBoard from "../../../../main.js";
import { pomodoroNotifications } from "./Notifications.js";
import { PomodoroManager } from "./PomodoroManager.js";
import { PomodoroView, VIEW_TYPE_POMODORO } from "./PomodoroView.js";

export function registerPomodoro(plugin: TaskBoard) {
 const notifications = pomodoroNotifications(plugin);
 const manager = new PomodoroManager(plugin, notifications.notify); manager.initialize();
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
 const refresh = () => manager.refreshSchedule();
 eventEmitter.on("POMODORO_SETTINGS_CHANGED", refresh);
 eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
 eventEmitter.on("REMINDER_DELIVERY_CHANGED", refresh);
 window.addEventListener("focus", refresh);
 plugin.register(() => { notifications.destroy(); window.removeEventListener("focus", refresh); eventEmitter.off("REMINDER_DELIVERY_CHANGED", refresh); manager.destroy(); eventEmitter.off("POMODORO_SETTINGS_CHANGED", refresh); eventEmitter.off("TASKS_CACHE_UPDATED", refresh); });
 plugin.registerEvent(plugin.app.vault.on("rename", (file, oldPath) => manager.rename(oldPath, file.path)));
 plugin.registerView(VIEW_TYPE_POMODORO, leaf => new PomodoroView(leaf, plugin, manager));
 const open = async () => {
  let leaf = plugin.app.workspace.getLeavesOfType(VIEW_TYPE_POMODORO)[0];
  if (!leaf) { leaf = plugin.app.workspace.getRightLeaf(false)!; if (!leaf) return; await leaf.setViewState({ type: VIEW_TYPE_POMODORO, active: true }); }
  await plugin.app.workspace.revealLeaf(leaf);
 };
 plugin.addCommand({ id: "open-pomodoro", name: "Open Pomodoro", callback: () => { void open(); } });
 plugin.addRibbonIcon("timer", "Open Pomodoro", () => { void open(); });
}
