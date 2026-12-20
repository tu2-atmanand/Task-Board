import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, Download, GanttChartSquare, SlidersHorizontal, X } from "lucide-react";
import { DropDown } from "../../modals/drop_down/DropDown.js";
import type { TableSortRule, TableSummary, TableView } from "../../../interfaces/BoardConfigs.js";

export interface TableColumn {
	key: string;
	label: string;
	numeric: boolean;
}

export const summaryLabels: Record<TableSummary, string> = { count: "Filled", sum: "Sum", average: "Average", min: "Min", max: "Max" };

const ganttColors = [
	{ value: "priority", label: "Priority color" },
	{ value: "status", label: "Status color" },
	{ value: "tag", label: "Tag color" },
] as const;

interface ArrangeProps {
	columns: TableColumn[];
	rules: TableSortRule[];
	groups: string[];
	config: TableView;
	onConfig: (updates: Partial<TableView>) => void;
}

type ToolbarProps = ArrangeProps & ({ arrangeOnly: true } | {
	arrangeOnly?: false;
	ganttDates: { key: string; name: string }[];
	onExport: (format: "csv" | "markdown") => void;
	canExport: boolean;
});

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
			if (!controlsRef.current?.contains(event.target as Node) && !(event.target as Element | null)?.closest(".tbDropDownMenu")) setPanel(null);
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
		available.map(({ key, label }) => ({ value: key, label }));
	const updateRule = (index: number, update: Partial<TableSortRule>) =>
		onConfig({ sortRules: rules.map((rule, i) => i === index ? { ...rule, ...update } : rule) });

	const groupDirection = (column: string, label: string) => {
		const descending = config.groupDirections?.[column] === "desc";
		return <button type="button" aria-label={`${label}: ${descending ? "descending" : "ascending"}`}
			onClick={() => onConfig({ groupDirections: { ...config.groupDirections, [column]: descending ? "asc" : "desc" } })}>
			{descending ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
		</button>;
	};

	const showGantt = config.showGantt ?? config.showTimeline ?? false;
	return (
		<div className="taskBoardTableControls" ref={controlsRef}>
			{!props.arrangeOnly && <button type="button" className="taskBoardViewHeaderOptionsBtn" aria-label="Display options" aria-expanded={panel === "display"} onClick={(event) => toggle(event, "display")}><SlidersHorizontal size={15} /></button>}
			<button type="button" aria-label="Group and sort" aria-expanded={panel === "arrange"} className={`taskBoardViewHeaderOptionsBtn${groups.length || rules.length ? " is-active" : ""}`} onClick={(event) => toggle(event, "arrange")}><ArrowDownUp size={15} /></button>
			{!props.arrangeOnly && <button type="button" className="taskBoardViewHeaderOptionsBtn" aria-label="Export table" aria-expanded={panel === "export"} onClick={(event) => toggle(event, "export")}><Download size={15} /></button>}
			{!props.arrangeOnly && <button type="button" aria-label="Gantt chart" aria-pressed={showGantt} className={`taskBoardViewHeaderOptionsBtn${showGantt ? " is-active" : ""}`} onClick={() => { setPanel(null); onConfig({ showGantt: !showGantt, showTimeline: undefined }); }}><GanttChartSquare size={15} /></button>}
			{panel && <section className="taskBoardTablePanel" aria-label={panel === "arrange" ? "Grouping and sorting" : panel}>
				{panel === "arrange" && <>
					<h3>Group &amp; sort</h3>
					<div className="taskBoardTablePanelRow">Group by <DropDown label="Group by" value={groups[0] ?? ""}
						options={[{ value: "", label: "No grouping" }, ...fieldOptions()]}
						onChange={(key) => onConfig({ groupBy: key ? [key, ...groups.slice(1).filter((item) => item !== key)] : [] })} />
						{groups[0] && groupDirection(groups[0], "Group order")}</div>
					{groups.length > 0 && <div className="taskBoardTablePanelRow">Subgroup by <DropDown label="Subgroup by" value={groups[1] ?? ""}
						options={[{ value: "", label: "No subgroup" }, ...fieldOptions(columns.filter(({ key }) => key !== groups[0]))]}
						onChange={(key) => onConfig({ groupBy: key ? [groups[0], key] : [groups[0]] })} />
						{groups[1] && groupDirection(groups[1], "Subgroup order")}</div>}
					<div className="taskBoardTablePanelDivider">Sort rules</div>
					{rules.map((rule, index) => <div className="taskBoardTablePanelRow" key={index}>
						<DropDown label={`Sort field ${index + 1}`} value={rule.column} onChange={(column) => updateRule(index, { column })}
							options={fieldOptions(columns.filter(({ key }) => key === rule.column || !rules.some((other) => other.column === key)))} />
						<button type="button" aria-label={`Sort ${index + 1}: ${rule.direction === "asc" ? "ascending" : "descending"}`} onClick={() => updateRule(index, { direction: rule.direction === "asc" ? "desc" : "asc" })}>
							{rule.direction === "asc" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
						</button>
						<button type="button" aria-label={`Remove sort rule ${index + 1}`} onClick={() => onConfig({ sortRules: rules.filter((_, i) => i !== index) })}><X size={15} /></button>
					</div>)}
					<div className="taskBoardTablePanelRow"><DropDown label="Add sort rule" value="" placeholder="Add sort rule"
						options={fieldOptions(columns.filter(({ key }) => !rules.some((rule) => rule.column === key)))}
						onChange={(column) => onConfig({ sortRules: [...rules, { column, direction: "asc" }] })} disabled={rules.length >= columns.length} /></div>
				</>}
				{!props.arrangeOnly && panel === "display" && <>
					<h3>Display options</h3>
					{([
						["wrapText", "Wrap cell text", config.wrapText !== false],
						["compact", "Compact rows", !!config.compact],
						["striped", "Alternate row shading", !!config.striped],
						["showTotals", "Show summary dock", config.showTotals !== false],
					] as const).map(([key, label, checked]) => <label key={key}><input type="checkbox" checked={checked} onChange={(event) => onConfig({ [key]: event.target.checked })} /> {label}</label>)}
					<h3 className="taskBoardTablePanelDivider">Gantt chart</h3>
					<div className="taskBoardTablePanelRow">Single-day date
						<DropDown label="Gantt chart date" value={props.ganttDates.find(({ key }) => key === config.ganttDateProperty)?.key ?? ""}
							options={[{ value: "", label: "Universal date" }, ...props.ganttDates.map(({ key, name }) => ({ value: key, label: name }))]}
							onChange={(key) => onConfig({ ganttDateProperty: key || undefined })} />
					</div>
					<div className="taskBoardTablePanelRow">Bar color
						<DropDown label="Gantt chart bar color" value={config.ganttColorMode ?? "priority"} options={ganttColors}
							onChange={(value) => onConfig({ ganttColorMode: ganttColors.find(({ value: mode }) => mode === value)?.value })} />
					</div>
				</>}
				{!props.arrangeOnly && panel === "export" && <>
					<h3>Export filtered tasks</h3>
					<button type="button" disabled={!props.canExport} onClick={() => { props.onExport("csv"); setPanel(null); }}>Download CSV</button>
					<button type="button" disabled={!props.canExport} onClick={() => { props.onExport("markdown"); setPanel(null); }}>Copy Markdown table</button>
				</>}
			</section>}
		</div>
	);
}
