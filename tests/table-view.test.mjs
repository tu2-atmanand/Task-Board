import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/ui/task_board_views/TableView/TableModel.ts"],
  bundle: true, platform: "node", format: "esm", write: false,
});
const { orderTableColumns, getTableSortRules, sortTableRows, buildTableEntries, summarizeTableColumn, formatTableExport, formatTrackedTime } =
  await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

const rows = [
  { title: "Task 10", tags: "release", status: "done", duration: 0 },
  { title: "Task 2", tags: "release", status: "open", duration: 15 },
  { title: "Task 3", tags: "", status: "open", duration: "" },
  { title: "Task 1", tags: "release", status: "open", duration: 15 },
];

test("restore saved column order and old single-column sorts without migration", () => {
  assert.deepEqual(orderTableColumns(["id", "title", "status", "new"], ["status", "old", "title", "status"]), ["status", "title", "id", "new"]);
  assert.deepEqual(getTableSortRules({ sortColumn: "status", sortDirection: "desc" }, ["id", "title", "status"]), [{ column: "status", direction: "desc" }]);
  assert.deepEqual(getTableSortRules({ sortColumn: "status", sortRules: [] }, ["status"]), []);
});

test("apply sort precedence, numeric text collation and empty-last ordering in either direction", () => {
  const read = (row, key) => row[key];
  assert.deepEqual(sortTableRows(rows, [{ column: "duration", direction: "desc" }, { column: "title", direction: "asc" }], read)
    .map(({ title }) => title), ["Task 1", "Task 2", "Task 10", "Task 3"]);
  assert.deepEqual(sortTableRows(rows, [{ column: "duration", direction: "asc" }, { column: "title", direction: "desc" }], read)
    .map(({ title }) => title), ["Task 10", "Task 2", "Task 1", "Task 3"]);
});

test("collapsing a subgroup removes only its rows and keeps its parent group available for the summary", () => {
  const read = (row, key) => row[key];
  const all = buildTableEntries(rows, ["tags", "status"], read, read, new Set());
  const open = all.find((entry) => entry.kind === "group" && entry.label === "open" && entry.rows.length === 2);
  const collapsed = buildTableEntries(rows, ["tags", "status"], read, read, new Set([open.key]));
  assert.deepEqual(collapsed.filter(({ kind }) => kind === "task").map(({ row }) => row.title), ["Task 10", "Task 3"]);
  assert.equal(collapsed.find((entry) => entry.kind === "group" && entry.label === "release").rows.length, 3);
  assert.ok(collapsed.some((entry) => entry.kind === "group" && entry.label === "No value"));
});

test("summaries distinguish empty fields from zero and exclude empty values from averages", () => {
  const read = (row) => row.duration;
  assert.equal(summarizeTableColumn(rows, read, "count"), 3);
  assert.equal(summarizeTableColumn(rows, read, "min"), 0);
  assert.equal(summarizeTableColumn(rows, read, "average"), 10);
  assert.equal(summarizeTableColumn([rows[2]], read, "sum"), null);
});

test("export preserves separators, quotes and line breaks and treats spreadsheet formulas as text", () => {
  assert.equal(formatTableExport([["Title", "Notes"], ["=1+1", 'one, "two"\nthree'], ["-2.5", " @SUM(A1)"]], "csv"),
    '"Title","Notes"\r\n"\'=1+1","one, ""two""\nthree"\r\n"-2.5","\' @SUM(A1)"');
  assert.equal(formatTableExport([["Notes"], ["a | b\n<tag>"]], "markdown"), "| Notes |\n| --- |\n| a \\| b<br>&lt;tag&gt; |");
});

test("tracked time export and summaries preserve hours, minutes, and seconds", () => {
  const durations = [3600, 65, 3, ""];
  assert.equal(formatTrackedTime(summarizeTableColumn(durations, (value) => value, "sum")), "1h 1m 8s");
  assert.equal(formatTrackedTime(0), "0s");
});

test("group and subgroup directions are independent, with missing values last", () => {
  const grouped = [
    { label: "Group 2", date: Date.UTC(2026, 0, 2) },
    { label: "Group 10", date: Date.UTC(2026, 0, 2) },
    { label: "Group 10", date: Date.UTC(2026, 0, 1) },
    { label: "Group 10", date: "" },
    { label: "", date: Date.UTC(2026, 0, 3) },
  ];
  const read = (row, key) => row[key];
  const format = (row, key) => String(read(row, key));
  const entries = buildTableEntries(grouped, ["label", "date"], read, format, new Set(), { label: "desc", date: "asc" });
  assert.deepEqual(entries.filter(({ kind, depth }) => kind === "group" && depth === 0).map(({ label }) => label),
    ["Group 10", "Group 2", "No value"]);
  assert.deepEqual(entries.filter(({ kind, depth }) => kind === "group" && depth === 1).slice(0, 3).map(({ label }) => label),
    [String(Date.UTC(2026, 0, 1)), String(Date.UTC(2026, 0, 2)), "No value"]);
});
