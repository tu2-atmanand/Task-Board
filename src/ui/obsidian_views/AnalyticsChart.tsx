import { format } from "date-fns";
import { useId, useState } from "react";
import { GanttBarTooltip, useTooltipReady } from "../task_board_views/TableView/GanttBarTooltip.js";
import { chartScale, dayKey, duration } from "./AnalyticsData.js";

export type AnalyticsMetric = "duration" | "tasks";
export type AnalyticsChartStyle = "bar" | "line";
export type ChartDay = { date: Date; seconds: number; count: number };

export function AnalyticsChart({ days, metric, style, selected, onSelect }: {
 days: ChartDay[]; metric: AnalyticsMetric; style: AnalyticsChartStyle; selected: Date; onSelect: (day: Date) => void;
}) {
 const [hover, setHover] = useState<{ index: number; anchor: HTMLElement; pointerX?: number }>();
 const tooltipId = useId();
 const ready = useTooltipReady(hover?.anchor, hover?.pointerX === undefined);
 const values = days.map(day => metric === "duration" ? day.seconds / 3600 : day.count);
 const scale = chartScale(values);
 const point = (index: number) => ({ x: (index + 0.5) / days.length * 100, y: 100 - values[index] / scale.max * 100 });
 const path = days.map((_, i) => { const p = point(i); return `${i ? "L" : "M"} ${p.x} ${p.y}`; }).join(" ");
 const suffix = metric === "duration" ? "h" : "";
 const label = (day: ChartDay) => `${format(day.date, "EEEE, MMMM d, yyyy")}: ${duration(day.seconds)}, ${day.count} ${day.count === 1 ? "task" : "tasks"} completed`;
 return <div className="tb-analytics-chart">
  <div className="tb-analytics-axis" aria-hidden="true"><span>{scale.max}{suffix}</span><span>{scale.step}{suffix}</span></div>
  <div className="tb-analytics-chart-main">
   <div className="tb-analytics-plot">
    <div className="tb-analytics-gridline" style={{ top: 0 }} /><div className="tb-analytics-gridline" style={{ top: "50%" }} />
    {style === "line" && <svg className="tb-analytics-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
     <path className="tb-analytics-area" d={`${path} L ${point(days.length - 1).x} 100 L ${point(0).x} 100 Z`} />
     <path className="tb-analytics-line-path" d={path} vectorEffect="non-scaling-stroke" />
    </svg>}
    {days.map((day, i) => {
     const p = point(i);
     const visible = ready && hover?.index === i;
     return <div className="tb-analytics-plot-column" key={dayKey(day.date)} style={{ left: `${i / days.length * 100}%`, width: `${100 / days.length}%` }}>
      <button type="button" className={style === "bar" ? `tb-analytics-bar ${dayKey(day.date) === dayKey(selected) ? "is-selected" : ""}` : "tb-analytics-point"}
       style={style === "bar" ? { height: `${100 - p.y}%` } : { bottom: `${100 - p.y}%` }}
       aria-label={label(day)} aria-describedby={visible ? tooltipId : undefined}
       onClick={() => onSelect(day.date)}
       onMouseEnter={event => setHover({ index: i, anchor: event.currentTarget, pointerX: event.clientX })}
       onMouseLeave={() => setHover(undefined)}
       onFocus={event => setHover({ index: i, anchor: event.currentTarget })}
       onBlur={() => setHover(undefined)}>
       {style === "bar" && <span className="tb-analytics-bar-value" aria-hidden="true">{values[i] > 0 ? (metric === "duration" ? duration(day.seconds) : day.count) : ""}</span>}
      </button>
      {visible && hover && <GanttBarTooltip id={tooltipId} anchor={hover.anchor} pointerX={hover.pointerX} title={format(day.date, "EEEE, MMMM d, yyyy")} detail={<>{duration(day.seconds)} · {day.count} {day.count === 1 ? "task" : "tasks"} completed</>} color="#8c7bf0" />}
     </div>;
    })}
   </div>
   <div className="tb-analytics-chart-labels">{days.map(day => <div key={dayKey(day.date)}><span>{format(day.date, "EEE")}</span><small>{format(day.date, "MMM d")}</small></div>)}</div>
  </div>
 </div>;
}
