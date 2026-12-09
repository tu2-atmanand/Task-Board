import type TaskBoard from "../../../../main.js";
import type { ActivePomodoroSession } from "../../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import type { PomodoroNotify } from "./Notifications.js";
import { PomodoroManager } from "./PomodoroManager.js";

const PRIMARY = "task-board-pomodoro-state";
const taskId = (task: taskItem) => task.legacyId || task.id;

export class PomodoroSessions {
 readonly primary: PomodoroManager;
 private managers = new Map<string, PomodoroManager>();
 private settingsWrite = Promise.resolve();
 private viewed = new WeakMap<PomodoroManager, number>();
 private listeners = new Set<() => void>();
 constructor(private plugin: TaskBoard, private notify?: PomodoroNotify) {
  this.primary = this.create(PRIMARY);
  for (const entry of this.entries) {
   if (entry.sessionKey !== PRIMARY && !this.managers.has(entry.sessionKey)) this.create(entry.sessionKey).initialize();
  }
  this.primary.initialize();
 }
 get entries() { return this.plugin.settings.data.activePomodoroSessions ?? []; }
 subscribe = (listener: () => void) => {
  this.listeners.add(listener);
  return () => { this.listeners.delete(listener); };
 };
 private emit() { this.listeners.forEach(listener => listener()); }
 private create(key: string) {
  const manager: PomodoroManager = new PomodoroManager(this.plugin, this.notify, {
   storageKey: key, dedicated: key !== PRIMARY,
   canStart: path => ![...this.managers.values()].some(other => other !== manager &&
    (other.state.taskPath === path || other.pendingTaskPath === path)),
  });
  this.managers.set(key, manager);
  manager.subscribe(() => this.sync(key, manager));
  return manager;
 }
 private tasksAt(path: string) {
  const { Pending, Completed } = this.plugin.vaultScanner.tasksCache;
  return [...(Pending[path] ?? []), ...(Completed[path] ?? [])];
 }
 task(entry: ActivePomodoroSession) {
  if (!this.plugin.app.vault.getFileByPath(entry.filePath)) return;
  const tasks = this.tasksAt(entry.filePath);
  return tasks.find(task => taskId(task) === entry.taskId) ?? (entry.allowPathFallback ? tasks.find(task => !task.legacyId) : undefined);
 }
 private save(entries: ActivePomodoroSession[]) {
  this.plugin.settings.data.activePomodoroSessions = entries;
  this.settingsWrite = this.settingsWrite.then(() => this.plugin.saveSettings());
 }
 private sync(key: string, manager: PomodoroManager) {
  const old = this.entries.find(entry => entry.sessionKey === key);
  const { taskPath, startedAt, active } = manager.state;
  const task = taskPath && !old?.taskId ? this.tasksAt(taskPath)[0] : undefined;
  if (active && taskPath && (old?.filePath !== taskPath || task)) {
   this.save([...this.entries.filter(entry => entry !== old), {
    taskId: old?.taskId || (task ? taskId(task) || "" : ""), sessionKey: key, filePath: taskPath, startedAt,
    allowPathFallback: task ? !task.legacyId : old?.allowPathFallback,
   }]);
  } else if (old && !active && manager.state.stopped) {
   this.save(this.entries.filter(entry => entry !== old));
  }
  this.emit();
  if (manager.state.stopped) this.release(manager);
 }
 get(key: string) { return this.managers.get(key); }
 active(path: string) {
  return [...this.managers.values()].find(manager => manager.state.active && manager.state.taskPath === path);
 }
 forTask(path: string) {
  const active = this.active(path);
  if (active) return active;
  const manager = this.create(`task-board-pomodoro-state:${crypto.randomUUID()}`);
  manager.selectTask(path);
  return manager;
 }
 async startTask(path: string) {
  const active = this.active(path);
  if (active) return active;
  if ([...this.managers.values()].some(manager => manager.pendingTaskPath === path)) return;
  const manager = this.forTask(path);
  await manager.start(path);
  if (manager.state.active) return manager;
  this.release(manager);
 }
 attach(manager: PomodoroManager) { this.viewed.set(manager, (this.viewed.get(manager) ?? 0) + 1); }
 detach(manager: PomodoroManager) {
  const count = this.viewed.get(manager) ?? 0;
  if (count > 1) this.viewed.set(manager, count - 1);
  else {
   this.viewed.delete(manager);
   this.release(manager);
  }
 }
 release(manager: PomodoroManager) {
  if (manager === this.primary || this.viewed.has(manager) || manager.state.active || manager.isBusy) return;
  for (const [key, current] of this.managers) if (current === manager && !this.entries.some(entry => entry.sessionKey === key)) {
   manager.destroy();
   this.plugin.app.saveLocalStorage(key, null);
   this.managers.delete(key);
  }
 }
 async removeMissing(entry: ActivePomodoroSession) {
  if (this.task(entry)) return;
  const manager = this.get(entry.sessionKey);
  if (manager?.isBusy) return;
  if (manager?.state.active && this.plugin.app.vault.getFileByPath(entry.filePath)) await manager.stop();
  if (this.task(entry)) return;
  manager?.discard();
  this.save(this.entries.filter(current => current.sessionKey !== entry.sessionKey));
  this.emit();
  if (manager) this.release(manager);
 }
 refresh = () => { this.managers.forEach(manager => manager.refreshSchedule()); };
 rename(oldPath: string, newPath: string) {
  this.managers.forEach(manager => manager.rename(oldPath, newPath));
 }
 destroy() { this.managers.forEach(manager => manager.destroy()); this.listeners.clear(); }
}
