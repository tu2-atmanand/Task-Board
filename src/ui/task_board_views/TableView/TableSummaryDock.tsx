import React, { useMemo } from "react";
import type { TableSummary } from "../../../interfaces/BoardConfigs.js";
import { FloatingDock } from "../../components/FloatingDock.js";
import { summaryLabels } from "./TableToolbar.js";
import { formatTrackedTime, summarizeTableMetrics, type TableEntry, type TableValue } from "./TableModel.js";

type SummaryColumn = { key: string; label: string; numeric: boolean; preferred: TableSummary };

export function TableSummaryDock<T>({ rows, entries, columns, read, onClose }: {
	rows: readonly T[];
	entries: readonly TableEntry<T>[];
	columns: readonly SummaryColumn[];
	read: (task: T, column: string) => TableValue;
	onClose: () => void;
}) {
	const sections = useMemo(() => {
		const groups: { key: string; label: string; rows: readonly T[] }[] = [{ key: "total", label: "Total", rows }];
		const path: string[] = [];
		for (const entry of entries) {
			if (entry.kind !== "group") continue;
			path.length = entry.depth;
			path.push(entry.label);
			groups.push({ key: entry.key, label: path.join(" › "), rows: entry.rows });
		}
		return groups.map((group) => ({
			key: group.key, label: group.label, count: group.rows.length,
			columns: columns.map((column) => ({
				...column, metrics: summarizeTableMetrics(group.rows, (row) => read(row, column.key)),
			})),
		}));
	}, [rows, entries, columns, read]);

	return <FloatingDock title="Column summaries" onClose={onClose}>
		{sections.map((section) => <section key={section.key} className="taskBoardSummarySection">
			<h3>{section.label} <small>{section.count} {section.count === 1 ? "task" : "tasks"}</small></h3>
			{section.columns.map((column) => {
				const applicable: TableSummary[] = column.numeric ? ["count", "sum", "average", "min", "max"] : ["count"];
				const modes = [...new Set([column.preferred, ...applicable])];
				return <div className="taskBoardSummaryColumn" key={column.key}>
					<h4>{column.label}</h4>
					<dl>{modes.map((mode) => {
						const result = column.metrics[mode];
						const value = result === null ? "—" : column.key === "trackedTime" && mode !== "count"
							? formatTrackedTime(result) : result.toLocaleString(undefined, { maximumFractionDigits: 2 });
						return <div key={mode} className={mode === column.preferred ? "is-preferred" : undefined}>
							<dt>{summaryLabels[mode]}</dt><dd>{value}</dd>
						</div>;
					})}</dl>
				</div>;
			})}
		</section>)}
	</FloatingDock>;
}
