import { CALENDAR_FEEDS_CHANGED } from "../../../services/external_calendar/CalendarFeeds.js";
import { eventNoteKey, readEventNoteLink } from "../../../services/google_calendar/GoogleEventNoteData.js";
import { googleEventsByDay, movedGoogleSchedule, type GoogleDayEntry } from "../../../services/google_calendar/CalendarEventLayout.js";
import { canEditEvent, canWrite } from "../../../services/google_calendar/GoogleCalendarApi.js";
import { GOOGLE_CALENDAR_CHANGED, GOOGLE_CALENDAR_STATUS_CHANGED, googleErrorMessage, type CalendarEntry } from "../../../services/google_calendar/GoogleCalendarService.js";
import { GoogleEventModal } from "../../../services/google_calendar/GoogleEventModal.js";
import type { CalendarCardType } from "./CalendarCardTooltip.js";
import { GoogleEventCard } from "./GoogleEventCard.js";
import { universalDateKey, occurrenceDateValue } from "../../../core/managers/Recurrence/Instances.js";
import { showTaskContextMenu } from "../../menus/TaskContextMenu.js";
import { getTaskCardFooterProperties, renderTaskCardFooter } from "../../components/task_card/TaskCardFooter.js";
import { assignedTimeByDay } from "./AssignedTime.js";
import { actualTimeByDay } from "./ActualTime.js";
import { calendarDurationFields, defaultDuration, formatClockTime, getDurationDateKey } from "../../../utils/TimeEstimate.js";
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
import { CalendarDays, ChevronLeft, ChevronRight, EllipsisVertical, Plus, X } from "lucide-react";
import TaskCard, { ACTUAL_CARD_MIN_HEIGHT, PROPERTY_CARD_MIN_HEIGHT, TIMED_CARD_MIN_HEIGHT, HALF_HOUR_MINUTES, layoutTimedCards, type CalendarTask } from "./TaskCard.js";
import { handleEditTask } from "../../../utils/UserTaskEvents.js";
import { Menu, Notice } from "obsidian";
import type TaskBoard from "../../../../main.js";
import { bugReporterManagerInsatance } from "../../../core/managers/BugReporter.js";
import { taskJsonMerged, taskItem } from "../../../interfaces/TaskItem.js";
import { eventEmitter } from "../../../services/EventEmitter.js";
import { runCalendarRangeAction } from "./RangeAction.js";
import {
	formatDateStringAsPerSettings,
	getDateOnlyEpochFromLocalDate,
} from "../../../utils/DateTimeCalculations.js";
import { sanitizeStartDate, sanitizeTaskProperty, sanitizeTime } from "../../../utils/task_line/TaskContentFormatter.js";
import { updateTaskInFile } from "../../../utils/task_line/TaskLineUtils.js";
import { isTaskNotePresentInTags, saveTaskInstance, updateFrontmatterInMarkdownFile } from "../../../utils/task_note/TaskNoteUtils.js";
import {
	DEFAULT_TASK_CACHE_KEYS,
	EditButtonMode,
} from "../../../interfaces/Enums.js";


type DayEntry = CalendarTask | GoogleDayEntry;

const entryKey = (entry: DayEntry, index: number) => "google" in entry
	? JSON.stringify([entry.google.calendar.id, entry.google.event.id])
	: `${entry.task.id}-${index}`;

type CalendarMode = "day" | "week" | "month";

interface CalendarViewProps {
	plugin: TaskBoard;
	tasks: taskJsonMerged;
	dateFormat: string;
	showHeaderControls: boolean;
	propertiesVisibleInUI?: string[];
	compactDay?: boolean;
	searchReset?: number;
}

type CalendarInteractionKind = "select" | "move" | "resize" | "google-date";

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
	google?: { entry: CalendarEntry; sourceDay: string };
	moveDuration?: number;
	moveStart?: number;
	grabOffset?: number;
	resizeStart?: number;
}

interface CalendarInteractionPreview {
	dayIndex: number;
	startSlot: number;
	endSlot: number;
}

const INITIAL_ROW_HEIGHT = 48;
const MIN_ROW_HEIGHT = 24;
const MAX_ROW_HEIGHT = 120;
const TIME_GUTTER_WIDTH = 30;
const TIME_SLOTS = 24 * 2;

const CalendarView: React.FC<CalendarViewProps> = ({ plugin, tasks, dateFormat, showHeaderControls, propertiesVisibleInUI, compactDay = false, searchReset }) => {
	const [selectedMode, setMode] = useState<CalendarMode>("week");
	const mode = compactDay ? "day" : selectedMode;
	const [selectedDate, setActiveDate] = useState<Date | null>(() => compactDay ? null : new Date());
	const [rowHeight, setRowHeight] = useState(INITIAL_ROW_HEIGHT);
	const [now, setNow] = useState(() => new Date());
	const todayYear = now.getFullYear();
	const todayMonth = now.getMonth();
	const todayDate = now.getDate();
	const activeDate = useMemo(() => selectedDate ?? new Date(todayYear, todayMonth, todayDate),
		[selectedDate, todayYear, todayMonth, todayDate]);
	const calendarRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const zoomScrollLeft = useRef<number>();
	const [todayScrollRequest, setTodayScrollRequest] = useState(0);
	useEffect(() => {
		const scroll = scrollRef.current;
		const marker = scroll?.querySelector(".taskBoardCalendarCurrentTimeLine.is-today");
		if (mode === "month" || !scroll || !marker) return;
		const viewport = scroll.getBoundingClientRect();
		const offset = marker.getBoundingClientRect().top - viewport.top;
		scroll.scrollTop += offset - scroll.clientHeight / 2;
		const column = marker.parentElement?.getBoundingClientRect();
		if (!column || mode !== "week") return;
		const left = viewport.left + scroll.clientLeft + TIME_GUTTER_WIDTH;
		const right = viewport.left + scroll.clientLeft + scroll.clientWidth;
		if (column.left < left || column.width > right - left) scroll.scrollLeft += column.left - left;
		else if (column.right > right) scroll.scrollLeft += column.right - right;
	}, [mode, todayScrollRequest]);
	const dayColumnsRef = useRef<HTMLDivElement>(null);
	const interactionRef = useRef<CalendarInteraction | null>(null);
	const [interactionPreview, setInteractionPreview] = useState<CalendarInteractionPreview | null>(null);
	const [googleDropDay, setGoogleDropDay] = useState<string>();
	const [selectedSlot, setSelectedSlot] = useState<{ dateKey: string; slot: number } | null>(null);
	const slotButtonRef = useRef<HTMLButtonElement>(null);
	const dismissedSlotPointer = useRef<PointerEvent>();
	useEffect(() => {
		const button = slotButtonRef.current;
		if (!selectedSlot || !button) return;
		const doc = button.ownerDocument;
		const outside = (event: PointerEvent) => {
			if (event.composedPath().includes(button)) return;
			dismissedSlotPointer.current = event;
			setSelectedSlot(null);
		};
		doc.addEventListener("pointerdown", outside, true);
		return () => doc.removeEventListener("pointerdown", outside, true);
	}, [selectedSlot]);

	// Align updates to the minute and refresh on return from a suspended window.
	useEffect(() => {
		const doc = calendarRef.current?.ownerDocument;
		const host = doc?.defaultView;
		if (!doc || !host) return;
		let timer: number;
		const update = () => {
			host.clearTimeout(timer);
			const current = new Date();
			setNow(current);
			timer = host.setTimeout(update, 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds()));
		};
		const onVisibilityChange = () => {
			if (!doc.hidden) update();
		};
		update();
		host.addEventListener("focus", update);
		doc.addEventListener("visibilitychange", onVisibilityChange);
		return () => {
			host.clearTimeout(timer);
			host.removeEventListener("focus", update);
			doc.removeEventListener("visibilitychange", onVisibilityChange);
		};
	}, []);

	const [expandedDays, setExpandedDays] = useState<Set<string>>(() => new Set());
	const suppressClick = useRef(false);
	const [drawerDay, setDrawerDay] = useState<string | null>(null);
	React.useLayoutEffect(() => {
		setExpandedDays(new Set());
		setDrawerDay(null);
		setSelectedSlot(null);
	}, [searchReset]);
	const drawerOpener = useRef<HTMLButtonElement | null>(null);
	const drawerClose = useRef<HTMLButtonElement>(null);
	const closeDrawer = () => {
		setDrawerDay(null);
		drawerOpener.current?.focus();
	};
	useEffect(() => {
		if (drawerDay) drawerClose.current?.focus({ preventScroll: true });
	}, [drawerDay]);
	const [, refreshDisplayOptions] = useState(0);
	const settings = plugin.settings.data;
	const showOccurrences = settings.calendarView.calendarShowRecurringOccurrences ?? false;
	const showCompleted = settings.calendarView.calendarShowCompletedTasks ?? true;
	const timeDisplay = settings.calendarView.calendarTimeDisplay ?? "assigned";
	const showActual = mode !== "month" && (timeDisplay === "both" || timeDisplay === "actual");
	const showAssigned = !showActual || timeDisplay === "both";
	useEffect(() => { setSelectedSlot(null); }, [activeDate, mode, showAssigned]);
	useEffect(() => {
		const refresh = () => refreshDisplayOptions((revision) => revision + 1);
		eventEmitter.on("CALENDAR_DISPLAY_CHANGED", refresh);
		return () => { eventEmitter.off("CALENDAR_DISPLAY_CHANGED", refresh); };
	}, []);
	const setTimeDisplay = (value: string) => {
		if (value !== "assigned" && value !== "actual" && value !== "both") return;
		settings.calendarView.calendarTimeDisplay = value;
		eventEmitter.emit("CALENDAR_DISPLAY_CHANGED");
		void plugin.saveSettings();
	};
	const setDisplayOption = (key: "calendarShowRecurringOccurrences" | "calendarShowCompletedTasks" | "calendarShowAllDayRow", value: boolean) => {
		settings.calendarView[key] = value;
		eventEmitter.emit("CALENDAR_DISPLAY_CHANGED");
		void plugin.saveSettings();
		eventEmitter.emit("SOFT_REFRESH");
	};
	const openTask = (task: taskItem, event: React.MouseEvent) => {
		if (!suppressClick.current || event.detail === 0) handleEditTask(plugin, task, EditButtonMode.Modal);
		suppressClick.current = false;
	};

	const visibleDays = useMemo(() => mode === "day"
		? [activeDate]
		: Array.from({ length: 7 }, (_, index) =>
			addDays(startOfWeek(activeDate, { weekStartsOn: 0 }), index),
		), [mode, activeDate]);

	const monthDays = Array.from({ length: 42 }, (_, index) =>
		addDays(startOfWeek(startOfMonth(activeDate), { weekStartsOn: 0 }), index),
	);

	const range = mode === "month" ? monthDays : visibleDays;
	const from = format(range[0], "yyyy-MM-dd");
	const to = format(range[range.length - 1], "yyyy-MM-dd");
	const google = plugin.googleCalendar;
	const [googleRevision, setGoogleRevision] = useState(0);
	const [, renderGoogleStatus] = useState(0);
	const [googleRange, setGoogleRange] = useState<{ from: string; to: string; events: CalendarEntry[]; error?: string }>();
	useEffect(() => {
		const update = () => setGoogleRevision(revision => revision + 1);
		const updateStatus = () => renderGoogleStatus(revision => revision + 1);
		eventEmitter.on(GOOGLE_CALENDAR_CHANGED, update);
		eventEmitter.on(GOOGLE_CALENDAR_STATUS_CHANGED, updateStatus);
		return () => {
			eventEmitter.off(GOOGLE_CALENDAR_CHANGED, update);
			eventEmitter.off(GOOGLE_CALENDAR_STATUS_CHANGED, updateStatus);
		};
	}, []);
	useEffect(() => showAssigned ? google?.watchEventRange(new Date(`${from}T00:00:00`), addDays(new Date(`${to}T00:00:00`), 1)) : undefined,
		[google, from, to, showAssigned]);
	useEffect(() => {
		if (!showAssigned || !google?.ready) { setGoogleRange(undefined); return; }
		let active = true;
		void google.events(new Date(`${from}T00:00:00`), addDays(new Date(`${to}T00:00:00`), 1))
			.then(result => {
				if (active) setGoogleRange({ from, to, ...result });
			}, error => {
				if (active) setGoogleRange({ from, to, events: [], error: googleErrorMessage(error) });
			});
		return () => { active = false; };
	}, [google, from, to, googleRevision, showAssigned]);
	const googleByDate = useMemo(() => {
		if (!showAssigned || !google?.ready || googleRange?.from !== from || googleRange.to !== to) return new Map<string, GoogleDayEntry[]>();
		const represented = new Set<string>();
		for (const task of [...tasks.Pending, ...tasks.Completed]) {
			const link = readEventNoteLink(task.googleCalendarEvent);
			if (link?.accountId === google.accountId && link)
				represented.add(eventNoteKey(link.calendarId, link.eventId));
		}
		return googleEventsByDay(googleRange.events.filter(({ calendar, event }) =>
			!represented.has(eventNoteKey(calendar.id, event.id))), from, to);
	}, [google, googleRange, from, to, googleRevision, tasks, showAssigned]);
	const [feedRevision, setFeedRevision] = useState(0);
	useEffect(() => {
		const update = () => setFeedRevision(revision => revision + 1);
		eventEmitter.on(CALENDAR_FEEDS_CHANGED, update);
		return () => { eventEmitter.off(CALENDAR_FEEDS_CHANGED, update); };
	}, []);
	const feedsByDate = useMemo(() => {
		const start = new Date(`${from}T00:00:00`);
		const end = addDays(new Date(`${to}T00:00:00`), 1);
		return googleEventsByDay(showAssigned ? plugin.calendarFeeds.events(start, end) : [], from, to);
	}, [plugin, feedRevision, googleRevision, from, to, showAssigned]);
	const today = format(now, "yyyy-MM-dd");
	const currentMinute = now.getHours() * 60 + now.getMinutes();
	const currentTimeTop = currentMinute / HALF_HOUR_MINUTES * rowHeight;
	const currentTimeLabel = `Current time: ${formatClockTime(currentMinute)}`;
	const tasksByDate = useMemo(() => assignedTimeByDay(plugin, tasks, from, to, today),
		[tasks, settings.timeEstimateProperty, settings.universalDate, settings.taskProperties, settings.taskNoteIdentifierTag, showOccurrences, showCompleted, from, to, today, plugin, googleRevision]);

	const splitTime = showAssigned && showActual;
	const showAllDayRow = showAssigned && settings.calendarView.calendarShowAllDayRow;

	const sessionsByDate = useMemo(() => showActual
		? actualTimeByDay(showCompleted ? [...tasks.Pending, ...tasks.Completed] : tasks.Pending, visibleDays, now)
		: new Map<string, CalendarTask[]>(), [showActual, showCompleted, tasks, visibleDays, now]);

	const entriesForDay = (key: string): DayEntry[] => showAssigned ? [
		...(tasksByDate.get(key) ?? []),
		...(googleByDate.get(key) ?? []),
		...(feedsByDate.get(key) ?? []),
	] : [];
	const allDayByDate = (key: string) => entriesForDay(key).filter(entry => entry.startMinutes === null);
	const drawerVisible = showAssigned && drawerDay !== null && visibleDays.some((day) => format(day, "yyyy-MM-dd") === drawerDay);
	const openDrawer = (event: React.MouseEvent<HTMLButtonElement>, key: string) => {
		drawerOpener.current = event.currentTarget;
		setDrawerDay(key);
	};

	const navigate = (direction: -1 | 1) => {
		setDrawerDay(null);
		setActiveDate((current) => {
			const date = current ?? now;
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

	React.useLayoutEffect(() => {
		if (scrollRef.current && zoomScrollLeft.current !== undefined) scrollRef.current.scrollLeft = zoomScrollLeft.current;
	}, [rowHeight]);
	useEffect(() => {
		const scroll = scrollRef.current;
		const host = scroll?.ownerDocument.defaultView;
		if (!scroll || !host || mode === "month") return;
		let frame: number | undefined;
		const zoom = (event: WheelEvent) => {
			if (!event.ctrlKey) return;
			event.preventDefault();
			event.stopPropagation();
			// Hold the horizontal position through the resize and any trackpad inertia.
			zoomScrollLeft.current ??= scroll.scrollLeft;
			if (frame !== undefined) host.cancelAnimationFrame(frame);
			frame = host.requestAnimationFrame(() => {
				if (zoomScrollLeft.current !== undefined) scroll.scrollLeft = zoomScrollLeft.current;
				zoomScrollLeft.current = undefined;
				frame = undefined;
			});
			if (event.deltaY) setRowHeight(height => Math.min(MAX_ROW_HEIGHT, Math.max(MIN_ROW_HEIGHT,
				height + (event.deltaY < 0 ? 4 : -4))));
		};
		scroll.addEventListener("wheel", zoom, { capture: true, passive: false });
		return () => {
			scroll.removeEventListener("wheel", zoom, true);
			if (frame !== undefined) host.cancelAnimationFrame(frame);
			zoomScrollLeft.current = undefined;
		};
	}, [mode]);


	const getGridPosition = (clientX: number, clientY: number) => {
		const grid = dayColumnsRef.current;
		if (!grid) return null;
		const bounds = grid.getBoundingClientRect();
		const target = grid.ownerDocument.elementFromPoint(clientX, clientY);
		if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom ||
			!grid.contains(target) || !target?.closest(".taskBoardCalendarAssignedLane")) {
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
		if (event.button !== 0 || (mode === "month" && interaction.kind !== "google-date")) return;
		event.preventDefault();
		event.stopPropagation();
		setSelectedSlot(null);
		interactionRef.current = {
			...interaction,
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			anchorSlot: interaction.startSlot,
			active: false,
		};
		if (interaction.kind === "select") {
			setInteractionPreview({
				dayIndex: interaction.dayIndex,
				startSlot: interaction.startSlot,
				endSlot: interaction.startSlot + 1,
			});
		}
	};

	const canReschedule = (entry: CalendarTask) => entry.state !== "completed" && entry.state !== "cancelled" && entry.state !== "skipped";
	const footerProperties = useMemo(() => {
		const entries = new Map<taskItem, ReturnType<typeof getTaskCardFooterProperties>>();
		if (!showAssigned || mode === "month" || !propertiesVisibleInUI?.length) return entries;
		for (const day of tasksByDate.values()) for (const entry of day) {
			if (entry.startMinutes !== null && entry.state !== "projection" && entry.state !== "completed" && !entries.has(entry.task)) {
				entries.set(entry.task, getTaskCardFooterProperties(entry.task, settings, propertiesVisibleInUI));
			}
		}
		return entries;
	}, [mode, showAssigned, propertiesVisibleInUI, tasksByDate, settings]);
	const beginMove = (event: React.PointerEvent, entry: CalendarTask, dayIndex: number) => {
		const start = entry.startMinutes;
		const grid = dayColumnsRef.current;
		const pointerMinutes = grid ? (event.clientY - grid.getBoundingClientRect().top) / rowHeight * HALF_HOUR_MINUTES : 0;
		startInteraction(event, {
			kind: "move", dayIndex, startSlot: 0, endSlot: 1, task: entry.task,
			moveDuration: start === null ? Math.min(defaultDuration(settings), 1440) : (entry.endMinutes ?? start + HALF_HOUR_MINUTES) - start,
			moveStart: start ?? undefined,
			grabOffset: start === null ? 0 : pointerMinutes - start,
		});
	};
	const googleMoveHandlers = (entry: GoogleDayEntry, day: string, dayIndex = 0) => ({
		onMove: canEditEvent(entry.google.calendar, entry.google.event) ? (event: React.PointerEvent) => {
			const start = entry.startMinutes;
			const timed = mode !== "month" && start !== null;
			const top = dayColumnsRef.current?.getBoundingClientRect().top ?? 0;
			startInteraction(event, {
				kind: timed ? "move" : "google-date", dayIndex, startSlot: 0, endSlot: 1,
				google: { entry: entry.google, sourceDay: day },
				moveStart: timed ? start : undefined,
				moveDuration: timed ? (entry.endMinutes ?? start + HALF_HOUR_MINUTES) - start : undefined,
				grabOffset: timed ? (event.clientY - top) / rowHeight * HALF_HOUR_MINUTES - start : undefined,
			});
		} : undefined,
		suppressOpen: (event: React.MouseEvent) => {
			const suppressed = suppressClick.current && event.detail !== 0;
			suppressClick.current = false;
			return suppressed;
		},
	});
	const googleDropTarget = (day: string) => showAssigned ? ({
		"data-google-drop-day": day,
		"data-google-drop-highlight": googleDropDay === day ? "true" : undefined,
	}) : {};
	const cardTypes = (entry: CalendarTask): CalendarCardType[] => {
		const isTaskNote = isTaskNotePresentInTags(settings.taskNoteIdentifierTag, entry.task.tags ?? []);
		const isGoogleEvent = entry.googleEventNote || Boolean(entry.task.googleCalendarEvent);
		if (isGoogleEvent) return isTaskNote ? ["Task note", "Google event"] : ["Google event"];
		return [isTaskNote ? "Task note" : "Inline task"];
	};
	const startFocusAction = (entry: CalendarTask) => {
		const sessions = plugin.pomodoroSessions;
		const { filePath, tags } = entry.task;
		if (!sessions || entry.state === "projection" || !canReschedule(entry) || !isTaskNotePresentInTags(settings.taskNoteIdentifierTag, tags ?? [])) return;
		return async () => {
			if (await sessions.startTask(filePath)) await plugin.openPomodoro(filePath);
		};
	};
	const renderAllDayCard = (entry: DayEntry, index: number, dayIndex: number) => "google" in entry ? (
		<GoogleEventCard key={entryKey(entry, index)} plugin={plugin} entry={entry} day={format(visibleDays[dayIndex], "yyyy-MM-dd")} variant="allDay"
			{...googleMoveHandlers(entry, format(visibleDays[dayIndex], "yyyy-MM-dd"), dayIndex)} />
	) : (
		<TaskCard key={`${entry.task.id}-${index}`} entry={entry} types={cardTypes(entry)} variant="allDay"
			onOpen={(event) => openTask(entry.task, event)}
			onStartFocus={startFocusAction(entry)}
			onContextMenu={event => showTaskContextMenu(plugin, entry.task, event)}
			onMove={canReschedule(entry) ? (event) => beginMove(event, entry, dayIndex) : undefined}
		/>
	);

	const persistCalendarTaskTime = async (
		task: taskItem,
		day: Date,
		startMinutes: number,
		endMinutes: number,
		resizing: boolean,
	) => {
		const startDate = getDateOnlyEpochFromLocalDate(day);
		const dateValue = formatDateStringAsPerSettings(startDate, dateFormat);
		const timeValue = `${formatClockTime(startMinutes)} - ${formatClockTime(endMinutes)}`;
		const durationFields = calendarDurationFields(settings, day, startMinutes, resizing || task.recurrenceInstance ? endMinutes - startMinutes : undefined);
		if (task.recurrenceInstance) {
			const key = universalDateKey(settings);
			await saveTaskInstance(plugin, task, durationFields ?? {
				[key]: occurrenceDateValue(settings, format(day, "yyyy-MM-dd"), task[key]),
				time: timeValue,
			});
			return;
		}
		const linkedKey = google?.hasLink(task) && !task.recurrence ? universalDateKey(settings) : undefined;
		const linkedFields = linkedKey ? {
			[linkedKey]: occurrenceDateValue(settings, format(day, "yyyy-MM-dd"), task[linkedKey]),
			[DEFAULT_TASK_CACHE_KEYS.Time]: timeValue,
		} : undefined;
		const fields = durationFields ?? linkedFields;
		const updatedTask = { ...task, ...(fields ?? { startDate, time: timeValue }) };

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

		if (fields) {
			for (const [key, value] of Object.entries(fields)) {
				updatedTask.title = key === DEFAULT_TASK_CACHE_KEYS.Time
					? sanitizeTime(settings, updatedTask.title, typeof value === "string" ? value : "")
					: sanitizeTaskProperty(settings, updatedTask.title, key, value);
			}
		} else {
			updatedTask.title = sanitizeStartDate(settings, updatedTask.title, dateValue);
			updatedTask.title = sanitizeTime(settings, updatedTask.title, timeValue);
		}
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

	function openCalendarMenu(button: HTMLButtonElement) {
		const menu = new Menu();
		menu.addItem(item => item.setTitle("Show recurring occurrences").setChecked(showOccurrences)
			.onClick(() => setDisplayOption("calendarShowRecurringOccurrences", !showOccurrences)));
		menu.addItem(item => item.setTitle("Show completed tasks").setChecked(showCompleted)
			.onClick(() => setDisplayOption("calendarShowCompletedTasks", !showCompleted)));
		if (google?.ready) {
			if (google.calendars.some(canWrite)) menu.addItem(item => item.setTitle("New Google event").setIcon("calendar-plus")
				.onClick(() => new GoogleEventModal(plugin, format(activeDate, "yyyy-MM-dd")).open()));
			menu.addItem(item => item.setTitle(google.eventsRefreshing ? "Refreshing Google Calendar…" : "Refresh Google Calendar")
				.setIcon("refresh-cw").setDisabled(google.eventsRefreshing).onClick(async () => {
				try {
					await google.refreshEvents();
					new Notice("Google Calendar events refreshed.");
				} catch (error) { new Notice(googleErrorMessage(error)); }
			}));
		}
		if (mode !== "month" && showAssigned) {
			menu.addItem(item => item.setTitle("Show all-day row").setChecked(showAllDayRow)
				.onClick(() => setDisplayOption("calendarShowAllDayRow", !showAllDayRow)));
		}
		if (mode !== "month") {
			menu.addItem(item => {
				const submenu = item.setTitle("Time display").setSubmenu();
				for (const [value, label] of [["assigned", "Assigned interval"], ["actual", "Actual time spent"], ["both", "Both"]] as const) {
					submenu.addItem(option => option.setTitle(label).setChecked(timeDisplay === value)
						.onClick(() => setTimeDisplay(value)));
				}
			});
		}
		const rect = button.getBoundingClientRect();
		menu.showAtPosition({ x: rect.right, y: rect.bottom }, button.ownerDocument);
	}

	useEffect(() => {
		const host = calendarRef.current?.ownerDocument.defaultView;
		if (!host) return;
		let frame = 0;
		let dragPoint: { clientX: number; clientY: number } | null = null;
		const getMoveRange = (interaction: CalendarInteraction, clientY: number) => {
			const top = dayColumnsRef.current?.getBoundingClientRect().top ?? 0;
			const duration = interaction.moveDuration ?? HALF_HOUR_MINUTES;
			const pointerMinutes = (clientY - top) / rowHeight * HALF_HOUR_MINUTES;
			const originalStart = interaction.moveStart;
			const snapped = originalStart === undefined
				? Math.floor(pointerMinutes / HALF_HOUR_MINUTES) * HALF_HOUR_MINUTES
				: originalStart + Math.round((pointerMinutes - (interaction.grabOffset ?? 0) -
					originalStart) / HALF_HOUR_MINUTES) * HALF_HOUR_MINUTES;
			const dayEnd = TIME_SLOTS * HALF_HOUR_MINUTES;
			const start = Math.max(0, Math.min(dayEnd - (interaction.google ? 1 / 60 : duration), snapped));
			return { start, end: interaction.google ? Math.min(dayEnd, start + duration) : start + duration };
		};
		const getGoogleDropDay = (x: number, y: number) => {
			const target = host.document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-google-drop-day]");
			return calendarRef.current?.contains(target ?? null) ? target?.dataset.googleDropDay : undefined;
		};
		const previewMove = (interaction: CalendarInteraction, clientX: number, clientY: number) => {
			const position = getGridPosition(clientX, clientY);
			if (!position) {
				setInteractionPreview(null);
				return;
			}
			const { start, end } = getMoveRange(interaction, clientY);
			setInteractionPreview({
				dayIndex: position.dayIndex, startSlot: start / HALF_HOUR_MINUTES, endSlot: end / HALF_HOUR_MINUTES,
			});
		};
		const scrollWhileDragging = () => {
			frame = 0;
			const scroll = scrollRef.current;
			const interaction = interactionRef.current;
			if (!scroll || !dragPoint || interaction?.kind !== "move" || !interaction.active) return;
			const { clientX, clientY } = dragPoint;
			const bounds = scroll.getBoundingClientRect();
			if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) return;
			const speed = (position: number, start: number, end: number) =>
				position < start + 36 ? -12 : position > end - 36 ? 12 : 0;
			const x = speed(clientX, bounds.left, bounds.right);
			const y = speed(clientY, bounds.top, bounds.bottom);
			const { scrollLeft, scrollTop } = scroll;
			scroll.scrollBy({ left: x, top: y, behavior: "instant" });
			if (scrollLeft !== scroll.scrollLeft || scrollTop !== scroll.scrollTop) {
				previewMove(interaction, clientX, clientY);
				frame = host.requestAnimationFrame(scrollWhileDragging);
			}
		};
		const handlePointerMove = (event: PointerEvent) => {
			const interaction = interactionRef.current;
			if (!interaction || interaction.pointerId !== event.pointerId) return;
			if (interaction.kind === "google-date") {
				interaction.active ||= Math.hypot(event.clientX - interaction.startX, event.clientY - interaction.startY) > 5;
				if (interaction.active) setGoogleDropDay(getGoogleDropDay(event.clientX, event.clientY));
				return;
			}
			const position = getGridPosition(event.clientX, event.clientY);

			if (interaction.kind === "resize") {
				if (!position) return;
				interaction.active ||= Math.abs(event.clientY - interaction.startY) > 3;
				const endSlot = Math.max(interaction.startSlot + 1, position.startSlot + 1);
				interaction.endSlot = Math.min(TIME_SLOTS, endSlot);
				setInteractionPreview({
					dayIndex: interaction.dayIndex,
					startSlot: (interaction.resizeStart ?? interaction.startSlot * HALF_HOUR_MINUTES) / HALF_HOUR_MINUTES,
					endSlot: interaction.endSlot,
				});
				return;
			}

			if (interaction.kind === "move") {
				interaction.active ||= Math.hypot(
					event.clientX - interaction.startX,
					event.clientY - interaction.startY,
				) > 5;
				if (!interaction.active) return;
				dragPoint = event;
				previewMove(interaction, event.clientX, event.clientY);
				if (!frame) frame = host.requestAnimationFrame(scrollWhileDragging);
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
			setGoogleDropDay(undefined);

			if (interaction.kind === "select") {
				if (!position) return;
				const day = visibleDays[interaction.dayIndex];
				if (!interaction.active) {
					setSelectedSlot({ dateKey: format(day, "yyyy-MM-dd"), slot: interaction.startSlot });
					return;
				}
				const start = interaction.startSlot * HALF_HOUR_MINUTES;
				const end = interaction.endSlot * HALF_HOUR_MINUTES;
				runCalendarRangeAction(plugin, { day, start, end },
					{ x: event.clientX, y: event.clientY, document: host.document },
					task => persistCalendarTaskTime(task, day, start, end, true));
				return;
			}

			if (interaction.active) suppressClick.current = true;
			if (interaction.google) {
				if (!interaction.active || !google) return;
				const { entry, sourceDay } = interaction.google;
				const dateDrop = interaction.kind === "google-date";
				const targetDay = dateDrop ? getGoogleDropDay(event.clientX, event.clientY)
					: position && format(visibleDays[position.dayIndex], "yyyy-MM-dd");
				if (!targetDay) return;
				const shift = dateDrop ? 0 : getMoveRange(interaction, event.clientY).start - (interaction.moveStart ?? 0);
				const changes = movedGoogleSchedule(entry.event, sourceDay, targetDay, shift);
				if (changes) void google.update(entry, changes).catch(error => { new Notice(googleErrorMessage(error)); });
				return;
			}
			if (!interaction.task || !position || !interaction.active) return;
			const selectedDay = visibleDays[interaction.kind === "resize" ? interaction.dayIndex : position.dayIndex];
			const { start, end } = interaction.kind === "move"
				? getMoveRange(interaction, event.clientY)
				: {
					start: interaction.resizeStart ?? interaction.startSlot * HALF_HOUR_MINUTES,
					end: Math.max(interaction.startSlot + 1, position.startSlot + 1) * HALF_HOUR_MINUTES,
				};
			void persistCalendarTaskTime(interaction.task, selectedDay, start, end, interaction.kind === "resize"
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
			setGoogleDropDay(undefined);
		};

		host.addEventListener("pointermove", handlePointerMove);
		host.addEventListener("pointerup", handlePointerUp);
		host.addEventListener("pointercancel", handlePointerCancel);
		return () => {
			host.removeEventListener("pointermove", handlePointerMove);
			host.removeEventListener("pointerup", handlePointerUp);
			host.removeEventListener("pointercancel", handlePointerCancel);
			if (frame) host.cancelAnimationFrame(frame);
		};
	}, [visibleDays, rowHeight, mode, plugin, dateFormat, settings, settings.timeEstimateProperty, settings.universalDate, showAssigned, splitTime, google]);

	return (
		<div className={`taskBoardCalendar${compactDay ? " is-compact-day" : ""}`} ref={calendarRef} onPointerDownCapture={() => { suppressClick.current = false; }}
			style={settings.calendarView.googleCalendarEventColor ? { "--task-board-google-event-color": settings.calendarView.googleCalendarEventColor } as React.CSSProperties : undefined}>
			<header className="taskBoardCalendarHeader">
				<div className="taskBoardCalendarHeading">
					<CalendarDays size={20} aria-hidden="true" />
					<div><h2>{headerDate}</h2></div>
				</div>
				<div className="taskBoardCalendarControls">
					{showHeaderControls && <>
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
						onClick={() => { setDrawerDay(null); const current = new Date(); setNow(current); setActiveDate(compactDay ? null : current); setTodayScrollRequest(request => request + 1); }}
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
					{!compactDay && <div className="taskBoardCalendarModeSwitch" role="group" aria-label="Calendar view mode">
						{(["day", "week", "month"] as const).map((calendarMode) => (
							<button
								key={calendarMode}
								type="button"
								className={mode === calendarMode ? "is-active" : ""}
								onClick={() => { if (calendarMode === "month") setDrawerDay(null); setMode(calendarMode); }}
								aria-pressed={mode === calendarMode}
							>
								{calendarMode[0].toUpperCase() + calendarMode.slice(1)}
							</button>
						))}
					</div>}
					</>}
					{showAssigned && google?.eventsRefreshing && <span className="taskBoardGoogleRefreshStatus" role="status">
						<span className="taskBoardGoogleRefreshSpinner" aria-hidden="true" /> Refreshing Google Calendar…
					</span>}
					<button type="button" className="taskBoardCalendarIconButton taskBoardCalendarViewOptionsBtn"
						onClick={event => openCalendarMenu(event.currentTarget)} aria-label="Calendar options" aria-haspopup="menu">
						<EllipsisVertical size={18} aria-hidden="true" />
					</button>
				</div>
			</header>

			{showAssigned && (google?.connectionError || (googleRange?.from === from && googleRange?.to === to && googleRange.error)) && (
				<div className="taskBoardCalendarGoogleStatus" role="status">{google?.connectionError ?? googleRange?.error}</div>
			)}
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
							const dayKey = format(day, "yyyy-MM-dd");
							const dayTasks = entriesForDay(dayKey);
							return (
								<div
									key={format(day, "yyyy-MM-dd")}
									className={`taskBoardCalendarMonthDay${isSameMonth(day, activeDate) ? "" : " is-outside-month"}${isSameDay(day, now) ? " is-today" : ""}`}
									role="gridcell"
									aria-label={format(day, "EEEE, MMMM d, yyyy")}
									{...googleDropTarget(dayKey)}
								>
									<div className="taskBoardCalendarMonthDayNumber">{format(day, "d")}</div>
									{isSameDay(day, now) && (
										<div className="taskBoardCalendarMonthTimeTrack" role="img" aria-label={currentTimeLabel}>
											<div className="taskBoardCalendarMonthTimeLine" style={{ width: `${currentMinute / 1440 * 100}%` }} />
										</div>
									)}
									<div className="taskBoardCalendarMonthTasks">
										{(expandedDays.has(format(day, "yyyy-MM-dd")) ? dayTasks : dayTasks.slice(0, 3)).map((entry, index) => "google" in entry ? (
											<GoogleEventCard key={entryKey(entry, index)} plugin={plugin} entry={entry} day={dayKey} variant="month" {...googleMoveHandlers(entry, dayKey)} />
										) : (
											<TaskCard key={`${entry.task.id}-${index}`} entry={entry} types={cardTypes(entry)} variant="month" onContextMenu={event => showTaskContextMenu(plugin, entry.task, event)} onOpen={(event) => openTask(entry.task, event)} />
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
				>
					<div className={`taskBoardCalendarDrawerAnchor${drawerVisible ? " is-open" : ""}`}>
						<aside className="taskBoardCalendarDrawer" aria-label="All-day items"
							ref={(element) => { if (element) element.inert = !drawerVisible; }}
							onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeDrawer(); } }}>
							<header>
								<div><strong>All-day items</strong>{drawerDay && <div>{format(new Date(`${drawerDay}T12:00:00`), "EEE, MMM d")}</div>}</div>
								<button type="button" ref={drawerClose} className="taskBoardCalendarIconButton"
									aria-label="Close all-day items" onClick={closeDrawer}><X size={16} /></button>
							</header>
							{drawerDay && (allDayByDate(drawerDay).length
								? allDayByDate(drawerDay).map((entry, index) => renderAllDayCard(entry, index,
									visibleDays.findIndex((day) => format(day, "yyyy-MM-dd") === drawerDay)))
								: <p>No all-day items</p>)}
						</aside>
					</div>
					<div className="taskBoardCalendarTimeGridScroll" ref={scrollRef}>
						<div className="taskBoardCalendarTimeView" style={{ minWidth: mode === "week" ? 7 * (splitTime ? 240 : 170) + TIME_GUTTER_WIDTH : compactDay ? 0 : 420 }}>
							<div
								className="taskBoardCalendarDayHeaders"
								style={{ gridTemplateColumns: `${TIME_GUTTER_WIDTH}px repeat(${visibleDays.length}, minmax(0, 1fr))` }}
							>
								<div className="taskBoardCalendarTimeGutter" />
								{visibleDays.map((day) => (
									<div
										key={format(day, "yyyy-MM-dd")}
										className={`taskBoardCalendarDayHeader${isSameDay(day, now) ? " is-today" : ""}${mode === "week" && isSameDay(day, now) ? " is-current-week-day" : ""}`}
										{...googleDropTarget(format(day, "yyyy-MM-dd"))}
									>
										<div className="taskBoardCalendarDayHeaderDate">
											{showHeaderControls && (
											<div className="taskBoardCalendarDayHeaderDateValue">
											<span>{format(day, "EEE")}</span>
											<strong>{format(day, "d")}</strong>
											</div>
											)}
											{showAssigned && !showAllDayRow && allDayByDate(format(day, "yyyy-MM-dd")).length > 0 && (
												<button type="button" className="taskBoardCalendarAllDayCount"
													aria-label={`Show ${allDayByDate(format(day, "yyyy-MM-dd")).length} all-day items for ${format(day, "MMMM d")}`}
													onClick={(event) => openDrawer(event, format(day, "yyyy-MM-dd"))}>
													{allDayByDate(format(day, "yyyy-MM-dd")).length} all-day
												</button>
											)}
										</div>
										{splitTime && <div className="taskBoardCalendarLaneLabels">
											<span>Assigned interval</span><span>Actual time spent</span>
										</div>}
									</div>
								))}
							</div>
							{showAllDayRow && <div
								className="taskBoardCalendarAllDayRow"
								style={{ gridTemplateColumns: `${TIME_GUTTER_WIDTH}px repeat(${visibleDays.length}, minmax(0, 1fr))` }}
							>
								<div className="taskBoardCalendarAllDayLabel">All day</div>
								{visibleDays.map((day, dayIndex) => {
									const key = format(day, "yyyy-MM-dd");
									const allDayTasks = allDayByDate(key);
									return (
										<div className={`taskBoardCalendarAllDayCell${mode === "week" && isSameDay(day, now) ? " is-current-week-day" : ""}`} key={key} {...googleDropTarget(key)}>
											{allDayTasks.slice(0, 2).map((entry, index) => renderAllDayCard(entry, index, dayIndex))}
											{allDayTasks.length > 2 && <button type="button"
												className="taskBoardCalendarAllDayCount" onClick={(event) => openDrawer(event, key)}>Show all</button>}
										</div>
									);
								})}
							</div>}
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
									{from <= today && today <= to && (
										<div className="taskBoardCalendarTimeLabel is-current-time" style={{ top: currentTimeTop }}>
											<span>{formatClockTime(currentMinute)}</span>
										</div>
									)}
								</div>
								<div
									className="taskBoardCalendarDayColumns"
									ref={dayColumnsRef}
									style={{ gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))` }}
									onPointerDown={(event) => {
										if (!showAssigned || dismissedSlotPointer.current === event.nativeEvent ||
											(event.target as HTMLElement).closest(".taskBoardCalendarTimedTask, .taskBoardCalendarSlotAction")) return;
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
									{visibleDays.map((day, dayIndex) => {
										const dayKey = format(day, "yyyy-MM-dd");
										const dateTasks = entriesForDay(dayKey);
										const timedTasks = dateTasks.filter(
											(calendarTask) => calendarTask.startMinutes !== null,
										);
										return (
											<div className={`taskBoardCalendarDayColumn${dayKey < today ? " is-past" : ""}${mode === "week" && isSameDay(day, now) ? " is-current-week-day" : ""}`} key={dayKey} {...googleDropTarget(dayKey)}>
												<div className="taskBoardCalendarHourLines"
													style={{ height: rowHeight * TIME_SLOTS, backgroundSize: `100% ${rowHeight}px` }}>
													{showAssigned && <div className="taskBoardCalendarAssignedLane">
														{layoutTimedCards(timedTasks, entry => !("google" in entry) && canReschedule(entry) && footerProperties.get(entry.task)?.length
															? Math.max(HALF_HOUR_MINUTES, PROPERTY_CARD_MIN_HEIGHT / rowHeight * HALF_HOUR_MINUTES)
															: Math.max(HALF_HOUR_MINUTES, TIMED_CARD_MIN_HEIGHT / rowHeight * HALF_HOUR_MINUTES)).map(({ entry, lane, lanes }, index) => "google" in entry ? (
															<GoogleEventCard key={entryKey(entry, index)} plugin={plugin} entry={entry} day={dayKey} variant="timed" rowHeight={rowHeight} lane={lane} lanes={lanes}
																{...googleMoveHandlers(entry, dayKey, dayIndex)} />
														) : (
															<TaskCard key={`${entry.task.id}-${index}`} entry={entry} types={cardTypes(entry)} variant="timed" rowHeight={rowHeight} lane={lane} lanes={lanes}
																onOpen={(event) => openTask(entry.task, event)}
																properties={propertiesVisibleInUI && canReschedule(entry) && footerProperties.get(entry.task)?.length
																	? renderTaskCardFooter({ cardLoadingAnimation: false, propertiesVisibleInUI }, footerProperties.get(entry.task) ?? [], "icons", "span")
																	: undefined}
																onStartFocus={startFocusAction(entry)}
																onContextMenu={event => showTaskContextMenu(plugin, entry.task, event)}
																onMove={canReschedule(entry) ? (event) => beginMove(event, entry, dayIndex) : undefined}
																onResize={!canReschedule(entry) ? undefined : (event, startSlot, endSlot) =>
																	startInteraction(event, {
																		kind: "resize", dayIndex, startSlot, endSlot,
																		resizeStart: entry.startMinutes ?? undefined, task: entry.task,
																	})}
															/>
														))}
														{selectedSlot?.dateKey === dayKey && (
															<button type="button" ref={slotButtonRef} className="taskBoardCalendarInteractionPreview taskBoardCalendarSlotAction"
																onPointerLeave={event => { if (event.pointerType !== "touch") setSelectedSlot(null); }}
																onKeyDown={event => { if (event.key === "Escape") setSelectedSlot(null); }}
																style={{ top: selectedSlot.slot * rowHeight, height: rowHeight }}
																aria-label={`Add to Calendar at ${formatClockTime(selectedSlot.slot * HALF_HOUR_MINUTES)}`}
																onClick={event => {
																	const { currentTarget } = event;
																	const rect = currentTarget.getBoundingClientRect();
																	const start = selectedSlot.slot * HALF_HOUR_MINUTES;
																	const end = start + HALF_HOUR_MINUTES;
																	setSelectedSlot(null);
																	runCalendarRangeAction(plugin, { day, start, end },
																		{ x: rect.left, y: rect.bottom, document: currentTarget.ownerDocument },
																		task => persistCalendarTaskTime(task, day, start, end, true));
																}}>
																<Plus size={16} aria-hidden="true" />
															</button>
														)}
														{interactionPreview?.dayIndex === dayIndex && <div
															className="taskBoardCalendarInteractionPreview"
															style={{
																top: interactionPreview.startSlot * rowHeight,
																height: Math.max(1, interactionPreview.endSlot - interactionPreview.startSlot) * rowHeight,
															}}
														/>}
													</div>}
													{showActual && <div className="taskBoardCalendarActualLane">
														{layoutTimedCards(sessionsByDate.get(dayKey) ?? [], Math.max(rowHeight, ACTUAL_CARD_MIN_HEIGHT) / rowHeight * HALF_HOUR_MINUTES).map(({ entry, lane, lanes }) => (
															<TaskCard key={`${entry.task.id}-${entry.sessionId}`} entry={entry} types={cardTypes(entry)} variant="timed" rowHeight={rowHeight} lane={lane} lanes={lanes}
																onOpen={(event) => openTask(entry.task, event)} />
														))}
													</div>}
												</div>
												{from <= today && dayKey <= today && today <= to && (
													<div className={`taskBoardCalendarCurrentTimeLine ${dayKey === today ? "is-today" : "is-past"}`}
														aria-hidden="true" style={{ top: currentTimeTop }} />
												)}
											</div>
										);
									})}
								</div>
							</div>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};

export function CalendarDayView(props: Omit<CalendarViewProps, "compactDay">) {
	return <CalendarView {...props} compactDay />;
}

export default CalendarView;
