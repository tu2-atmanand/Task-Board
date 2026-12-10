import { Platform, setIcon } from "obsidian";
import type TaskBoard from "../../../../main.js";
import { EditButtonMode } from "../../../interfaces/Enums.js";
import { handleEditTask } from "../../../utils/UserTaskEvents.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { VIEW_TYPE_POMODORO } from "./PomodoroView.js";
import { statusCountdown } from "./StatusCountdown.js";

export function registerPomodoroStatusBar(plugin: TaskBoard, open: (path?: string) => Promise<void>) {
 const sessions = plugin.pomodoroSessions;
 if (Platform.isMobile || !sessions) return;

 const root = plugin.addStatusBarItem();
 root.addClass("tb-pomodoro-status");
 const iconEl = root.createEl("span", {cls: "tb-status-bar-icon"});
 setIcon(iconEl, 'timer');
 const timerButton = root.createEl("button", { cls: "tb-pomodoro-status-timer", attr: { type: "button" } });
//  For now we are keeping this component disabled. Will enable in the future if required.
//  const taskButton = root.createEl("button", { cls: "tb-pomodoro-status-title", attr: { type: "button" } });
 const host = root.ownerDocument.defaultView ?? window;
 const workspace = plugin.app.workspace;
 let timeout: number | undefined;
 let task: taskItem | undefined;
 let path: string | undefined;
 let last = "";

 timerButton.onclick = () => { void open(path); };
//  taskButton.onclick = () => { if (task) handleEditTask(plugin, task, EditButtonMode.Modal); };

 const update = () => {
  host.clearTimeout(timeout);
  root.hidden = workspace.getLeavesOfType(VIEW_TYPE_POMODORO).some(leaf => leaf.view.containerEl.isShown());
  if (root.hidden) return;

  // Prefer a running timer to a paused one, then the primary timer to other sessions.
  const active = [sessions.primary, ...sessions.entries.map(entry => sessions.get(entry.sessionKey))]
   .filter(manager => manager?.state.active);
  const focus = active.find(manager => manager?.state.runningSince !== undefined) ?? active[0];
  const now = Date.now();
  let text: string;
  let progress: number | undefined;
  let delay: number | undefined;
  if (focus) {
   const entry = sessions.entries.find(item => item.filePath === focus.state.taskPath);
   task = entry ? sessions.task(entry) : focus.selectedTask();
   path = focus.state.taskPath;
   const remaining = focus.remaining(now);
   const countdown = statusCountdown(remaining);
   const paused = focus.state.runningSince === undefined;
   text = (remaining < 0 ? `+ ${Math.floor(-remaining / 60)} min` : `${countdown.text} left`) + (paused ? " · Paused" : "");
   progress = Math.max(0, Math.min(100, (1 - countdown.rounded / focus.state.duration) * 100));
   delay = paused ? undefined : remaining < 0 ? 60_000 - Math.floor(-remaining * 1000) % 60_000 : countdown.delay;
   if(paused) timerButton.addClass("paused");
   else timerButton.removeClass("paused");
  } else {
   const next = sessions.primary.nextTask;
   if (!next || next.start <= now) { root.hidden = true; return; }
   const countdown = statusCountdown((next.start - now) / 1000);
   text = `Next task in ${countdown.text}`;
   task = next.task;
   path = undefined;
   delay = countdown.delay;
  }

  const title = task?.title.trim() ?? "";
//   const words = title.split(/\s+/);
//   const short = words.length > 4 ? words.slice(0, 4).join(" ") + "…" : title;
  const signature = JSON.stringify([text, progress, title]);
  if (signature !== last) {
   last = signature;
   timerButton.textContent = text;
   timerButton.classList.toggle("is-progress", progress !== undefined);
   timerButton.style.setProperty("--progress", String(progress ?? 0));
//    taskButton.textContent = short;
//    taskButton.title = title;
//    taskButton.setAttribute("aria-label", `Edit task: ${title}`);
//    taskButton.hidden = !short;
  }
  if (delay !== undefined) timeout = host.setTimeout(update, delay);
 };

 const unsubscribe = sessions.subscribe(update);
 plugin.registerEvent(workspace.on("layout-change", update));
 plugin.registerEvent(workspace.on("active-leaf-change", update));
 host.addEventListener("focus", update);
 plugin.register(() => {
  unsubscribe();
  host.clearTimeout(timeout);
  host.removeEventListener("focus", update);
  root.remove();
 });
 update();
}
