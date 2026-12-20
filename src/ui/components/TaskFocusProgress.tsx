import React, { useSyncExternalStore } from "react";
import type TaskBoard from "../../../main.js";

const noFocusSubscription = () => () => { };

export function TaskFocusProgress({ plugin, path }: { plugin: TaskBoard; path: string }) {
	const sessions = plugin.pomodoroSessions;
	const snapshot = () => {
		const manager = sessions?.active(path);
		if (!manager) return "";
		const remaining = manager.remaining();
		const minutes = Math.ceil(remaining / 60);
		return `${minutes}:${manager.state.duration}:${manager.state.runningSince === undefined}:${remaining < 0}`;
	};
	const value = useSyncExternalStore(sessions?.subscribe ?? noFocusSubscription, snapshot);
	if (!value) return null;
	const [minutes, duration, paused, overtime] = value.split(":");
	const progress = overtime === "true" ? 100 : Math.max(0, Math.min(100, (1 - Number(minutes) * 60 / Number(duration)) * 100));
	return <span className={`tb-pomodoro-circle is-rectangle tb-task-focus ${paused === "true" ? "paused" : ""}`} style={{ "--progress": progress } as React.CSSProperties}>
		<span>{overtime === "true" ? `+ ${Math.abs(Number(minutes))} min` : `${minutes} min left`}{paused === "true" ? " · Paused" : ""}</span>
	</span>;
}
