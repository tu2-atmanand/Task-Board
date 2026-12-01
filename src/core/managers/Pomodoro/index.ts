import { eventEmitter } from "../../../services/EventEmitter.js";
import type TaskBoard from "../../../../main.js";
import { PomodoroManager } from "./PomodoroManager.js";
import { PomodoroView, VIEW_TYPE_POMODORO } from "./PomodoroView.js";

export function registerPomodoro(plugin: TaskBoard) {
 const manager = new PomodoroManager(plugin); manager.initialize();
 const refresh = () => manager.refreshWorkDuration();
 eventEmitter.on("POMODORO_SETTINGS_CHANGED", refresh);
 eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
 plugin.register(() => { manager.destroy(); eventEmitter.off("POMODORO_SETTINGS_CHANGED", refresh); eventEmitter.off("TASKS_CACHE_UPDATED", refresh); });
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
