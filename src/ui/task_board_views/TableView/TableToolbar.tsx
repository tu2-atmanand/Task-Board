import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, Columns3, Download, GanttChartSquare, Search, SlidersHorizontal, X } from "lucide-react";
import type { TableSortRule, TableSummary, TableView } from "../../../interfaces/BoardConfigs.js";

export interface TableColumn {
	key: string;
	label: string;
	numeric: boolean;
}

export const summaryLabels: Record<TableSummary, string> = { count: "Filled", sum: "Sum", average: "Average", min: "Min", max: "Max" };

interface ToolbarProps {
	name: string;
	columns: TableColumn[];
	rules: TableSortRule[];
	groups: string[];
	config: TableView;
	query: string;
	onQuery: (query: string) => void;
	onConfig: (updates: Partial<TableView>) => void;
	onExport: (format: "csv" | "markdown") => void;
	canExport: boolean;
}

type Panel = "arrange" | "display" | "export";

export function TableToolbar(props: ToolbarProps) {
	const { config, columns, groups, rules, onConfig } = props;
	const [panel, setPanel] = useState<Panel | null>(null);
	const controlsRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement | null>(null);

	useEffect(() => {
		const owner = controlsRef.current?.ownerDocument;
		if (!owner || !panel) return;
		const closeOutside = (event: PointerEvent) => {
			if (!controlsRef.current?.contains(event.target as Node)) setPanel(null);
		};
		const handleEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape" && controlsRef.current?.contains(owner.activeElement)) {
				setPanel(null);
				triggerRef.current?.focus();
			}
		};
		owner.addEventListener("pointerdown", closeOutside);
		owner.addEventListener("keydown", handleEscape);
		return () => {
			owner.removeEventListener("pointerdown", closeOutside);
			owner.removeEventListener("keydown", handleEscape);
		};
	}, [panel]);

	const toggle = (event: React.MouseEvent<HTMLButtonElement>, next: Panel) => {
		triggerRef.current = event.currentTarget;
		setPanel(panel === next ? null : next);
	};
	const fieldOptions = (available: TableColumn[] = columns) =>
		available.map(({ key, label }) => <option key={key} value={key}>{label}</option>);
	const updateRule = (index: number, update: Partial<TableSortRule>) =>
		onConfig({ sortRules: rules.map((rule, i) => i === index ? { ...rule, ...update } : rule) });

	const showGantt = config.showGantt ?? config.showTimeline ?? false;
	return (
		<div className="taskBoardTableToolbar">
			<div className="taskBoardTableHeading"><Columns3 size={17} aria-hidden="true" /><strong>{props.name || "Table"}</strong></div>
			<label className="taskBoardTableSearch">
				<Search size={15} aria-hidden="true" />
				<input type="search" aria-label="Search table" placeholder="Search table…" value={props.query} onChange={(event) => props.onQuery(event.target.value)} />
			</label>
			<div className="taskBoardTableControls" ref={controlsRef}>
				<button type="button" aria-expanded={panel === "arrange"} className={groups.length || rules.length ? "is-active" : ""} onClick={(event) => toggle(event, "arrange")}><ArrowDownUp size={15} /> Group &amp; sort</button>
				<button type="button" aria-expanded={panel === "display"} onClick={(event) => toggle(event, "display")}><SlidersHorizontal size={15} /> Display</button>
				<button type="button" aria-pressed={showGantt} className={showGantt ? "is-active" : ""} onClick={() => { setPanel(null); onConfig({ showGantt: !showGantt, showTimeline: undefined }); }}><GanttChartSquare size={15} /> Gantt chart</button>
				<button type="button" aria-expanded={panel === "export"} onClick={(event) => toggle(event, "export")}><Download size={15} /> Export</button>
				{panel && <section className="taskBoardTablePanel" aria-label={panel === "arrange" ? "Grouping and sorting" : panel}>
					{panel === "arrange" && <>
						<h3>Group &amp; sort</h3>
						<label>Group by <select value={groups[0] ?? ""} onChange={(event) => onConfig({ groupBy: event.target.value ? [event.target.value, ...groups.slice(1).filter((key) => key !== event.target.value)] : [] })}>
							<option value="">No grouping</option>{fieldOptions()}
						</select></label>
						{groups.length > 0 && <label>Subgroup by <select value={groups[1] ?? ""} onChange={(event) => onConfig({ groupBy: event.target.value ? [groups[0], event.target.value] : [groups[0]] })}>
							<option value="">No subgroup</option>{fieldOptions(columns.filter(({ key }) => key !== groups[0]))}
						</select></label>}
						<div className="taskBoardTablePanelDivider">Sort rules</div>
						{rules.map((rule, index) => <div className="taskBoardTablePanelRow" key={index}>
							<select aria-label={`Sort field ${index + 1}`} value={rule.column} onChange={(event) => updateRule(index, { column: event.target.value })}>
								{fieldOptions(columns.filter(({ key }) => key === rule.column || !rules.some((other) => other.column === key)))}
							</select>
							<button type="button" aria-label={`Sort ${index + 1}: ${rule.direction === "asc" ? "ascending" : "descending"}`} onClick={() => updateRule(index, { direction: rule.direction === "asc" ? "desc" : "asc" })}>
								{rule.direction === "asc" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
							</button>
							<button type="button" aria-label={`Remove sort rule ${index + 1}`} onClick={() => onConfig({ sortRules: rules.filter((_, i) => i !== index) })}><X size={15} /></button>
						</div>)}
						<label>Add sort rule <select value="" onChange={(event) => onConfig({ sortRules: [...rules, { column: event.target.value, direction: "asc" }] })} disabled={rules.length >= columns.length}>
							<option value="" disabled>Choose field…</option>{fieldOptions(columns.filter(({ key }) => !rules.some((rule) => rule.column === key)))}
						</select></label>
					</>}
					{panel === "display" && <>
						<h3>Display options</h3>
						<label>Search in <select value={config.searchScope ?? "visible"} onChange={(event) => onConfig({ searchScope: event.target.value === "all" ? "all" : "visible" })}>
							<option value="visible">Visible columns</option><option value="all">All available fields</option>
						</select></label>
						{([
							["wrapText", "Wrap cell text", config.wrapText !== false],
							["compact", "Compact rows", !!config.compact],
							["striped", "Alternate row shading", !!config.striped],
							["showTotals", "Show group and table summaries", config.showTotals !== false],
						] as const).map(([key, label, checked]) => <label key={key}><input type="checkbox" checked={checked} onChange={(event) => onConfig({ [key]: event.target.checked })} /> {label}</label>)}
					</>}
					{panel === "export" && <>
						<h3>Export filtered tasks</h3>
						<button type="button" disabled={!props.canExport} onClick={() => { props.onExport("csv"); setPanel(null); }}>Download CSV</button>
						<button type="button" disabled={!props.canExport} onClick={() => { props.onExport("markdown"); setPanel(null); }}>Copy Markdown table</button>
					</>}
				</section>}
			</div>
		</div>
	);
}
