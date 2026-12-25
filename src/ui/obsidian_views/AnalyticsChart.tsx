import { format } from "date-fns";
import { useId, useState } from "react";
import { GanttBarTooltip, useTooltipReady } from "../task_board_views/TableView/GanttBarTooltip.js";
import { chartScale, dayKey, duration, durationChartScale } from "./AnalyticsData.js";

export type AnalyticsMetric = "duration" | "tasks";
export type AnalyticsChartStyle = "bar" | "line";
export type ChartDay = { date: Date; seconds: number; count?: number };

export function AnalyticsChart({ days, metric, style, selected, onSelect, monthly = false }: {
 days: ChartDay[]; metric: AnalyticsMetric; style: AnalyticsChartStyle; selected?: Date; onSelect?: (day: Date) => void; monthly?: boolean;
}) {
 const [hover, setHover] = useState<{ index: number; anchor: HTMLElement; pointerX?: number }>();
 const tooltipId = useId();
 const ready = useTooltipReady(hover?.anchor, hover?.pointerX === undefined);
 const values = days.map(day => metric === "duration" ? day.seconds / 3600 : day.count ?? 0);
 const countScale = chartScale(values);
 const scale = metric === "duration" ? durationChartScale(values) :
  { max: countScale.max, ticks: [countScale.max, countScale.step] };
 const position = (value: number) => 100 - value / scale.max * 100;
 const point = (index: number) => ({ x: (index + 0.5) / days.length * 100, y: position(values[index]) });
 const path = days.map((_, i) => { const p = point(i); return `${i ? "L" : "M"} ${p.x} ${p.y}`; }).join(" ");
 const tickLabel = (value: number) => metric === "duration" ? (Number.isInteger(value) ? `${value}h` : duration(value * 3600)) : value;
 const detail = (day: ChartDay) => duration(day.seconds) +
  (day.count === undefined ? "" : ` · ${day.count} ${day.count === 1 ? "task" : "tasks"} completed`);
 const label = (day: ChartDay) => `${format(day.date, "EEEE, MMMM d, yyyy")}: ${detail(day)}`;
 return <div className="tb-analytics-chart">
  <div className="tb-analytics-axis" aria-hidden="true">{scale.ticks.map(tick => <span key={tick} style={{ top: `${position(tick)}%` }}>{tickLabel(tick)}</span>)}</div>
  <div className="tb-analytics-chart-main">
   <div className="tb-analytics-plot">
    {scale.ticks.map(tick => <div key={tick} className="tb-analytics-gridline" style={{ top: `${position(tick)}%` }} />)}
    {style === "line" && <svg className="tb-analytics-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
     <path className="tb-analytics-area" d={`${path} L ${point(days.length - 1).x} 100 L ${point(0).x} 100 Z`} />
     <path className="tb-analytics-line-path" d={path} vectorEffect="non-scaling-stroke" />
    </svg>}
    {days.map((day, i) => {
     if (style === "bar" && values[i] === 0) return null;
     const p = point(i);
     const visible = ready && hover?.index === i;
     return <div className="tb-analytics-plot-column" key={dayKey(day.date)} style={{ left: `${i / days.length * 100}%`, width: `${100 / days.length}%` }}>
      <button type="button" className={style === "bar" ? `tb-analytics-bar ${selected && dayKey(day.date) === dayKey(selected) ? "is-selected" : ""}` : `tb-analytics-point${values[i] === 0 ? " is-zero" : ""}`}
       style={style === "bar" ? { height: `${100 - p.y}%` } : { bottom: `${100 - p.y}%` }}
       aria-label={label(day)} aria-describedby={visible ? tooltipId : undefined}
       onClick={event => {
        if (onSelect) { setHover(undefined); onSelect(day.date); }
        else setHover({ index: i, anchor: event.currentTarget });
       }}
       onMouseEnter={event => setHover({ index: i, anchor: event.currentTarget, pointerX: event.clientX })}
       onMouseLeave={() => setHover(undefined)}
       onFocus={event => setHover({ index: i, anchor: event.currentTarget })}
       onBlur={() => setHover(undefined)}>
       {style === "bar" && !monthly && <span className="tb-analytics-bar-value" aria-hidden="true">{values[i] > 0 ? (metric === "duration" ? duration(day.seconds) : day.count ?? 0) : ""}</span>}
      </button>
      {visible && hover && <GanttBarTooltip id={tooltipId} anchor={hover.anchor} pointerX={hover.pointerX} title={format(day.date, "EEEE, MMMM d, yyyy")} detail={detail(day)} color="#8c7bf0" />}
     </div>;
    })}
   </div>
   <div className="tb-analytics-chart-labels">{days.map((day, i) => <div key={dayKey(day.date)}>{monthly ? (i % 7 === 0 ? day.date.getDate() : null) : <><span>{format(day.date, "EEE")}</span><small>{format(day.date, "MMM d")}</small></>}</div>)}</div>
  </div>
 </div>;
}
