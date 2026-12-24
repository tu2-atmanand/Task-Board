import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
process.env.TZ = "America/New_York";
const result = await build({ stdin: { resolveDir: process.cwd(), contents: `export * from "./src/ui/obsidian_views/AnalyticsData.ts"; export * from "./src/core/managers/Pomodoro/History.ts";` }, bundle: true, platform: "node", format: "esm", write: false });
const { slicesForDay, readPomodoroHistory } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const task = entries => ({ title: "Task", filePath: "task.md", timeEntries: [{totalTimeSpent: 0}, ...entries] });
const at = (y, m, d, h = 0, min = 0) => +new Date(y, m - 1, d, h, min);
const stamp = time => new Date(time).toISOString();

test("time is divided across local days with accumulated pauses apportioned", () => {
 const start = at(2026, 3, 7, 23), end = at(2026, 3, 8, 4);
 const tasks = [task([{ startTime: stamp(start), endTime: stamp(end), pauseTotal: 3600 }])];
 const first = slicesForDay(tasks, new Date(start), end, () => undefined);
 const second = slicesForDay(tasks, new Date(end), end, () => undefined);
 assert.equal(first.length, 1); assert.equal(second.length, 1);
 assert.equal(first[0].seconds, 2700); assert.equal(second[0].seconds, 8100);
 assert.equal(first[0].seconds + second[0].seconds, 10800);
 assert.equal(second[0].approximate, true);
});

test("open entries require a matching active timer and stop at a pause", () => {
 const start = at(2026, 12, 1, 10), now = at(2026, 12, 1, 12);
 const tasks = [task([{ startTime: stamp(start) }])];
 assert.equal(slicesForDay(tasks, new Date(start), now, () => undefined).length, 0);
 const slices = slicesForDay(tasks, new Date(start), now, () => ({ entryStart: stamp(start), pauseStarted: at(2026, 12, 1, 11) }));
 assert.equal(slices[0].seconds, 3600);
});

test("history ignores malformed values and keeps stopped sessions distinct", () => {
 const history = readPomodoroHistory([{startedAt: 1, endedAt: 2, seconds: 1, completed: false}, {startedAt: 2, endedAt: 1, seconds: 1, completed: true}, null]);
 assert.equal(history.length, 1); assert.equal(history[0].completed, false);
});
