import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
process.env.TZ = "America/New_York";
const result = await build({ stdin: { resolveDir: process.cwd(), contents: `export * from "./src/ui/obsidian_views/AnalyticsData.ts"; export * from "./src/core/managers/Pomodoro/History.ts";` }, bundle: true, platform: "node", format: "esm", write: false });
const { indexSlices, dailyTotals, dailyCounts, heatLevel, chartScale, durationChartScale, heatmapWindow, readPomodoroHistory } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const task = entries => ({ title: "Task", filePath: "task.md", timeEntries: [{totalTimeSpent: 0}, ...entries] });
const at = (y, m, d, h = 0, min = 0) => +new Date(y, m - 1, d, h, min);
const stamp = time => new Date(time).toISOString();

test("time is divided across local days with accumulated pauses apportioned", () => {
 const start = at(2026, 3, 7, 23), end = at(2026, 3, 8, 4);
 const tasks = [task([{ startTime: stamp(start), endTime: stamp(end), pauseTotal: 3600 }])];
 const days = indexSlices(tasks, end);
 const first = days.get("2026-03-07");
 const second = days.get("2026-03-08");
 assert.equal(first.length, 1); assert.equal(second.length, 1);
 assert.equal(first[0].seconds, 2700); assert.equal(second[0].seconds, 8100);
 assert.equal(first[0].seconds + second[0].seconds, 10800);
 assert.equal(second[0].approximate, true);
});

test("open entries require a matching active timer and stop at a pause", () => {
 const start = at(2026, 12, 1, 10), now = at(2026, 12, 1, 12);
 const tasks = [task([{ startTime: stamp(start) }])];
 assert.equal(indexSlices(tasks, now).size, 0);
 const slices = indexSlices(tasks, now, () => ({ entryStart: stamp(start), pauseStarted: at(2026, 12, 1, 11) }), true).get("2026-12-01");
 assert.equal(slices[0].seconds, 3600);
});

test("history ignores malformed values and keeps stopped sessions distinct", () => {
 const history = readPomodoroHistory([{startedAt: 1, endedAt: 2, seconds: 1, completed: false}, {startedAt: 2, endedAt: 1, seconds: 1, completed: true}, null]);
 assert.equal(history.length, 1); assert.equal(history[0].completed, false);
});

test("recorded time replaces an estimate only for the same task and day", () => {
 const start = at(2026, 12, 1, 10);
 const tracked = task([{ startTime: stamp(start), endTime: stamp(start + 1800_000) }]);
 const untracked = task([]);
 const completions = new Map([
  ["2026-12-01", [{ task: tracked, seconds: 3600 }, { task: untracked, seconds: 900 }]],
  ["2026-12-02", [{ task: tracked, seconds: 3600 }]],
 ]);
 assert.deepEqual(dailyTotals(indexSlices([tracked, untracked], start), completions),
  { "2026-12-01": 2700, "2026-12-02": 3600 });
});

test("daily completion counts include tasks with no estimate and recurring occurrences", () => {
 const base = task([]);
 const completions = new Map([
  ["2026-12-01", [{ task: base, seconds: 0 }, { task: task([]), seconds: 3600 }]],
  ["2026-12-02", [{ task: base, seconds: 0 }]],
 ]);
 assert.deepEqual(dailyCounts(completions), { "2026-12-01": 2, "2026-12-02": 1 });
});
test("heatmap saturates at eighteen hours and chart ticks use whole units", () => {
 assert.equal(heatLevel(0, 18 * 3600), 0);
 assert.equal(heatLevel(3 * 3600, 18 * 3600), 1);
 assert.equal(heatLevel(18 * 3600, 18 * 3600), 4);
 assert.equal(heatLevel(24 * 3600, 18 * 3600), 4);
 assert.deepEqual(chartScale([0, 2.05]), { step: 2, max: 4 });
 assert.deepEqual(chartScale([0]), { step: 1, max: 2 });
 assert.deepEqual(chartScale([1, 101]), { step: 100, max: 200 });
});

test("duration axis fits a two-hour peak without adding an extra hour of headroom", () => {
 assert.equal(durationChartScale([2 + 3 / 60]).max, 2.5);
 assert.equal(durationChartScale([0]).max, 0.5);
 assert.equal(durationChartScale([3]).max, 3);
});

test("fitting the heatmap trims whole months from the far end and keeps the selected month", () => {
 const december = new Date(2026, 11, 15);
 const january = new Date(2026, 0, 15);
 const wide = heatmapWindow(december, 800);
 const late = heatmapWindow(december, 667);
 const early = heatmapWindow(january, 667);
 assert.equal(wide.first, 0);
 assert.equal(wide.last, 11);
 assert.equal(late.last, 11);
 assert.ok(late.first > 0 && late.weeks * 14 + 30 <= 667);
 assert.equal(early.first, 0);
 assert.ok(early.last < 11 && early.weeks * 14 + 30 <= 667);
 const june = heatmapWindow(new Date(2026, 5, 15), 180);
 assert.ok(june.first <= 5 && june.last >= 5 && june.weeks * 14 + 30 <= 180);
});
