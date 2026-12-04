import React, { useLayoutEffect, useRef, useState } from "react";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { GANTT_DAY_MS, readGanttDay, type resolveGanttDateProperties } from "../../../utils/GanttDates.js";
import { extendDayWindow, ganttDragRange, GANTT_DAY_WIDTH, initialDayWindow, zoomDayWidth, type GanttDragMode, type GanttRange } from "./TableGanttModel.js";

type Fields = ReturnType<typeof resolveGanttDateProperties>;
export type GanttRow = { key: string; kind: "group" | "summary"; label: string }
	| { key: string; kind: "task"; label: string; task: taskItem; completed: boolean };

interface Props {
	rows: GanttRow[];
	tableRef: React.RefObject<HTMLDivElement>;
	fields: Fields;
	today: number;
	disabled: boolean;
	onSchedule: (task: taskItem, range: GanttRange) => void;
	onOpenEditor: (task: taskItem) => void;
}

interface Drag {
	key: string;
	pointer: number;
	mode: GanttDragMode;
	anchor: number;
	original: GanttRange;
	range: GanttRange;
}

const utc = { timeZone: "UTC" } as const;
const monthLabel = new Intl.DateTimeFormat(undefined, { ...utc, month: "long", year: "numeric" });
const dateLabel = new Intl.DateTimeFormat(undefined, { ...utc, dateStyle: "medium" });
const formatDay = (day: number) => dateLabel.format(day * GANTT_DAY_MS);

function taskRange(task: taskItem, { start, end }: Fields): GanttRange | undefined {
	const from = start && readGanttDay(task[start.key], start.type);
	const to = end && readGanttDay(task[end.key], end.type);
	if (from === undefined && to === undefined) return undefined;
	const first = from ?? to!;
	const last = to ?? first;
	return [Math.min(first, last), Math.max(first, last)];
}

export function TableGantt({ rows, tableRef, fields, today, disabled, onSchedule, onOpenEditor }: Props) {
	const [days, setDays] = useState(() => initialDayWindow(today));
	const [width, setWidth] = useState(GANTT_DAY_WIDTH);
	const [size, setSize] = useState({ header: 48, total: 0, rows: [] as number[] });
	const [preview, setPreview] = useState<Drag | null>(null);
	const drag = useRef<Drag | null>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const pendingScroll = useRef<number | null>(null);
	const initialized = useRef(false);

	useLayoutEffect(() => {
		const table = tableRef.current;
		const scroll = scrollRef.current;
		if (!table || !scroll) return;
		const header = table.querySelector("thead");
		const bodyRows = Array.from(table.querySelectorAll("tbody > tr"));
		const measure = () => {
			const rowSizes = bodyRows.map((row) => row.getBoundingClientRect().height);
			const headerSize = header?.getBoundingClientRect().height ?? 48;
			const total = table.scrollHeight;
			setSize((current) => current.header === headerSize && current.total === total
				&& current.rows.length === rowSizes.length && current.rows.every((height, index) => height === rowSizes[index])
				? current : { header: headerSize, total, rows: rowSizes });
		};
		const observer = new ResizeObserver(measure);
		observer.observe(table);
		const grid = table.querySelector("table");
		if (grid) observer.observe(grid);
		if (header) observer.observe(header);
		for (const row of bodyRows) observer.observe(row);
		measure();
		const sync = () => {
			if (Math.abs(scroll.scrollTop - table.scrollTop) > 0.5) scroll.scrollTop = table.scrollTop;
		};
		table.addEventListener("scroll", sync, { passive: true });
		return () => {
			observer.disconnect();
			table.removeEventListener("scroll", sync);
		};
	}, [rows, tableRef]);

	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		if (!initialized.current) {
			scroll.scrollLeft = (today - days.start + 0.5) * width - scroll.clientWidth / 2;
			initialized.current = true;
		} else if (pendingScroll.current !== null) {
			scroll.scrollLeft = pendingScroll.current;
			pendingScroll.current = null;
		}
	}, [days, width, today]);

	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		const table = tableRef.current;
		if (scroll && table) scroll.scrollTop = table.scrollTop;
	}, [size, tableRef]);

	const zoom = (delta: number, x: number) => {
		const scroll = scrollRef.current;
		if (!scroll || drag.current || pendingScroll.current !== null) return;
		const next = zoomDayWidth(width, delta);
		if (next === width) return;
		pendingScroll.current = (scroll.scrollLeft + x) * next / width - x;
		setWidth(next);
	};

	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		const wheel = (event: WheelEvent) => {
			if (!event.ctrlKey) return;
			event.preventDefault();
			zoom(event.deltaY || event.deltaX, event.clientX - scroll.getBoundingClientRect().left);
		};
		scroll.addEventListener("wheel", wheel, { passive: false });
		return () => scroll.removeEventListener("wheel", wheel);
	}, [width]);

	const extend = (scroll: HTMLDivElement) => {
		if (pendingScroll.current !== null || !initialized.current) return;
		const remaining = scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft;
		if (scroll.scrollWidth <= scroll.clientWidth || (remaining > width * 2 && scroll.scrollLeft > width * 2)) return;
		const next = extendDayWindow(days, scroll.scrollLeft <= width * 2 ? "left" : "right");
		pendingScroll.current = scroll.scrollLeft + (days.start - next.start) * width;
		setDays(next);
	};

	const goToday = () => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		const next = initialDayWindow(today);
		pendingScroll.current = (today - next.start + 0.5) * width - scroll.clientWidth / 2;
		setDays(next);
	};
	const dayAt = (event: React.PointerEvent<HTMLDivElement>) => {
		const scroll = scrollRef.current;
		if (!scroll) return days.start;
		const viewportX = Math.max(0, Math.min(scroll.clientWidth - 1, event.clientX - scroll.getBoundingClientRect().left));
		return days.start + Math.min(days.count - 1, Math.floor((viewportX + scroll.scrollLeft) / width));
	};

	const startDrag = (event: React.PointerEvent<HTMLDivElement>, key: string, range?: GanttRange) => {
		if (disabled || !fields.start || !fields.end || drag.current || event.button !== 0 || !event.isPrimary) return;
		const target = event.target as HTMLElement;
		const mode = (target.closest<HTMLElement>("[data-gantt-drag]")?.dataset.ganttDrag as GanttDragMode | undefined) ?? "draw";
		const anchor = dayAt(event);
		event.currentTarget.setPointerCapture(event.pointerId);
		const next = { key, pointer: event.pointerId, mode, anchor, original: range ?? [anchor, anchor] as const, range: mode === "draw" || !range ? [anchor, anchor] as const : range };
		drag.current = next;
		setPreview(next);
	};

	const updateDrag = (event: React.PointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (!current || current.pointer !== event.pointerId) return;
		const day = dayAt(event);
		const range = ganttDragRange(current.mode, current.anchor, day, current.original);
		if (current.range[0] !== range[0] || current.range[1] !== range[1]) {
			const next = { ...current, range };
			drag.current = next;
			setPreview(next);
		}
	};

	const cancelDrag = (pointer: number) => {
		if (drag.current?.pointer !== pointer) return;
		drag.current = null;
		setPreview(null);
	};

	const endDrag = (event: React.PointerEvent<HTMLDivElement>, task: taskItem) => {
		const current = drag.current;
		if (!current || current.pointer !== event.pointerId) return;
		const day = dayAt(event);
		const range = ganttDragRange(current.mode, current.anchor, day, current.original);
		cancelDrag(event.pointerId);
		if (day !== current.anchor && (current.mode === "draw" || range.some((value, index) => value !== current.original[index]))) onSchedule(task, range);
	};

	const daysInWindow = Array.from({ length: days.count }, (_, index) => days.start + index);
	const months: { day: number; count: number; label: string }[] = [];
	for (const day of daysInWindow) {
		const label = monthLabel.format(day * GANTT_DAY_MS);
		const last = months.at(-1);
		if (last?.label === label) last.count++;
		else months.push({ day, count: 1, label });
	}
	const todayOffset = (today - days.start) * width;
	const weekOffset = (new Date(days.start * GANTT_DAY_MS).getUTCDay() + 6) % 7;
	const chartStyle = {
		width: days.count * width, minHeight: size.total,
		"--tb-gantt-day-width": `${width}px`,
		"--tb-gantt-week-offset": `${-weekOffset * width}px`,
	} as React.CSSProperties;

	return <section className="taskBoardGanttPane" aria-label="Gantt chart">
		<div className="taskBoardGanttScroller" ref={scrollRef} tabIndex={0}
			aria-label="Schedule. Ctrl and mouse wheel to zoom, Home for today."
			onKeyDown={(event) => {
				if (event.key === "Home" && !event.ctrlKey) { event.preventDefault(); goToday(); }
				else if (event.ctrlKey && ["+", "=", "-"].includes(event.key)) {
					event.preventDefault();
					zoom(event.key === "-" ? 60 : -60, event.currentTarget.clientWidth / 2);
				}
				if (event.key === "Escape" && drag.current) cancelDrag(drag.current.pointer);
			}}
			onScroll={(event) => {
				const scroll = event.currentTarget;
				const table = tableRef.current;
				if (table && Math.abs(table.scrollTop - scroll.scrollTop) > 0.5) table.scrollTop = scroll.scrollTop;
				extend(scroll);
			}}>
			<div className="taskBoardGanttCanvas" style={chartStyle}>
				{today >= days.start && today < days.start + days.count &&
					<div className="taskBoardGanttTodayLine" style={{ left: todayOffset, width }} aria-hidden="true" />}
				<header className="taskBoardGanttHeader" style={{ height: size.header }}>
					<div className="taskBoardGanttMonths">{months.map(({ day, count, label }) =>
						<div key={day} style={{ width: count * width }}><span>{label}</span></div>)}</div>
					<div className="taskBoardGanttDays">{daysInWindow.map((day) => {
						const date = new Date(day * GANTT_DAY_MS);
						return <span key={day} data-gantt-day={day} className={day === today ? "is-today" : date.getUTCDay() % 6 === 0 ? "is-weekend" : undefined}
							aria-current={day === today ? "date" : undefined} title={day === today ? `Today · ${formatDay(day)}` : formatDay(day)}>{date.getUTCDate()}</span>;
					})}</div>
				</header>
				{rows.map((row, index) => {
					const height = size.rows[index] ?? 32;
					if (row.kind !== "task") return <div key={row.key} className={`taskBoardGanttRow is-${row.kind}`} style={{ height }} aria-hidden="true" />;
					const saved = taskRange(row.task, fields);
					const active = preview?.key === row.key;
					const range = active ? preview.range : saved;
					const left = range ? Math.max(range[0], days.start) : 0;
					const right = range ? Math.min(range[1], days.start + days.count - 1) : -1;
					const caption = range && `${row.label} · ${formatDay(range[0])} – ${formatDay(range[1])}`;
					return <div key={row.key} className="taskBoardGanttRow is-task" style={{ height }} aria-label={row.label}
						onPointerDown={(event) => startDrag(event, row.key, saved)} onPointerMove={updateDrag}
						onPointerUp={(event) => endDrag(event, row.task)} onPointerCancel={(event) => cancelDrag(event.pointerId)}
						onLostPointerCapture={(event) => cancelDrag(event.pointerId)} onDoubleClick={() => onOpenEditor(row.task)}>
						{range && left <= right && <div className={`taskBoardGanttBar${active ? " is-preview" : ""}${row.completed ? " is-completed" : ""}`}
							data-gantt-drag="move" title={caption} style={{ left: (left - days.start) * width + 2, width: (right - left + 1) * width - 4 }}>
							{left === range[0] && <span className="taskBoardGanttHandle is-start" data-gantt-drag="start" />}
							<span className="taskBoardGanttBarLabel">{row.label}</span>
							{right === range[1] && <span className="taskBoardGanttHandle is-end" data-gantt-drag="end" />}
						</div>}
					</div>;
				})}
			</div>
		</div>
	</section>;
}
