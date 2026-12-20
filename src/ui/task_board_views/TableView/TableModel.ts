import type { TableSortRule, TableSummary, TableView } from "../../../interfaces/BoardConfigs.js";

export type TableValue = string | number | boolean;

export function orderTableColumns(columns: readonly string[], order: readonly string[] = []): string[] {
	const available = new Set(columns);
	const result = order.filter((column) => available.delete(column));
	return [...result, ...available];
}

export function getTableSortRules(config: TableView, columns: readonly string[]): TableSortRule[] {
	const saved = config.sortRules ?? (config.sortColumn
		? [{ column: config.sortColumn, direction: config.sortDirection ?? "asc" }]
		: []);
	const available = new Set(columns);
	return saved.filter((rule) => available.delete(rule.column));
}

const compareText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

export function compareTableValues(a: TableValue, b: TableValue, descending: boolean): number {
	if (a === "") return b === "" ? 0 : 1;
	if (b === "") return -1;
	const difference = typeof a === "number" && typeof b === "number" ? a - b : compareText(String(a), String(b));
	return descending ? -difference : difference;
}

export function sortTableRows<T>(rows: readonly T[], rules: readonly TableSortRule[], read: (row: T, column: string) => TableValue): readonly T[] {
	if (!rules.length) return rows;
	return rows.map((row) => ({ row, values: rules.map(({ column }) => read(row, column)) }))
		.sort((a, b) => {
			for (let index = 0; index < rules.length; index++) {
				const result = compareTableValues(a.values[index], b.values[index], rules[index].direction === "desc");
				if (result) return result;
			}
			return 0;
		})
		.map(({ row }) => row);
}

export type TableEntry<T> =
	| { kind: "task"; row: T }
	| { kind: "group"; key: string; label: string; depth: number; rows: readonly T[] };

export function buildTableEntries<T>(
	rows: readonly T[],
	groups: readonly string[],
	read: (row: T, column: string) => TableValue,
	format: (row: T, column: string) => string,
	collapsed: ReadonlySet<string>,
	directions?: TableView["groupDirections"],
): TableEntry<T>[] {
	const entries: TableEntry<T>[] = [];
	function visit(items: readonly T[], path: [string, TableValue][]) {
		const column = groups[path.length];
		if (!column) {
			for (const row of items) entries.push({ kind: "task", row });
			return;
		}
		const buckets = new Map<TableValue, T[]>();
		for (const row of items) {
			const key = read(row, column);
			const bucket = buckets.get(key);
			if (bucket) bucket.push(row);
			else buckets.set(key, [row]);
		}
		const ordered = [...buckets].sort(([a], [b]) => compareTableValues(a, b, directions?.[column] === "desc"));
		for (const [value, bucket] of ordered) {
			const nextPath: [string, TableValue][] = [...path, [column, value]];
			const key = JSON.stringify(nextPath);
			const info = { key, depth: path.length, rows: bucket, label: format(bucket[0], column) || "No value" };
			entries.push({ kind: "group", ...info });
			if (!collapsed.has(key)) visit(bucket, nextPath);
		}
	}
	visit(rows, []);
	return entries;
}

export function summarizeTableMetrics<T>(rows: readonly T[], read: (row: T) => TableValue): Record<TableSummary, number | null> {
	let filled = 0;
	let numeric = 0;
	let sum = 0;
	let min = Infinity;
	let max = -Infinity;
	for (const row of rows) {
		const value = read(row);
		if (value === "") continue;
		filled++;
		if (typeof value === "number" && Number.isFinite(value)) {
			numeric++;
			sum += value;
			min = Math.min(min, value);
			max = Math.max(max, value);
		}
	}
	return {
		count: filled, sum: numeric ? sum : null, average: numeric ? sum / numeric : null,
		min: numeric ? min : null, max: numeric ? max : null,
	};
}

export function summarizeTableColumn<T>(rows: readonly T[], read: (row: T) => TableValue, mode: TableSummary): number | null {
	return summarizeTableMetrics(rows, read)[mode];
}

export function formatTrackedTime(seconds: number): string {
	const whole = Math.max(0, Math.round(seconds));
	const hours = Math.floor(whole / 3600);
	const minutes = Math.floor(whole % 3600 / 60);
	const remainder = whole % 60;
	return [hours && `${hours}h`, minutes && `${minutes}m`, remainder && `${remainder}s`].filter(Boolean).join(" ") || "0s";
}

export function formatTableExport(rows: readonly (readonly string[])[], format: "csv" | "markdown"): string {
	if (format === "csv") {
		return rows.map((row) => row.map((value) => {
			// Treat user-authored text as text when a spreadsheet opens the CSV.
			const safe = (/^\s*[=+@-]/u.test(value) && !/^[-+]?\d+(?:\.\d+)?$/u.test(value)
				|| /^[\t\r\n]/u.test(value)) ? "'" + value : value;
			return '"' + safe.replace(/"/g, '""') + '"';
		}).join(",")).join("\r\n");
	}
	const escapeCell = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
		.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r\n|\r|\n/g, "<br>");
	return rows.flatMap((row, index) => {
		const line = "| " + row.map(escapeCell).join(" | ") + " |";
		return index === 0 ? [line, "| " + row.map(() => "---").join(" | ") + " |"] : [line];
	}).join("\n");
}
