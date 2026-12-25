import React, { useMemo, useState } from "react";
import i18next, { t } from "i18next";
import { addDays, addMonths, format, getDaysInMonth, startOfMonth } from "date-fns";
import { ChevronLeft, ChevronRight, EllipsisVertical } from "lucide-react";
import { Menu, Notice } from "obsidian";
import type TaskBoard from "../../../main.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { occurrenceOutcome, readModifiedInstances, type ModifiedInstance, type OccurrenceOutcome } from "../../core/managers/Recurrence/Instances.js";
import { AnalyticsChart, type AnalyticsChartStyle } from "../obsidian_views/AnalyticsChart.js";
import { POMODORO_HISTORY_KEY, readPomodoroHistory } from "../../core/managers/Pomodoro/History.js";
import { dayKey } from "../obsidian_views/AnalyticsData.js";
import { recurringNoteFrontmatter } from "../../utils/task_note/TaskNoteUtils.js";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const actions = [
	["completed", "mark-instance-completed", "check"],
	["skipped", "mark-instance-skipped", "skip-forward"],
	["cancelled", "mark-instance-cancelled", "x"],
] as const;

export function CompletionMonthCalendar({ outcomes, onDayClick, month, setMonth, firstDay = 0 }: {
	outcomes: ReadonlyMap<string, OccurrenceOutcome>;
	onDayClick?: (day: string, button: HTMLButtonElement) => void;
	month: Date;
	setMonth: React.Dispatch<React.SetStateAction<Date>>;
	firstDay?: number;
}) {
	const locale = i18next.resolvedLanguage;
	const monthLabel = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month);
	const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: "short" });
	const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
	const numberFormat = new Intl.NumberFormat(locale);
	const offset = (month.getDay() - firstDay + 7) % 7;
	const days = getDaysInMonth(month);
	const today = format(new Date(), "yyyy-MM-dd");
	const weeks = Math.ceil((offset + days) / 7);

	return (
		<div className="tb-completion-calendar">
			<div className="tb-completion-calendar-header">
				<button type="button" aria-label={t("completion-previous-month")} onClick={() => setMonth(value => addMonths(value, -1))}><ChevronLeft size={16} /></button>
				<strong aria-live="polite">{monthLabel}</strong>
				<button type="button" aria-label={t("completion-next-month")} onClick={() => setMonth(value => addMonths(value, 1))}><ChevronRight size={16} /></button>
			</div>
			<table aria-label={monthLabel}>
				<thead>
					<tr>{weekdays.map((_, index) => (
						<th key={index} scope="col">{weekdayFormat.format(new Date(2024, 0, 7 + (firstDay + index) % 7))}</th>
					))}</tr>
				</thead>
				<tbody>
					{Array.from({ length: weeks }, (_, week) => (
						<tr key={week}>{weekdays.map((_, index) => {
							const day = (week * 7 + index) - offset;
							if (day < 0 || day >= days) return <td key={index} />;
							const date = addDays(month, day);
							const key = format(date, "yyyy-MM-dd");
							const outcome = outcomes.get(key);
							const dateLabel = dateFormat.format(date);
							const label = outcome ? t("completion-outcome-day-label", { date: dateLabel, outcome: t(outcome) }) : dateLabel;
							return (
								<td key={index}>
									<button type="button" aria-haspopup={onDayClick ? "menu" : undefined} disabled={!onDayClick}
										aria-label={label} aria-current={key === today ? "date" : undefined} data-outcome={outcome} onClick={event => onDayClick?.(key, event.currentTarget)}>
										{numberFormat.format(day + 1)}
									</button>
								</td>
							);
						})}</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function TaskPomodoroChart({ plugin, path, month }: { plugin: TaskBoard; path: string; month: Date }) {
	const [style, setStyle] = useState<AnalyticsChartStyle>("bar");
	const totals = useMemo(() => {
		const totalsByDay = new Map<string, number>();
		for (const session of readPomodoroHistory(plugin.app.loadLocalStorage(POMODORO_HISTORY_KEY))) {
			if (session.taskPath !== path || !Number.isFinite(+new Date(session.endedAt))) continue;
			const key = dayKey(new Date(session.endedAt));
			if (key.startsWith(format(month, "yyyy-MM") + "-")) totalsByDay.set(key, (totalsByDay.get(key) ?? 0) + session.seconds);
		}
		return totalsByDay;
	}, [plugin, path, month]);
	const days = Array.from({ length: getDaysInMonth(month) }, (_, i) => {
		const date = addDays(month, i);
		return { date, seconds: totals.get(dayKey(date)) ?? 0 };
	});
	return <section className="tb-completion-chart">
		<div className="tb-completion-chart-header">
			<strong>{t("task-pomodoro-time")}</strong>
			<button type="button" aria-label={t("task-pomodoro-chart-style")} aria-haspopup="menu" onClick={event => {
				const menu = new Menu();
				for (const [value, label] of [["bar", "task-pomodoro-bar-chart"], ["line", "task-pomodoro-line-chart"]] as const) {
					menu.addItem(item => item.setTitle(t(label)).setChecked(value === style).onClick(() => setStyle(value)));
				}
				const button = event.currentTarget;
				const rect = button.getBoundingClientRect();
				menu.showAtPosition({ x: rect.right, y: rect.bottom }, button.ownerDocument);
			}}><EllipsisVertical size={16} /></button>
		</div>
		<AnalyticsChart key={dayKey(month)} days={days} metric="duration" style={style} monthly />
	</section>;
}

export function RecurringTaskCompletions({ plugin, task, history, onMark }: {
	plugin: TaskBoard;
	task: taskItem;
	history?: ReadonlyMap<string, ModifiedInstance>;
	onMark?: (day: string, outcome: OccurrenceOutcome) => void;
}) {
	const settings = plugin.settings.data;
	const [month, setMonth] = useState(() => startOfMonth(new Date()));
	const [expanded, setExpanded] = useState(false);
	const outcomes = new Map<string, OccurrenceOutcome>();
	for (const [day, row] of history ?? readModifiedInstances(recurringNoteFrontmatter(plugin, task))) {
		const outcome = occurrenceOutcome(settings, row);
		if (outcome) outcomes.set(day, outcome);
	}

	const openDayMenu = (day: string, button: HTMLButtonElement) => {
		const menu = new Menu();
		for (const [outcome, label, icon] of actions) {
			menu.addItem(item => item.setTitle(t(label)).setIcon(icon).setChecked(outcomes.get(day) === outcome)
				.onClick(() => {
					try { onMark?.(day, outcome); }
					catch (error) { new Notice(error instanceof Error ? error.message : t("recurring-instance-update-failed")); }
				}));
		}
		const rect = button.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, button.ownerDocument);
	};

	return (
		<details className="tb-editor-disclosure" onToggle={event => setExpanded(event.currentTarget.open)}>
			<summary>{t("task-completions")}</summary>
			<div className="tb-completion-layout">
				<CompletionMonthCalendar outcomes={outcomes} onDayClick={onMark ? openDayMenu : undefined}
					month={month} setMonth={setMonth} firstDay={Math.max(0, weekdays.indexOf(settings.firstDayOfWeek ?? ""))} />
				{expanded && <TaskPomodoroChart plugin={plugin} path={task.filePath} month={month} />}
			</div>
		</details>
	);
}
