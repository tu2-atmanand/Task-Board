import { ItemView, WorkspaceLeaf } from "obsidian";
import { addDays, differenceInCalendarDays, format, startOfDay, startOfWeek } from "date-fns";
import { ChevronLeft, ChevronRight, CalendarDays, Clock3, CheckCircle2, Timer, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type TaskBoard from "../../../main.js";
import { eventEmitter } from "../../services/EventEmitter.js";
import { POMODORO_HISTORY_KEY, readPomodoroHistory } from "../../core/managers/Pomodoro/History.js";
import { dayKey, duration, slicesForDay } from "./AnalyticsData.js";

export const VIEW_TYPE_ANALYTICS = "task-board-analytics";

export async function openAnalytics(plugin: TaskBoard) {
	const workspace = plugin.app.workspace;
	const existing = workspace.getLeavesOfType(VIEW_TYPE_ANALYTICS)[0];
	const leaf = existing ?? workspace.getLeaf("tab");
	if (!existing) await leaf.setViewState({ type: VIEW_TYPE_ANALYTICS, active: true });
	await workspace.revealLeaf(leaf);
}

export class AnalyticsView extends ItemView {
	private root?: Root;
	constructor(leaf: WorkspaceLeaf, private plugin: TaskBoard) { super(leaf); this.icon = "chart-no-axes-combined"; }
	getViewType() { return VIEW_TYPE_ANALYTICS; }
	getDisplayText() { return "Task analytics"; }
	async onOpen() { this.root = createRoot(this.contentEl); this.root.render(<Dashboard plugin={this.plugin} />); }
	async onClose() { this.root?.unmount(); this.root = undefined; }
}

function Dashboard({ plugin }: { plugin: TaskBoard }) {
	const [selected, setSelected] = useState(() => startOfDay(new Date()));
	const [now, setNow] = useState(Date.now());
	const [revision, setRevision] = useState(0);
	useEffect(() => {
		const refresh = () => setRevision(value => value + 1);
		eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
		const sessions = plugin.pomodoroSessions;
		const signature = () => JSON.stringify([sessions?.primary.state, ...(sessions?.entries ?? []).map(entry => sessions?.get(entry.sessionKey)?.state)]);
		let lastSignature = signature();
		const unsubscribe = sessions?.subscribe(() => {
			const next = signature();
			if (next !== lastSignature) { lastSignature = next; setNow(Date.now()); refresh(); }
		});
		const timer = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => { eventEmitter.off("TASKS_CACHE_UPDATED", refresh); unsubscribe?.(); window.clearInterval(timer); };
	}, [plugin]);
	const data = useMemo(() => {
		const cache = plugin.vaultScanner.tasksCache;
		const tasks = [...Object.values(cache.Pending ?? {}).flat(), ...Object.values(cache.Completed ?? {}).flat()];
		const active = (path: string) => plugin.pomodoroSessions?.active(path)?.state;
		const slices = (day: Date) => slicesForDay(tasks, day, now, active);
		const yearStart = new Date(selected.getFullYear(), 0, 1);
		const yearEnd = new Date(selected.getFullYear() + 1, 0, 1);
		const calendarStart = startOfWeek(yearStart);
		const weeks = Math.ceil(differenceInCalendarDays(yearEnd, calendarStart) / 7);
		const calendar = Array.from({ length: weeks * 7 }, (_, i) => {
			const date = addDays(calendarStart, i);
			const inYear = date.getFullYear() === selected.getFullYear();
			return { date, inYear, seconds: inYear ? slices(date).reduce((sum, row) => sum + row.seconds, 0) : 0 };
		});
		const week = Array.from({ length: 7 }, (_, i) => {
			const date = addDays(selected, i - 6);
			return { date, seconds: slices(date).reduce((sum, row) => sum + row.seconds, 0) };
		});
		const today = slices(selected);
		const byTask = new Map<string, { title: string; seconds: number }>();
		for (const row of today) {
			const key = row.task.filePath + "::" + (row.task.legacyId || row.task.id || row.task.title);
			const current = byTask.get(key) ?? { title: row.task.title, seconds: 0 };
			current.seconds += row.seconds; byTask.set(key, current);
		}
		const breakdown = [...byTask.values()].sort((a, b) => b.seconds - a.seconds);
		const history = readPomodoroHistory(plugin.app.loadLocalStorage(POMODORO_HISTORY_KEY))
			.filter(entry => dayKey(new Date(entry.endedAt)) === dayKey(selected)).sort((a, b) => b.endedAt - a.endedAt);
		const completed = tasks.filter(task => typeof task.completedDate === "number" && Number.isFinite(task.completedDate) && dayKey(new Date(task.completedDate)) === dayKey(selected)).length;
		return { calendar, calendarStart, weeks, week, today, breakdown, history, completed };
	}, [plugin, selected, now, revision]);
	const completedSessions = data.history.filter(entry => entry.completed).length;
	const total = data.today.reduce((sum, row) => sum + row.seconds, 0);
	const average = data.week.reduce((sum, day) => sum + day.seconds, 0) / 7;
	const max = Math.max(3600, ...data.week.map(day => day.seconds));
	const greetingHour = new Date(now).getHours();
	const greeting = greetingHour < 12 ? "Good morning" : greetingHour < 17 ? "Good afternoon" : "Good evening";
	const username = plugin.settings.data.activityUsername?.trim();
	const isToday = dayKey(selected) === dayKey(new Date(now));
	const minute = (time: number) => { const date = new Date(time); return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60; };
	const dayStart = +startOfDay(selected), dayEnd = +addDays(startOfDay(selected), 1);
	return <div className="tb-analytics">
		<header className="tb-analytics-header">
			<h1>{greeting}{username ? `, ${username}` : ""}</h1>
			<div className="tb-analytics-body">
				<p>{format(selected, "EEEE, MMMM d, yyyy")}</p>
				<div className="tb-analytics-date-controls">
					<span aria-label="Previous day" onClick={() => setSelected(addDays(selected, -1))}><ChevronLeft size={18} /></span>
					<span className="tb-analytics-date"><CalendarDays size={16} /><span className="tb-analytics-sr">Select date</span><input type="date" value={dayKey(selected)} onChange={event => { const value = event.target.value; if (/^\d{4}-\d{2}-\d{2}$/.test(value)) { const date = new Date(`${value}T00:00:00`); if (Number.isFinite(+date) && dayKey(date) === value) setSelected(date); } }} /></span>
					<span aria-label="Next day" onClick={() => setSelected(addDays(selected, 1))}><ChevronRight size={18} /></span>
				</div>
			</div>
		</header>
		<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Activity over the year</h2><p>Time tracked each day in {selected.getFullYear()}</p></div><div className="tb-analytics-legend">Less <i data-level="0" /><i data-level="1" /><i data-level="2" /><i data-level="3" /><i data-level="4" /> More</div></div>
			<div className="tb-analytics-heat-scroll"><div className="tb-analytics-heat-wrap" style={{ minWidth: data.weeks * 14 + 30 }}>
				<div className="tb-analytics-months" style={{ gridTemplateColumns: `repeat(${data.weeks}, 14px)` }}>{Array.from({ length: 12 }, (_, month) => <span key={month} style={{ gridColumn: Math.floor(differenceInCalendarDays(new Date(selected.getFullYear(), month, 1), data.calendarStart) / 7) + 1 }}>{format(new Date(selected.getFullYear(), month, 1), "MMM")}</span>)}</div>
				<div className="tb-analytics-heat-row"><div className="tb-analytics-weekdays"><span>Sun</span><span>Tue</span><span>Thu</span><span>Sat</span></div><div className="tb-analytics-heatmap" style={{ gridTemplateColumns: `repeat(${data.weeks}, 11px)` }}>{data.calendar.map(({ date, inYear, seconds }) => inYear ? <button key={dayKey(date)} data-level={seconds <= 0 ? 0 : Math.min(4, Math.ceil(seconds / (6 * 3600)))} className={dayKey(date) === dayKey(selected) ? "is-selected" : ""} aria-label={`${format(date, "MMMM d, yyyy")}: ${duration(seconds)} tracked`} title={`${format(date, "MMM d")}: ${duration(seconds)}`} onClick={() => setSelected(date)} /> : <span key={dayKey(date)} />)}</div></div>
			</div></div>
		</section>
		<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Daily activity</h2><p>Tracked time over the last 7 days</p></div><span className="tb-analytics-chip">Avg {duration(average)} / day</span></div>
			<div className="tb-analytics-chart" role="img" aria-label={`Daily tracked time: ${data.week.map(day => `${format(day.date, "MMM d")}, ${duration(day.seconds)}`).join("; ")}`}><div className="tb-analytics-axis"><span>{duration(max)}</span><span>{duration(max / 2)}</span><span>0h</span></div><div className="tb-analytics-bars">{data.week.map(day => <div className="tb-analytics-bar-column" key={dayKey(day.date)}><span className="tb-analytics-bar-value">{day.seconds > 0 ? duration(day.seconds) : ""}</span><div className="tb-analytics-bar-track"><div className={`tb-analytics-bar ${dayKey(day.date) === dayKey(selected) ? "is-selected" : ""}`} style={{ height: `${day.seconds / max * 100}%` }} /></div><span>{format(day.date, "EEE")}</span><small>{format(day.date, "MMM d")}</small></div>)}</div></div>
		</section>
		<div className="tb-analytics-stats">
			<article><Clock3 /><span>TIME TRACKED</span><strong>{duration(total)}</strong><small>{data.breakdown.length} {data.breakdown.length === 1 ? "task" : "tasks"} worked on</small></article>
			<article><TrendingUp /><span>7 DAY AVERAGE</span><strong>{duration(average)}</strong><small>per calendar day</small></article>
			<article><CheckCircle2 /><span>COMPLETED</span><strong>{completedSessions} {completedSessions === 1 ? "session" : "sessions"}</strong><small>{data.completed} tasks with a completion date</small></article>
			<article><Timer /><span>TOP ACTIVITY</span><strong>{data.breakdown[0]?.title ?? "No activity yet"}</strong><small>{data.breakdown[0] ? duration(data.breakdown[0].seconds) : "Start tracking to see your top task"}</small></article>
		</div>
		<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Day timeline</h2><p>Recorded task intervals · local time</p></div></div><div className="tb-analytics-timeline">{data.today.map((row, i) => { const left = row.start <= dayStart ? 0 : minute(row.start); const right = row.end >= dayEnd ? 1440 : minute(row.end); return <div key={i} className="tb-analytics-timeline-block" style={{ left: `${left / 14.4}%`, width: `${Math.max(0.3, (right - left) / 14.4)}%` }} title={`${row.task.title}: ${duration(row.seconds)}`} />; })}{isToday && <div className="tb-analytics-now" style={{ left: `${minute(now) / 14.4}%` }} title="Current time" />}</div><div className="tb-analytics-time-labels">{["00:00", "04:00", "08:00", "12:00", "16:00", "20:00", "24:00"].map(label => <span key={label}>{label}</span>)}</div>{data.today.some(row => row.approximate) && <p className="tb-analytics-note">Intervals include pauses whose exact times were not recorded. Time totals distribute those pauses across days.</p>}</section>
		<div className="tb-analytics-bottom"><section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Task breakdown</h2><p>Where your time went</p></div></div>{data.breakdown.length ? data.breakdown.map((task, i) => <div className="tb-analytics-breakdown" key={i}><div><strong>{task.title}</strong><span>{duration(task.seconds)} · {total ? Math.round(task.seconds / total * 100) : 0}%</span></div><div className="tb-analytics-progress"><i style={{ width: `${total ? task.seconds / total * 100 : 0}%` }} /></div></div>) : <p className="tb-analytics-empty">No tracked time for this day.</p>}</section>
			<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Recent Pomodoro sessions</h2><p>Sessions ending on this day</p></div></div>{data.history.length ? data.history.map((entry, i) => <div className="tb-analytics-session" key={i}><div><strong>{entry.taskTitle || "Focus session"}</strong><small>{format(entry.startedAt, "HH:mm")} – {format(entry.endedAt, "HH:mm")} · {entry.completed ? "Completed" : "Stopped"}</small></div><span>{duration(entry.seconds)}</span></div>) : <p className="tb-analytics-empty">No recorded sessions for this day.</p>}<p className="tb-analytics-note">Session outcomes are recorded on this device from this update onward. Task completion counts require a completion date.</p></section></div>
	</div>;
}
