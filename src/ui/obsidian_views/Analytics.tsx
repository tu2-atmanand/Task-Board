import { ItemView, Menu, Notice, WorkspaceLeaf } from "obsidian";
import { addDays, differenceInCalendarDays, format, startOfDay, startOfWeek } from "date-fns";
import { ChevronLeft, ChevronRight, CalendarDays, Clock3, CheckCircle2, Timer, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import type TaskBoard from "../../../main.js";
import { eventEmitter } from "../../services/EventEmitter.js";
import { POMODORO_HISTORY_KEY, readPomodoroHistory } from "../../core/managers/Pomodoro/History.js";
import { dailyCounts, dailyTotals, dayKey, duration, estimatesWithoutRecords, heatLevel, heatmapWindow, indexSlices, totalSeconds } from "./AnalyticsData.js";
import { AnalyticsChart, type AnalyticsChartStyle, type AnalyticsMetric } from "./AnalyticsChart.js";
import { indexCompletions } from "./AnalyticsCompletions.js";
import { DEFAULT_DATE_FORMAT } from "../../interfaces/Constants.js";
import { DatePickerModal } from "../modals/date_picker/DatePickerModal.js";
import { getLocalDateFromDateOnlyEpoch, parseDateOnlyValue } from "../../utils/DateTimeCalculations.js";

const COUNTS_KEY = "task-board-analytics-daily-completions";
const OPTIONS_KEY = "task-board-analytics-chart-options";
const TOTALS_KEY = "task-board-analytics-daily-seconds";

export const VIEW_TYPE_ANALYTICS = "task-board-analytics";

export async function openAnalytics(plugin: TaskBoard) {
	const workspace = plugin.app.workspace;
	const existing = workspace.getLeavesOfType(VIEW_TYPE_ANALYTICS)[0];
	const leaf = existing ?? workspace.getLeaf("tab");
	if (!existing) await leaf.setViewState({ type: VIEW_TYPE_ANALYTICS, active: true });
	await workspace.revealLeaf(leaf);
}

type ChartOptions = { metric: AnalyticsMetric; style: AnalyticsChartStyle };

export class AnalyticsView extends ItemView {
	private options: ChartOptions = { metric: "duration", style: "bar" };
	private root?: Root;
	private refreshVersion = 0;
	private refreshListeners = new Set<() => void>();
	private subscribeRefresh = (listener: () => void) => {
		this.refreshListeners.add(listener);
		return () => { this.refreshListeners.delete(listener); };
	};
	private getRefreshVersion = () => this.refreshVersion;
	constructor(leaf: WorkspaceLeaf, private plugin: TaskBoard) { super(leaf); this.icon = "chart-no-axes-combined";
		const saved = plugin.app.loadLocalStorage(OPTIONS_KEY) as Partial<ChartOptions> | null;
		if (saved?.metric === "tasks") this.options.metric = "tasks";
		if (saved?.style === "line") this.options.style = "line";
		this.addAction("refresh-cw", "Recalculate analytics totals", () => {
			this.refreshVersion++;
			this.refreshListeners.forEach(listener => listener());
		});
	}
	private changeOption(change: Partial<ChartOptions>) {
		this.options = { ...this.options, ...change };
		this.plugin.app.saveLocalStorage(OPTIONS_KEY, this.options);
		this.refreshListeners.forEach(listener => listener());
	}
	private getOptions = () => this.options;
	onPaneMenu(menu: Menu): void {
		menu.addItem(item => {
			const submenu = item.setTitle("Activity data").setIcon("chart-no-axes-combined").setSubmenu();
			([["Duration", "duration"], ["Tasks completed", "tasks"]] as const).forEach(([label, metric]) =>
				submenu.addItem(option => option.setTitle(label).setChecked(this.options.metric === metric).onClick(() => this.changeOption({ metric }))));
		});
		menu.addItem(item => {
			const submenu = item.setTitle("Graph style").setIcon("chart-line").setSubmenu();
			([["Bar graph", "bar"], ["Line graph", "line"]] as const).forEach(([label, style]) =>
				submenu.addItem(option => option.setTitle(label).setChecked(this.options.style === style).onClick(() => this.changeOption({ style }))));
		});
	}
	getViewType() { return VIEW_TYPE_ANALYTICS; }
	getDisplayText() { return "Task analytics"; }
	async onOpen() { this.root = createRoot(this.contentEl); this.root.render(<Dashboard plugin={this.plugin} subscribeRefresh={this.subscribeRefresh} getRefreshVersion={this.getRefreshVersion} getOptions={this.getOptions} />); }
	async onClose() { this.root?.unmount(); this.root = undefined; }
}

function Dashboard({ plugin, subscribeRefresh, getRefreshVersion, getOptions }: {
	plugin: TaskBoard;
	subscribeRefresh: (listener: () => void) => () => void;
	getRefreshVersion: () => number;
	getOptions: () => ChartOptions;
}) {
	const refreshVersion = useSyncExternalStore(subscribeRefresh, getRefreshVersion);
	const options = useSyncExternalStore(subscribeRefresh, getOptions);
	const [selected, setSelected] = useState(() => startOfDay(new Date()));
	const [now, setNow] = useState(Date.now());
	const [revision, setRevision] = useState(0);
	const [timerRevision, setTimerRevision] = useState(0);
	useEffect(() => {
		const refresh = () => setRevision(value => value + 1);
		eventEmitter.on("TASKS_CACHE_UPDATED", refresh);
		const sessions = plugin.pomodoroSessions;
		const signature = () => JSON.stringify([sessions?.primary.state, ...(sessions?.entries ?? []).map(entry => sessions?.get(entry.sessionKey)?.state)]);
		let lastSignature = signature();
		const unsubscribe = sessions?.subscribe(() => {
			const next = signature();
			if (next !== lastSignature) { lastSignature = next; setNow(Date.now()); setTimerRevision(value => value + 1); }
		});
		const timer = window.setInterval(() => setNow(Date.now()), 60_000);
		return () => { eventEmitter.off("TASKS_CACHE_UPDATED", refresh); unsubscribe?.(); window.clearInterval(timer); };
	}, [plugin]);
	const indexed = useMemo(() => {
		const cache = plugin.vaultScanner.tasksCache;
		const done = new Set(Object.values(cache.Completed ?? {}).flat());
		const tasks = [...Object.values(cache.Pending ?? {}).flat(), ...done];
		const records = indexSlices(tasks, 0);
		const completions = indexCompletions(plugin, tasks, done);
		return {
			openTasks: tasks.filter(task => task.timeEntries?.some(row => "startTime" in row && !row.endTime)),
			records, completions, totals: dailyTotals(records, completions), counts: dailyCounts(completions),
		};
	}, [plugin, revision, refreshVersion]);
	const lastSavedRefresh = useRef(0);
	useEffect(() => {
		const manual = refreshVersion > lastSavedRefresh.current;
		lastSavedRefresh.current = refreshVersion;
		try {
			plugin.app.saveLocalStorage(TOTALS_KEY, indexed.totals);
			plugin.app.saveLocalStorage(COUNTS_KEY, indexed.counts);
			if (manual) new Notice("Analytics totals recalculated.");
		} catch {
			new Notice("Analytics totals could not be saved locally.");
		}
	}, [plugin, indexed, refreshVersion]);
	const data = useMemo(() => {
		const live = indexSlices(indexed.openTasks, now, path => plugin.pomodoroSessions?.active(path)?.state, true);
		const records = (key: string) => [...(indexed.records.get(key) ?? []), ...(live.get(key) ?? [])];
		const estimates = (key: string) => estimatesWithoutRecords(indexed.completions.get(key) ?? [], records(key));
		const secondsFor = (key: string) => live.has(key)
			? totalSeconds(records(key)) + totalSeconds(estimates(key))
			: indexed.totals[key] ?? 0;
		const yearStart = new Date(selected.getFullYear(), 0, 1);
		const yearEnd = new Date(selected.getFullYear() + 1, 0, 1);
		const calendarStart = startOfWeek(yearStart);
		const weeks = Math.ceil(differenceInCalendarDays(yearEnd, calendarStart) / 7);
		const calendar = Array.from({ length: weeks * 7 }, (_, i) => {
			const date = addDays(calendarStart, i);
			const inYear = date.getFullYear() === selected.getFullYear();
			return { date, inYear, seconds: inYear ? secondsFor(dayKey(date)) : 0, count: inYear ? indexed.counts[dayKey(date)] ?? 0 : 0 };
		});
		const week = Array.from({ length: 7 }, (_, i) => {
			const date = addDays(selected, i - 6);
			return { date, seconds: secondsFor(dayKey(date)), count: indexed.counts[dayKey(date)] ?? 0 };
		});
		const key = dayKey(selected);
		const today = records(key);
		const byTask = new Map<string, { title: string; seconds: number }>();
		for (const row of [...today, ...estimates(key)]) {
			const key = row.task.filePath + "::" + (row.task.legacyId || row.task.id || row.task.title);
			const current = byTask.get(key) ?? { title: row.task.title, seconds: 0 };
			current.seconds += row.seconds; byTask.set(key, current);
		}
		const breakdown = [...byTask.values()].sort((a, b) => b.seconds - a.seconds);
		const history = readPomodoroHistory(plugin.app.loadLocalStorage(POMODORO_HISTORY_KEY))
			.filter(entry => dayKey(new Date(entry.endedAt)) === dayKey(selected)).sort((a, b) => b.endedAt - a.endedAt);
		const completed = indexed.completions.get(key)?.length ?? 0;
		return { calendar, calendarStart, week, today, breakdown, history, completed, total: secondsFor(key) };
	}, [plugin, selected, now, indexed, timerRevision]);
	const completedSessions = data.history.filter(entry => entry.completed).length;
	const total = data.total;
	const average = data.week.reduce((sum, day) => sum + day.seconds, 0) / 7;
	const chartAverage = options.metric === "duration" ? duration(average) :
		`${(data.week.reduce((sum, day) => sum + day.count, 0) / 7).toFixed(1)} tasks`;
	const countCeiling = Math.max(1, ...data.calendar.map(day => day.count));
	const heatScroll = useRef<HTMLDivElement>(null);
	const [heatWidth, setHeatWidth] = useState(Infinity);
	useEffect(() => {
		const element = heatScroll.current;
		if (!element) return;
		const measure = () => setHeatWidth(element.clientWidth);
		const observer = new ResizeObserver(measure);
		measure();
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const heat = heatmapWindow(selected, heatWidth);
	const visibleDays = data.calendar.slice(heat.firstWeek * 7, (heat.firstWeek + heat.weeks) * 7);

	const greetingHour = new Date(now).getHours();
	const greeting = greetingHour < 12 ? "Good morning" : greetingHour < 17 ? "Good afternoon" : "Good evening";
	const username = plugin.settings.data.activityUsername?.trim();
	const isToday = dayKey(selected) === dayKey(new Date(now));
	const openDatePicker = () => {
		const dateFormat = plugin.settings.data.dateFormat || DEFAULT_DATE_FORMAT;
		const modal = new DatePickerModal(plugin, "analytics", format(selected, dateFormat));
		modal.onDateSelected = value => {
			const date = parseDateOnlyValue(value, dateFormat);
			if (date && Number.isFinite(+date)) setSelected(getLocalDateFromDateOnlyEpoch(+date));
		};
		modal.open();
	};
	const minute = (time: number) => { const date = new Date(time); return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60; };
	const dayStart = +startOfDay(selected), dayEnd = +addDays(startOfDay(selected), 1);
	return <div className="tb-analytics">
		<header className="tb-analytics-header">
			<h1>{greeting}{username ? `, ${username}` : ""}</h1>
			<div className="tb-analytics-body">
				<p>{format(selected, "EEEE, MMMM d, yyyy")}</p>
				<div className="tb-analytics-date-controls">
					<button type="button" aria-label="Previous day" onClick={() => setSelected(addDays(selected, -1))}><ChevronLeft size={18} /></button>
					<button type="button" className="tb-analytics-date" aria-label="Select date" onClick={openDatePicker}><CalendarDays size={16} /></button>
					{!isToday && <button type="button" className="tb-analytics-today" onClick={() => setSelected(startOfDay(new Date()))}>Today</button>}
					<button type="button" aria-label="Next day" onClick={() => setSelected(addDays(selected, 1))}><ChevronRight size={18} /></button>
				</div>
			</div>
		</header>
		<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Activity over the year</h2><p>{options.metric === "duration" ? "Recorded and estimated time" : "Tasks completed"} each day in {selected.getFullYear()}</p></div><div className="tb-analytics-legend">Less <i data-level="0" /><i data-level="1" /><i data-level="2" /><i data-level="3" /><i data-level="4" /> More</div></div>
			<div className="tb-analytics-heat-scroll" ref={heatScroll}><div className="tb-analytics-heat-wrap" style={{ width: heat.weeks * 14 + 30 }}>
				<div className="tb-analytics-months" style={{ gridTemplateColumns: `repeat(${heat.weeks}, 14px)` }}>{Array.from({ length: heat.last - heat.first + 1 }, (_, i) => i + heat.first).map(month => <span key={month} style={{ gridColumn: Math.floor(differenceInCalendarDays(new Date(selected.getFullYear(), month, 1), data.calendarStart) / 7) - heat.firstWeek + 1 }}>{format(new Date(selected.getFullYear(), month, 1), "MMM")}</span>)}</div>
				<div className="tb-analytics-heat-row"><div className="tb-analytics-weekdays"><span>Sun</span><span>Tue</span><span>Thu</span><span>Sat</span></div><div className="tb-analytics-heatmap" style={{ gridTemplateColumns: `repeat(${heat.weeks}, 11px)` }}>{visibleDays.map(({ date, inYear, seconds, count }) => inYear && date.getMonth() >= heat.first && date.getMonth() <= heat.last ? <button key={dayKey(date)} data-level={options.metric === "duration" ? heatLevel(seconds, 18 * 3600) : heatLevel(count, countCeiling)} className={dayKey(date) === dayKey(selected) ? "is-selected" : ""} aria-label={`${format(date, "MMMM d, yyyy")}: ${options.metric === "duration" ? duration(seconds) : `${count} tasks completed`}`} onClick={() => setSelected(date)} /> : <span key={dayKey(date)} />)}</div></div>
			</div></div>
		</section>
		<section className="tb-analytics-section">
			<div className="tb-analytics-heading"><div><h2>Daily activity</h2><p>{options.metric === "duration" ? "Recorded and estimated time" : "Tasks completed"} over the last 7 days</p></div><span className="tb-analytics-chip">Avg {chartAverage} / day</span></div>
			<AnalyticsChart days={data.week} metric={options.metric} style={options.style} selected={selected} onSelect={setSelected} />
		</section>
		<div className="tb-analytics-stats">
			<article><div className="tb-analytics-stat-label"><Clock3 /><span>TOTAL TIME</span></div><strong>{duration(total)}</strong><small>{data.breakdown.length} {data.breakdown.length === 1 ? "task" : "tasks"} worked on</small></article>
			<article><div className="tb-analytics-stat-label"><TrendingUp /><span>7 DAY AVERAGE</span></div><strong>{duration(average)}</strong><small>per calendar day</small></article>
			<article><div className="tb-analytics-stat-label"><CheckCircle2 /><span>COMPLETED</span></div><strong>{completedSessions} {completedSessions === 1 ? "session" : "sessions"}</strong><small>{data.completed} tasks completed</small></article>
			<article><div className="tb-analytics-stat-label"><Timer /><span>TOP ACTIVITY</span></div><strong>{data.breakdown[0]?.title ?? "No activity yet"}</strong><small>{data.breakdown[0] ? duration(data.breakdown[0].seconds) : "Start tracking to see your top task"}</small></article>
		</div>
		<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Day timeline</h2><p>Recorded task intervals · local time</p></div></div><div className="tb-analytics-timeline">{data.today.map((row, i) => { const left = row.start <= dayStart ? 0 : minute(row.start); const right = row.end >= dayEnd ? 1440 : minute(row.end); return <div key={i} className="tb-analytics-timeline-block" style={{ left: `${left / 14.4}%`, width: `${Math.max(0.3, (right - left) / 14.4)}%` }} aria-label={`${row.task.title}: ${duration(row.seconds)}`} />; })}{isToday && <div className="tb-analytics-now" style={{ left: `${minute(now) / 14.4}%` }} aria-label="Current time" />}</div><div className="tb-analytics-time-labels">{["00:00", "04:00", "08:00", "12:00", "16:00", "20:00", "24:00"].map(label => <span key={label}>{label}</span>)}</div>{data.today.some(row => row.approximate) && <p className="tb-analytics-note">Intervals include pauses whose exact times were not recorded. Time totals distribute those pauses across days.</p>}</section>
		<div className="tb-analytics-bottom"><section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Task breakdown</h2><p>Where your time went</p></div></div>{data.breakdown.length ? data.breakdown.map((task, i) => <div className="tb-analytics-breakdown" key={i}><div><strong>{task.title}</strong><span>{duration(task.seconds)} · {total ? Math.round(task.seconds / total * 100) : 0}%</span></div><div className="tb-analytics-progress"><i style={{ width: `${total ? task.seconds / total * 100 : 0}%` }} /></div></div>) : <p className="tb-analytics-empty">No task time for this day.</p>}</section>
			<section className="tb-analytics-section"><div className="tb-analytics-heading"><div><h2>Recent Pomodoro sessions</h2><p>Sessions ending on this day</p></div></div>{data.history.length ? data.history.map((entry, i) => <div className="tb-analytics-session" key={i}><div><strong>{entry.taskTitle || "Focus session"}</strong><small>{format(entry.startedAt, "HH:mm")} – {format(entry.endedAt, "HH:mm")} · {entry.completed ? "Completed" : "Stopped"}</small></div><span>{duration(entry.seconds)}</span></div>) : <p className="tb-analytics-empty">No recorded sessions for this day.</p>}<p className="tb-analytics-note">Session outcomes are recorded on this device from this update onward.</p></section></div>
	</div>;
}
