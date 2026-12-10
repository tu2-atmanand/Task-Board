import React, { useState } from "react";
import i18next, { t } from "i18next";
import { addDays, addMonths, format, getDaysInMonth, startOfMonth } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type TaskBoard from "../../../main.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { occurrenceOutcome, readModifiedInstances } from "../../core/managers/Recurrence/Instances.js";
import { recurringNoteFrontmatter } from "../../utils/task_note/TaskNoteUtils.js";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function CompletionMonthCalendar({ completedDays, firstDay = 0 }: {
	completedDays: ReadonlySet<string>;
	firstDay?: number;
}) {
	const [month, setMonth] = useState(() => startOfMonth(new Date()));
	const locale = i18next.resolvedLanguage;
	const monthLabel = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month);
	const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: "short" });
	const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
	const numberFormat = new Intl.NumberFormat(locale);
	const offset = (month.getDay() - firstDay + 7) % 7;
	const days = getDaysInMonth(month);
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
							const completed = completedDays.has(key);
							const dateLabel = dateFormat.format(date);
							const label = completed ? t("completion-day-label", { date: dateLabel }) : dateLabel;
							return (
								<td key={index} aria-label={label} title={label}>
									<span className={completed ? "is-completed" : undefined}>{numberFormat.format(day + 1)}</span>
								</td>
							);
						})}</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

export function RecurringTaskCompletions({ plugin, task }: { plugin: TaskBoard; task: taskItem }) {
	const settings = plugin.settings.data;
	const completed = new Set<string>();
	for (const [day, row] of readModifiedInstances(recurringNoteFrontmatter(plugin, task))) {
		if (occurrenceOutcome(settings, row) === "completed") completed.add(day);
	}
	return (
		<details className="tb-editor-disclosure">
			<summary>{t("task-completions")}</summary>
			<CompletionMonthCalendar completedDays={completed} firstDay={Math.max(0, weekdays.indexOf(settings.firstDayOfWeek ?? ""))} />
		</details>
	);
}
