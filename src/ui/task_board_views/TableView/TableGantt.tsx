import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { setIcon } from "obsidian";
import { GanttBarTooltip, useTooltipReady } from "./GanttBarTooltip.js";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { GANTT_DAY_MS, projectGanttTask, type resolveGanttDateProperties } from "../../../utils/GanttDates.js";
import { extendDayWindow, ganttDependencyPath, ganttDragRange, GANTT_DAY_WIDTH, initialDayWindow, zoomDayWidth, type GanttDragMode, type GanttRange } from "./TableGanttModel.js";

type Fields = ReturnType<typeof resolveGanttDateProperties>;
export type GanttRow = { key: string; kind: "group"; label: string }
	| { key: string; kind: "task"; label: string; task: taskItem; completed: boolean; color?: string };

interface Props {
	rows: GanttRow[];
	hoveredTask: string | null;
	onHoverTask: (key: string) => void;
	onLeaveTask: (key: string) => void;
	paneId: string;
	tableRef: React.RefObject<HTMLDivElement>;
	fields: Fields;
	today: number;
	disabled: boolean;
	onLink: (source: taskItem, target: taskItem) => void;
	onSchedule: (task: taskItem, range: GanttRange) => void;
	onOpenEditor: (task: taskItem) => void;
	onTaskMenu?: (task: taskItem, event: React.MouseEvent<HTMLElement>) => void;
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
const arrow = ({ x, y }: { x: number; y: number }) => `M ${x - 4} ${y - 3} L ${x} ${y} L ${x - 4} ${y + 3}`;
const formatDay = (day: number) => dateLabel.format(day * GANTT_DAY_MS);

export function TableGantt({ rows, paneId, tableRef, fields, today, disabled, onLink, onSchedule, onOpenEditor, onTaskMenu, hoveredTask, onHoverTask, onLeaveTask }: Props) {
	const [days, setDays] = useState(() => initialDayWindow(today));
	const [width, setWidth] = useState(GANTT_DAY_WIDTH);
	const [size, setSize] = useState({ header: 48, total: 0, rows: [] as number[] });
	const [preview, setPreview] = useState<Drag | null>(null);
	const drag = useRef<Drag | null>(null);
	const tooltipId = useId();
	const [tooltip, setTooltip] = useState<{ key: string; anchor: HTMLElement; pointerX?: number } | null>(null);
	const [viewport, setViewport] = useState({ left: 0, width: 0 });
	const [link, setLink] = useState<{ key: string; pointer: number | null; point?: { x: number; y: number } } | null>(null);
	const tooltipReady = useTooltipReady(preview || link ? undefined : tooltip?.anchor, tooltip?.pointerX === undefined);
	const canvasRef = useRef<HTMLDivElement>(null);
	const measureViewport = (scroll: HTMLDivElement) => {
		const { scrollLeft: left, clientWidth: width } = scroll;
		setViewport((old) => old.left === left && old.width === width ? old : { left, width });
	};

	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		const observer = new ResizeObserver(() => measureViewport(scroll));
		observer.observe(scroll);
		return () => observer.disconnect();
	}, []);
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
		measureViewport(scroll);
	}, [days, width, today]);

	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		const table = tableRef.current;
		if (scroll && table) scroll.scrollTop = table.scrollTop;
	}, [size, tableRef]);

	const zoom = (delta: number, x: number) => {
		const scroll = scrollRef.current;
		if (!scroll || drag.current || link || pendingScroll.current !== null) return;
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
	}, [width, link]);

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
		if (link || target.closest("button") || (range && mode === "draw")) return;
		const anchor = dayAt(event);
		// Capture on the bar so native double-clicks are delivered to it.
		(target.closest(".taskBoardGanttBar") ?? event.currentTarget).setPointerCapture(event.pointerId);
		setTooltip(null);
		const next = { key, pointer: event.pointerId, mode, anchor, original: range ?? [anchor, anchor] as const, range: mode === "draw" || !range ? [anchor, anchor] as const : range };
		drag.current = next;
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

	const reveal = (range: GanttRange, side: "left" | "right") => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		const day = side === "left" ? range[1] : range[0];
		const desired = (day - days.start + 0.5) * width - scroll.clientWidth / 2;
		if (desired >= 0 && desired <= scroll.scrollWidth - scroll.clientWidth) {
			scroll.scrollTo({ left: desired, behavior: "smooth" });
			return;
		}
		const next = initialDayWindow(day);
		pendingScroll.current = (day - next.start + 0.5) * width - scroll.clientWidth / 2;
		setDays(next);
	};

	const taskRows = rows.flatMap((row) => row.kind === "task" ? [row] : []);
	const finishLink = (targetKey?: string) => {
		const source = taskRows.find(row => row.key === link?.key);
		const target = taskRows.find(row => row.key === targetKey);
		setLink(null);
		if (!disabled && source && target && source.key !== target.key) onLink(source.task, target.task);
	};
	const pointAt = (event: React.PointerEvent) => {
		const rect = canvasRef.current?.getBoundingClientRect();
		return rect && { x: event.clientX - rect.left, y: event.clientY - rect.top };
	};

	let y = size.header;
	const projections = new Map<string, ReturnType<typeof projectGanttTask>>();
	const bars = new Map<string, { left: number; right: number; y: number }>();
	for (const [index, row] of rows.entries()) {
		const height = size.rows[index] ?? 32;
		if (row.kind === "task") {
			const projection = projectGanttTask(row.task, fields);
			projections.set(row.key, projection);
			const range = preview?.key === row.key ? preview.range : projection?.range;
			if (range) bars.set(row.key, { left: (range[0] - days.start) * width + 2, right: (range[1] + 1 - days.start) * width - 2, y: y + height / 2 });
		}
		y += height;
	}
	const byId = new Map(taskRows.map(row => [row.task.legacyId || row.task.id, row.key]));
	const links = taskRows.flatMap(row => {
		const to = bars.get(row.key);
		if (!to) return [];
		return (row.task.dependsOn ?? []).flatMap(id => {
			const from = bars.get(byId.get(id) ?? "");
			if (!from || from.right < 0 || to.left < 0 || from.right > days.count * width || to.left > days.count * width) return [];
			const endpoint = { x: to.left, y: to.y };
			return [<path key={JSON.stringify([row.key, id])}
				d={`${ganttDependencyPath({ x: from.right, y: from.y }, endpoint)} ${arrow(endpoint)}`} />];
		});
	});
	const origin = link && bars.get(link.key);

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
	const gridPath = daysInWindow.map((_, index) => {
		const x = Math.round((index + 1) * width) - 0.5;
		return `M ${x} 0 V ${Math.max(size.total, y)}`;
	}).join(" ");
	const chartStyle = {
		width: days.count * width, minWidth: viewport.width, minHeight: size.total,
		"--tb-gantt-viewport-width": `${viewport.width}px`,
		"--tb-gantt-day-width": `${width}px`,
		"--tb-gantt-week-offset": `${-weekOffset * width}px`,
	} as React.CSSProperties;

	return <section className="taskBoardGanttPane" id={paneId}>
		<div className="taskBoardGanttScroller" ref={scrollRef} tabIndex={0}
			onKeyDown={(event) => {
				if (event.defaultPrevented) return;
				if (event.key === "Escape") { setLink(null); setTooltip(null); }
				if (event.key === "Home" && !event.ctrlKey) { event.preventDefault(); goToday(); }
				else if (event.ctrlKey && ["+", "=", "-"].includes(event.key)) {
					event.preventDefault();
					zoom(event.key === "-" ? 60 : -60, event.currentTarget.clientWidth / 2);
				}
				if (event.key === "Escape" && drag.current) cancelDrag(drag.current.pointer);
			}}
			onScroll={(event) => {
				const scroll = event.currentTarget;
				setTooltip(null);
				const table = tableRef.current;
				if (table && Math.abs(table.scrollTop - scroll.scrollTop) > 0.5) table.scrollTop = scroll.scrollTop;
				measureViewport(scroll);
				extend(scroll);
			}}>
			<div className={`taskBoardGanttCanvas${link ? " is-linking" : ""}`} ref={canvasRef} style={chartStyle}>
				<svg className="taskBoardGanttGrid" aria-hidden="true"><path d={gridPath} /></svg>
				<svg className="taskBoardGanttLinks" aria-hidden="true">
					{links}
					{origin && link?.point && <>
						<path className="is-draft" d={ganttDependencyPath({ x: origin.right, y: origin.y }, link.point)} />
						<path d={arrow(link.point)} />
					</>}
				</svg>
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
					const projection = projections.get(row.key);
					const saved = projection?.range;
					const active = preview?.key === row.key;
					const bounds = bars.get(row.key);
					const side = !active && bounds && viewport.width > 0
						? bounds.right < viewport.left ? "left" : bounds.left > viewport.left + viewport.width ? "right" : undefined
						: undefined;
					const range = active ? preview.range : saved;
					const left = range ? Math.max(range[0], days.start) : 0;
					const right = range ? Math.min(range[1], days.start + days.count - 1) : -1;
					const dateProperty = !active && projection?.dateProperty;
					const dateText = range && (range[0] === range[1] ? formatDay(range[0]) : `${formatDay(range[0])} – ${formatDay(range[1])}`);
					const detail = dateProperty ? `${dateProperty.name}: ${dateText}` : dateText;
					const tooltipVisible = tooltipReady && !active && !link && tooltip?.key === row.key;
					return <div key={row.key} className="taskBoardGanttRow is-task" style={{ height }}
						data-hovered={hoveredTask === row.key ? "" : undefined}
						onPointerEnter={() => onHoverTask(row.key)} onPointerLeave={() => onLeaveTask(row.key)}
						onPointerDown={(event) => startDrag(event, row.key, saved)} onPointerMove={updateDrag}
						onPointerUp={(event) => endDrag(event, row.task)} onPointerCancel={(event) => cancelDrag(event.pointerId)}
						onLostPointerCapture={(event) => cancelDrag(event.pointerId)} onDoubleClick={(event) => { if (!(event.target as Element).closest("button")) onOpenEditor(row.task); }}>
						{saved && side && <div className="taskBoardGanttNavigation">
							<button type="button" className="taskBoardGanttNavigate" data-side={side}
								aria-label={`Reveal ${row.label} to the ${side}`} onClick={() => reveal(saved, side)}>{side === "left" ? <ArrowLeft aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}</button>
						</div>}
						{range && left <= right && <div className={`taskBoardGanttBar${active ? " is-preview" : ""}${row.completed ? " is-completed" : ""}`}
							data-gantt-drag="move" style={{ left: (left - days.start) * width + 2, width: (right - left + 1) * width - 4,
								"--tb-gantt-bar-color": row.color } as React.CSSProperties}
							onPointerEnter={(event) => { if (event.pointerType !== "touch" && !drag.current && !link) setTooltip({ key: row.key, anchor: event.currentTarget, pointerX: event.clientX }); }}
							onContextMenu={onTaskMenu ? (event) => {
								setTooltip(null);
								onTaskMenu(row.task, event);
							} : undefined}
							onPointerLeave={() => setTooltip((current) => current?.key === row.key ? null : current)}
							onDoubleClick={(event) => {
								event.stopPropagation();
								if (!(event.target as Element).closest("button")) { setTooltip(null); onOpenEditor(row.task); }
							}}>
							{left === range[0] && <span className="taskBoardGanttHandle is-start" data-gantt-drag="start" />}
							{dateProperty && <span className="taskBoardGanttBarDateIcon" aria-hidden="true" ref={(element) => {
								if (element) { element.replaceChildren(); setIcon(element, dateProperty.icon?.trim().replace(/^lucide-/i, "") || "calendar"); }
							}} />}
							<span className="taskBoardGanttBarLabel" role="button" tabIndex={0} aria-describedby={tooltipVisible ? tooltipId : undefined}
								onFocus={(event) => { if (event.currentTarget.matches(":focus-visible") && !drag.current && !link) setTooltip({ key: row.key, anchor: event.currentTarget.parentElement! }); }}
								onBlur={() => setTooltip(null)}
								onKeyDown={(event) => {
									if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setTooltip(null); onOpenEditor(row.task); }
								}}>{row.label}</span>
							{tooltipVisible && detail && <GanttBarTooltip id={tooltipId} anchor={tooltip.anchor}
								pointerX={tooltip.pointerX} title={row.label} detail={detail} color={row.color} />}
							{right === range[1] && <span className="taskBoardGanttHandle is-end" data-gantt-drag="end" />}
							{!active && left === range[0] && link && link.key !== row.key &&
								<button type="button" className="taskBoardGanttPort is-incoming" data-gantt-target={row.key}
									aria-label={`Connect to ${row.label}`} onClick={() => finishLink(row.key)} />}
							{!active && right === range[1] && !disabled &&
								<button type="button" className="taskBoardGanttPort is-outgoing" aria-label={`Link from ${row.label}`}
									onClick={(event) => { if (event.detail === 0) { setTooltip(null); setLink({ key: row.key, pointer: null }); } }}
									onPointerDown={(event) => {
										if (event.button !== 0 || !event.isPrimary || drag.current) return;
										event.stopPropagation();
										setTooltip(null);
										event.currentTarget.setPointerCapture(event.pointerId);
										setLink({ key: row.key, pointer: event.pointerId, point: pointAt(event) });
									}}
									onPointerMove={(event) => {
										if (link?.pointer === event.pointerId) setLink({ ...link, point: pointAt(event) });
									}}
									onPointerUp={(event) => {
										if (link?.pointer !== event.pointerId) return;
										const target = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY)
											?.closest<HTMLElement>("[data-gantt-target]");
										finishLink(canvasRef.current?.contains(target ?? null) ? target?.dataset.ganttTarget : undefined);
									}}
									onLostPointerCapture={() => setLink(null)} /> }
						</div>}
					</div>;
				})}
			</div>
		</div>
	</section>;
}
