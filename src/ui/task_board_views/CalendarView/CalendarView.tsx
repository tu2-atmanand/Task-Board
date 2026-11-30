import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	addDays,
	addMonths,
	addWeeks,
	format,
	isSameDay,
	isSameMonth,
	startOfMonth,
	startOfWeek,
} from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import TaskCard, { HALF_HOUR_MINUTES, layoutTimedCards, type CalendarTask } from "./TaskCard.js";
import { calendarOccurrences } from "../../../core/managers/Recurrence/CalendarOccurrences.js";
import { handleEditTask } from "../../../utils/UserTaskEvents.js";
import { Notice } from "obsidian";
import TaskBoard from "../../../../main.js";
import { bugReporterManagerInsatance } from "../../../core/managers/BugReporter.js";
import { EMPTY_TASK_ITEM } from "../../../interfaces/Mapping.js";
import { taskJsonMerged, taskItem } from "../../../interfaces/TaskItem.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { openAddNewTaskModal } from "../../modals/OpenModals.js";
import {
	formatDateStringAsPerSettings,
	getDateOnlyEpochFromLocalDate,
} from "../../../utils/DateTimeCalculations.js";
import { sanitizeStartDate, sanitizeTime } from "../../../utils/task_line/TaskContentFormatter.js";
import { updateTaskInFile } from "../../../utils/task_line/TaskLineUtils.js";
import { isTaskNotePresentInTags, updateFrontmatterInMarkdownFile } from "../../../utils/task_note/TaskNoteUtils.js";
import {
	DEFAULT_TASK_CACHE_KEYS,
	PropertyTypeConfig,
	EditButtonMode,
} from "../../../interfaces/Enums.js";


type CalendarMode = "day" | "week" | "month";

interface CalendarViewProps {
	plugin: TaskBoard;
	tasks: taskJsonMerged;
	dateFormat: string;
}

type CalendarInteractionKind = "select" | "move" | "resize";

interface CalendarInteraction {
	kind: CalendarInteractionKind;
	pointerId: number;
	startX: number;
	startY: number;
	dayIndex: number;
	anchorSlot: number;
	startSlot: number;
	endSlot: number;
	active: boolean;
	task?: taskItem;
}

interface CalendarInteractionPreview {
	dayIndex: number;
	startSlot: number;
	endSlot: number;
}

const INITIAL_ROW_HEIGHT = 48;
const MIN_ROW_HEIGHT = 24;
const MAX_ROW_HEIGHT = 120;
const TIME_SLOTS = 24 * 2;

const parseClockTime = (value: string): number | null => {
	const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
	if (!match) return null;

	let hours = Number(match[1]);
	const minutes = Number(match[2] ?? "0");
	const meridiem = match[3]?.toLowerCase();
	if (minutes > 59) return null;

	if (meridiem) {
		if (hours < 1 || hours > 12) return null;
		hours = (hours % 12) + (meridiem === "pm" ? 12 : 0);
	} else if (hours === 24 && minutes === 0) {
		return 24 * 60;
	} else if (hours > 23) {
		return null;
	}

	return hours * 60 + minutes;
};

const getTaskTimeRange = (value: string): { start: number; end: number } | null => {
	if (!value.trim()) return null;
	const range = value.split(/\s*[-–]\s*/);
	const start = parseClockTime(range[0] ?? "");
	if (start === null) return null;

	const parsedEnd = range.length > 1 ? parseClockTime(range[1] ?? "") : null;
	const end = parsedEnd !== null && parsedEnd > start ? parsedEnd : start + HALF_HOUR_MINUTES;
	return { start, end: Math.min(end, 24 * 60) };
};

const formatClockTime = (minutes: number): string =>
	`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const CalendarView: React.FC<CalendarViewProps> = ({ plugin, tasks, dateFormat }) => {
	const [mode, setMode] = useState<CalendarMode>("week");
	const [activeDate, setActiveDate] = useState(() => new Date());
	const [rowHeight, setRowHeight] = useState(INITIAL_ROW_HEIGHT);
	const scrollRef = useRef<HTMLDivElement>(null);
	const dayColumnsRef = useRef<HTMLDivElement>(null);
	const interactionRef = useRef<CalendarInteraction | null>(null);
	const [interactionPreview, setInteractionPreview] = useState<CalendarInteractionPreview | null>(null);

	const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());
	const suppressClick = useRef(false);
	const [, refreshDisplayOptions] = useState(0);
	const settings = plugin.settings.data;
	const showOccurrences = settings.calendarShowRecurringOccurrences ?? false;
	const showCompleted = settings.calendarShowCompletedTasks ?? true;
	const setDisplayOption = (key: "calendarShowRecurringOccurrences" | "calendarShowCompletedTasks", value: boolean) => {
		settings[key] = value;
		refreshDisplayOptions((revision) => revision + 1);
		void plugin.saveSettings();
		eventEmitter.emit("SOFT_REFRESH");
	};
	const openTask = (task: taskItem, event: React.MouseEvent) => {
		if (!suppressClick.current || event.detail === 0) handleEditTask(plugin, task, EditButtonMode.Modal);
		suppressClick.current = false;
	};

	const visibleDays = mode === "day"
		? [activeDate]
		: Array.from({ length: 7 }, (_, index) =>
			addDays(startOfWeek(activeDate, { weekStartsOn: 0 }), index),
		);

	const monthDays = Array.from({ length: 42 }, (_, index) =>
		addDays(startOfWeek(startOfMonth(activeDate), { weekStartsOn: 0 }), index),
	);

	const range = mode === "month" ? monthDays : visibleDays;
	const from = format(range[0], "yyyy-MM-dd");
	const to = format(range[range.length - 1], "yyyy-MM-dd");
	const today = format(new Date(), "yyyy-MM-dd");
	const tasksByDate = useMemo(() => {
		const grouped = new Map<string, CalendarTask[]>();
		const taskDate = (task: taskItem, key: DEFAULT_TASK_CACHE_KEYS) => {
			const value = task[key];
			if (typeof value !== "number" || !Number.isFinite(value) ||
				Number.isNaN(new Date(value).getTime())) return undefined;
			const property = settings.taskProperties.find((item) => item.key === key);
			return property?.type === PropertyTypeConfig.date
				? formatDateStringAsPerSettings(value, "yyyy-MM-dd")
				: format(value, "yyyy-MM-dd");
		};
		const add = (task: taskItem, finished: boolean) => {
			const scheduled = taskDate(task, DEFAULT_TASK_CACHE_KEYS.ScheduledDate);
			const date = taskDate(task, DEFAULT_TASK_CACHE_KEYS.StartDate) ??
				scheduled ?? taskDate(task, DEFAULT_TASK_CACHE_KEYS.DueDate);
			if (!date) return;
			const rule = task[DEFAULT_TASK_CACHE_KEYS.Recurrence];
			const recurring = rule && isTaskNotePresentInTags(settings.taskNoteIdentifierTag, task.tags ?? []);
			if (finished && !showCompleted && !(recurring && showOccurrences)) return;

			const time = getTaskTimeRange(task.time ?? "");
			const append = (dateKey: string, state?: CalendarTask["state"]) => {
				if (dateKey < from || dateKey > to) return;
				const entries = grouped.get(dateKey) ?? [];
				entries.push({ task, dateKey, state, startMinutes: time?.start ?? null, endMinutes: time?.end ?? null });
				grouped.set(dateKey, entries);
			};
			if (recurring && showOccurrences) {
				const file = plugin.app.vault.getFileByPath(task.filePath);
				const frontmatter = file && plugin.app.metadataCache.getFileCache(file)?.frontmatter;
				const occurrences = calendarOccurrences({
					rule, anchor: task.recurrenceAnchor, current: date, scheduled: scheduled ?? date,
					finished, from, to, today,
					completeInstances: frontmatter?.completeInstances,
					skippedInstances: frontmatter?.skippedInstances,
				});
				for (const [day, state] of occurrences) append(day, state);
			} else {
				append(date, recurring && finished ? "completed" : undefined);
			}
		};
		tasks.Pending.forEach((task) => add(task, false));
		tasks.Completed.forEach((task) => add(task, true));
		for (const entries of grouped.values()) {
			entries.sort((a, b) => Number(a.state === "projection") - Number(b.state === "projection"));
		}
		return grouped;
	}, [tasks, settings.taskProperties, settings.taskNoteIdentifierTag, showOccurrences, showCompleted, from, to, today, plugin]);

	const navigate = (direction: -1 | 1) => {
		setActiveDate((date) => {
			if (mode === "day") return addDays(date, direction);
			if (mode === "week") return addWeeks(date, direction);
			return addMonths(date, direction);
		});
	};

	const headerDate = mode === "day"
		? format(activeDate, "EEEE, MMMM d, yyyy")
		: mode === "week"
			? `${format(startOfWeek(activeDate, { weekStartsOn: 0 }), "MMM d")} – ${format(addDays(startOfWeek(activeDate, { weekStartsOn: 0 }), 6), "MMM d, yyyy")}`
			: format(activeDate, "MMMM yyyy");

	const handleCalendarWheel = (event: React.WheelEvent<HTMLDivElement>) => {
		if (!event.ctrlKey || mode === "month") return;
		event.preventDefault();
		setRowHeight((height) => Math.min(
			MAX_ROW_HEIGHT,
			Math.max(MIN_ROW_HEIGHT, height + (event.deltaY < 0 ? 4 : -4)),
		));
	};


	const getGridPosition = (clientX: number, clientY: number) => {
		const grid = dayColumnsRef.current;
		if (!grid) return null;
		const bounds = grid.getBoundingClientRect();
		if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) {
			return null;
		}

		const dayIndex = Math.min(
			visibleDays.length - 1,
			Math.floor(((clientX - bounds.left) / bounds.width) * visibleDays.length),
		);
		const startSlot = Math.min(
			TIME_SLOTS - 1,
			Math.max(0, Math.floor((clientY - bounds.top) / rowHeight)),
		);
		return { dayIndex, startSlot };
	};

	const startInteraction = (
		event: React.PointerEvent,
		interaction: Omit<CalendarInteraction, "pointerId" | "startX" | "startY" | "anchorSlot" | "active">,
	) => {
		if (event.button !== 0 || mode === "month") return;
		event.preventDefault();
		event.stopPropagation();
		interactionRef.current = {
			...interaction,
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			anchorSlot: interaction.startSlot,
			active: interaction.kind === "select",
		};
		if (interaction.kind === "select") {
			setInteractionPreview({
				dayIndex: interaction.dayIndex,
				startSlot: interaction.startSlot,
				endSlot: interaction.startSlot + 1,
			});
		}
	};

	const persistCalendarTaskTime = async (
		task: taskItem,
		day: Date,
		startMinutes: number,
		endMinutes: number,
	) => {
		const startDate = getDateOnlyEpochFromLocalDate(day);
		const dateValue = formatDateStringAsPerSettings(startDate, dateFormat);
		const timeValue = `${formatClockTime(startMinutes)} - ${formatClockTime(endMinutes)}`;
		const updatedTask = { ...task, startDate, time: timeValue };

		eventEmitter.emit("UPDATE_TASK", { taskID: task[DEFAULT_TASK_CACHE_KEYS.ID], state: true });
		if (isTaskNotePresentInTags(plugin.settings.data.taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags] ?? [])) {
			await updateFrontmatterInMarkdownFile(plugin, updatedTask);
			try {
				await plugin.realTimeScanner.processAllUpdatedFiles(task[DEFAULT_TASK_CACHE_KEYS.FilePath], task[DEFAULT_TASK_CACHE_KEYS.ID]);
			} catch (error) {
				bugReporterManagerInsatance.addToLogs(
					217,
					String(error),
					"CalendarView.tsx/persistCalendarTaskTime",
				);
				new Notice("The calendar change was saved, but the task could not be rescanned.");
			}
			return;
		}

		updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = sanitizeStartDate(plugin.settings.data, updatedTask[DEFAULT_TASK_CACHE_KEYS.Title], dateValue);
		updatedTask[DEFAULT_TASK_CACHE_KEYS.Title] = sanitizeTime(plugin.settings.data, updatedTask[DEFAULT_TASK_CACHE_KEYS.Title], timeValue);
		await updateTaskInFile(plugin, updatedTask, task);
		try {
			await plugin.realTimeScanner.processAllUpdatedFiles(task[DEFAULT_TASK_CACHE_KEYS.FilePath], task[DEFAULT_TASK_CACHE_KEYS.ID]);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				217,
				String(error),
				"CalendarView.tsx/persistCalendarTaskTime",
			);
			new Notice("The calendar change was saved, but the task could not be rescanned.");
		}
	};

	useEffect(() => {
		const handlePointerMove = (event: PointerEvent) => {
			const interaction = interactionRef.current;
			if (!interaction || interaction.pointerId !== event.pointerId) return;
			const position = getGridPosition(event.clientX, event.clientY);

			if (interaction.kind === "resize") {
				if (!position) return;
				interaction.active ||= Math.abs(event.clientY - interaction.startY) > 3;
				const endSlot = Math.max(interaction.startSlot + 1, position.startSlot + 1);
				interaction.endSlot = Math.min(TIME_SLOTS, endSlot);
				setInteractionPreview({
					dayIndex: interaction.dayIndex,
					startSlot: interaction.startSlot,
					endSlot: interaction.endSlot,
				});
				return;
			}

			if (interaction.kind === "move") {
				interaction.active ||= Math.hypot(
					event.clientX - interaction.startX,
					event.clientY - interaction.startY,
				) > 5;
				if (!interaction.active || !position) return;
				interaction.dayIndex = position.dayIndex;
				interaction.startSlot = position.startSlot;
				interaction.endSlot = position.startSlot + 1;
				setInteractionPreview({
					dayIndex: interaction.dayIndex,
					startSlot: interaction.startSlot,
					endSlot: interaction.endSlot,
				});
				return;
			}

			if (!position) return;
			interaction.active ||= Math.hypot(
				event.clientX - interaction.startX,
				event.clientY - interaction.startY,
			) > 3;
			interaction.dayIndex = position.dayIndex;
			interaction.startSlot = Math.min(interaction.anchorSlot, position.startSlot);
			interaction.endSlot = Math.min(
				TIME_SLOTS,
				Math.max(interaction.anchorSlot, position.startSlot) + 1,
			);
			setInteractionPreview({
				dayIndex: interaction.dayIndex,
				startSlot: interaction.startSlot,
				endSlot: interaction.endSlot,
			});
		};

		const handlePointerUp = (event: PointerEvent) => {
			const interaction = interactionRef.current;
			if (!interaction || interaction.pointerId !== event.pointerId) return;
			const position = getGridPosition(event.clientX, event.clientY);
			interactionRef.current = null;
			setInteractionPreview(null);

			if (interaction.kind === "select") {
				if (!interaction.active || !position) return;
				const selectedDay = visibleDays[interaction.dayIndex];
				const startMinutes = interaction.startSlot * HALF_HOUR_MINUTES;
				const endMinutes = Math.max(interaction.startSlot + 1, interaction.endSlot) * HALF_HOUR_MINUTES;
				const initialTask: taskItem = {
					...EMPTY_TASK_ITEM,
					body: [],
					tags: [],
					frontmatterTags: [],
					startDate: getDateOnlyEpochFromLocalDate(selectedDay),
					time: `${formatClockTime(startMinutes)} - ${formatClockTime(endMinutes)}`,
				};
				openAddNewTaskModal(plugin, undefined, initialTask);
				return;
			}

			if (interaction.active) suppressClick.current = true;
			if (!interaction.task || !position || !interaction.active) return;
			const selectedDay = visibleDays[interaction.kind === "resize" ? interaction.dayIndex : position.dayIndex];
			const startSlot = interaction.kind === "resize"
				? interaction.startSlot
				: position.startSlot;
			const endSlot = interaction.kind === "resize"
				? interaction.endSlot
				: startSlot + 1;
			void persistCalendarTaskTime(
				interaction.task,
				selectedDay,
				startSlot * HALF_HOUR_MINUTES,
				Math.min(TIME_SLOTS, endSlot) * HALF_HOUR_MINUTES,
			).catch((error: unknown) => {
				bugReporterManagerInsatance.addToLogs(
					217,
					String(error),
					"CalendarView.tsx/handlePointerUp",
				);
				new Notice("Unable to save the calendar task change.");
			});
		};

		const handlePointerCancel = (event: PointerEvent) => {
			if (interactionRef.current?.pointerId !== event.pointerId) return;
			interactionRef.current = null;
			setInteractionPreview(null);
		};

		window.addEventListener("pointermove", handlePointerMove);
		window.addEventListener("pointerup", handlePointerUp);
		window.addEventListener("pointercancel", handlePointerCancel);
		return () => {
			window.removeEventListener("pointermove", handlePointerMove);
			window.removeEventListener("pointerup", handlePointerUp);
			window.removeEventListener("pointercancel", handlePointerCancel);
		};
	}, [visibleDays, rowHeight, mode, plugin, dateFormat]);

	return (
		<div className="taskBoardCalendar" onPointerDownCapture={() => { suppressClick.current = false; }}>
			<header className="taskBoardCalendarHeader">
				<div className="taskBoardCalendarHeading">
					<CalendarDays size={20} aria-hidden="true" />
					<div>
						<h2>{headerDate}</h2>
						<span>{mode[0].toUpperCase() + mode.slice(1)} view</span>
					</div>
				</div>
				<div className="taskBoardCalendarControls">
					<button
						type="button"
						className="taskBoardCalendarIconButton"
						onClick={() => navigate(-1)}
						aria-label={`Previous ${mode}`}
					>
						<ChevronLeft size={18} />
					</button>
					<button
						type="button"
						className="taskBoardCalendarTodayButton"
						onClick={() => setActiveDate(new Date())}
					>
						Today
					</button>
					<button
						type="button"
						className="taskBoardCalendarIconButton"
						onClick={() => navigate(1)}
						aria-label={`Next ${mode}`}
					>
						<ChevronRight size={18} />
					</button>
					<div className="taskBoardCalendarModeSwitch" role="group" aria-label="Calendar view mode">
						{(["day", "week", "month"] as const).map((calendarMode) => (
							<button
								key={calendarMode}
								type="button"
								className={mode === calendarMode ? "is-active" : ""}
								onClick={() => setMode(calendarMode)}
								aria-pressed={mode === calendarMode}
							>
								{calendarMode[0].toUpperCase() + calendarMode.slice(1)}
							</button>
						))}
					</div>
				</div>
			</header>
			<div className="taskBoardCalendarDisplayOptions" role="group" aria-label="Calendar display options">
				<label>
					<input type="checkbox" checked={showOccurrences}
						onChange={(event) => setDisplayOption("calendarShowRecurringOccurrences", event.target.checked)} />
					Show recurring occurrences
				</label>
				<label>
					<input type="checkbox" checked={showCompleted}
						onChange={(event) => setDisplayOption("calendarShowCompletedTasks", event.target.checked)} />
					Show completed tasks
				</label>
			</div>

			{mode === "month" ? (
				<div className="taskBoardCalendarMonth" role="grid" aria-label={headerDate}>
					<div className="taskBoardCalendarWeekdays" role="row">
						{Array.from({ length: 7 }, (_, index) => (
							<div key={index} role="columnheader">
								{format(addDays(startOfWeek(activeDate, { weekStartsOn: 0 }), index), "EEE")}
							</div>
						))}
					</div>
					<div className="taskBoardCalendarMonthGrid">
						{monthDays.map((day) => {
							const dayTasks = tasksByDate.get(format(day, "yyyy-MM-dd")) ?? [];
							return (
								<div
									key={format(day, "yyyy-MM-dd")}
									className={`taskBoardCalendarMonthDay${isSameMonth(day, activeDate) ? "" : " is-outside-month"}${isSameDay(day, new Date()) ? " is-today" : ""}`}
									role="gridcell"
									aria-label={format(day, "EEEE, MMMM d, yyyy")}
								>
									<div className="taskBoardCalendarMonthDayNumber">{format(day, "d")}</div>
									<div className="taskBoardCalendarMonthTasks">
										{(expandedDays.has(format(day, "yyyy-MM-dd")) ? dayTasks : dayTasks.slice(0, 3)).map((entry, index) => (
											<TaskCard key={`${entry.task.id}-${index}`} entry={entry} variant="month" onOpen={(event) => openTask(entry.task, event)} />
										))}
										{dayTasks.length > 3 && (
											<button type="button" className="taskBoardCalendarMoreTasks"
												aria-expanded={expandedDays.has(format(day, "yyyy-MM-dd"))}
												onClick={() => {
													const key = format(day, "yyyy-MM-dd");
													setExpandedDays((previous) => {
														const next = new Set(previous);
														if (next.has(key)) next.delete(key);
														else next.add(key);
														return next;
													});
												}}>
												{expandedDays.has(format(day, "yyyy-MM-dd")) ? "Show less" : `+${dayTasks.length - 3} more`}
											</button>
										)}
									</div>
								</div>
							);
						})}
					</div>
				</div>
			) : (
				<div
					className="taskBoardCalendarTimeScroll"
					ref={scrollRef}
					onWheel={handleCalendarWheel}
					aria-label="Hold Ctrl and scroll to zoom the time grid"
				>
					<div className="taskBoardCalendarTimeView" style={{ minWidth: mode === "week" ? 7 * 170 + 56 : 420 }}>
						<div
							className="taskBoardCalendarDayHeaders"
							style={{ gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0, 1fr))` }}
						>
							<div className="taskBoardCalendarTimeGutter" />
							{visibleDays.map((day) => (
								<div
									key={format(day, "yyyy-MM-dd")}
									className={`taskBoardCalendarDayHeader${isSameDay(day, new Date()) ? " is-today" : ""}`}
								>
									<span>{format(day, "EEE")}</span>
									<strong>{format(day, "d")}</strong>
								</div>
							))}
						</div>
						<div
							className="taskBoardCalendarAllDayRow"
							style={{ gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0, 1fr))` }}
						>
							<div className="taskBoardCalendarAllDayLabel">All day</div>
							{visibleDays.map((day) => {
								const dateTasks = tasksByDate.get(format(day, "yyyy-MM-dd")) ?? [];
								const allDayTasks = dateTasks.filter((calendarTask) => calendarTask.startMinutes === null);
								return (
									<div className="taskBoardCalendarAllDayCell" key={format(day, "yyyy-MM-dd")}>
										{allDayTasks.map((entry, index) => (
											<TaskCard key={`${entry.task.id}-${index}`} entry={entry} variant="allDay"
												onOpen={(event) => openTask(entry.task, event)}
												onMove={entry.state === "projection" || entry.state === "completed" ? undefined : (event) => startInteraction(event, {
													kind: "move",
													dayIndex: visibleDays.indexOf(day),
													startSlot: 0,
													endSlot: 1,
													task: entry.task,
												})}
											/>
										))}
									</div>
								);
							})}
						</div>
						<div className="taskBoardCalendarTimeGrid">
							<div className="taskBoardCalendarTimeLabels">
								{Array.from({ length: TIME_SLOTS }, (_, slot) => (
									<div
										key={slot}
										className="taskBoardCalendarTimeLabel"
										style={{ height: rowHeight }}
									>
										{slot % 2 === 0 ? `${String(slot / 2).padStart(2, "0")}:00` : ""}
									</div>
								))}
							</div>
							<div
								className="taskBoardCalendarDayColumns"
								ref={dayColumnsRef}
								style={{ gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))` }}
								onPointerDown={(event) => {
									if ((event.target as HTMLElement).closest(".taskBoardCalendarTimedTask")) return;
									const position = getGridPosition(event.clientX, event.clientY);
									if (!position) return;
									startInteraction(event, {
										kind: "select",
										dayIndex: position.dayIndex,
										startSlot: position.startSlot,
										endSlot: position.startSlot + 1,
									});
								}}
							>
								{visibleDays.map((day) => {
									const dateTasks = tasksByDate.get(format(day, "yyyy-MM-dd")) ?? [];
									const timedTasks = dateTasks.filter(
										(calendarTask) => calendarTask.startMinutes !== null,
									);
									return (
										<div className="taskBoardCalendarDayColumn" key={format(day, "yyyy-MM-dd")}>
											<div
												className="taskBoardCalendarHourLines"
												style={{
													height: rowHeight * TIME_SLOTS,
													backgroundSize: `100% ${rowHeight}px`,
												}}
											/>
											{layoutTimedCards(timedTasks).map(({ entry, lane, lanes }, index) => (
												<TaskCard key={`${entry.task.id}-${index}`} entry={entry} variant="timed" rowHeight={rowHeight} lane={lane} lanes={lanes}
													onOpen={(event) => openTask(entry.task, event)}
													onResize={entry.state === "projection" || entry.state === "completed" ? undefined : (event, startSlot, endSlot) =>
														startInteraction(event, {
															kind: "resize",
															dayIndex: visibleDays.indexOf(day),
															startSlot, endSlot,
															task: entry.task,
														})}
												/>
											))}
											{interactionPreview && interactionPreview.dayIndex === visibleDays.findIndex(
												(visibleDay) => format(visibleDay, "yyyy-MM-dd") === format(day, "yyyy-MM-dd"),
											) && (
												<div
													className="taskBoardCalendarInteractionPreview"
													style={{
														top: interactionPreview.startSlot * rowHeight,
														height: Math.max(1, interactionPreview.endSlot - interactionPreview.startSlot) * rowHeight,
													}}
												/>
											)}
										</div>
									);
								})}
							</div>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};

export default CalendarView;
