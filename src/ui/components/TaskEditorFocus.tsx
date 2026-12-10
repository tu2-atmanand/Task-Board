import React, { useSyncExternalStore } from "react";
import { format } from "date-fns";
import { Pause, Play, Square } from "lucide-react";
import type TaskBoard from "../../../main.js";

const noSubscription = () => () => {};

export function TaskEditorFocus({ plugin, path }: { plugin: TaskBoard; path: string }) {
 const sessions = plugin.pomodoroSessions;
 const snapshot = useSyncExternalStore(sessions?.subscribe ?? noSubscription, () => {
  const timer = sessions?.active(path);
  if (!timer) return "";
  const remaining = timer.remaining();
  return JSON.stringify([
   timer.state.startedAt ?? null, timer.state.duration, Math.ceil(remaining / 60),
   remaining < 0, timer.state.runningSince === undefined, timer.isBusy,
  ]);
 });
 if (!snapshot) return null;
 const [startedAt, duration, minutes, overtime, paused, busy] = JSON.parse(snapshot) as [number | null, number, number, boolean, boolean, boolean];
 const remainingLabel = overtime ? `+ ${Math.abs(minutes)} min` : `${minutes} min left`;
 const progress = Math.max(0, Math.min(100, (1 - minutes * 60 / duration) * 100));
 const toggle = () => {
  const timer = sessions?.active(path);
  if (timer) void (timer.state.runningSince === undefined ? timer.resume() : timer.pause());
 };
 return <section className="tb-task-editor-focus" aria-label="Pomodoro session">
  <div className={`tb-task-editor-focus-bar${paused ? " is-paused" : ""}`} style={{ "--progress": `${progress}%` } as React.CSSProperties}
   role="progressbar" aria-label="Focus progress" aria-valuenow={Math.round(progress)} aria-valuetext={`${remainingLabel}${paused ? ", paused" : ""}`}>
   <span>{startedAt === null ? "Started" : `Started at ${format(startedAt, "HH:mm")}`}</span>
   <span>{remainingLabel}</span>
  </div>
  <button type="button" className="clickable-icon" aria-label={paused ? "Resume focus" : "Pause focus"}
   title={paused ? "Resume focus" : "Pause focus"} disabled={busy} onClick={toggle}>
   {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
  </button>
  <button type="button" className="clickable-icon" aria-label="Stop focus" title="Stop focus" disabled={busy}
   onClick={() => { void sessions?.active(path)?.stop(); }}><Square size={16} aria-hidden="true" /></button>
 </section>;
}
