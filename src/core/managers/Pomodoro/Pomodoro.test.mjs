import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
process.env.TZ = "America/New_York";
const result = await build({ stdin: { resolveDir: process.cwd(), contents: `export * from "./src/core/managers/Pomodoro/PomodoroManager.ts"; export * from "./src/core/managers/Pomodoro/Timeline.ts"; export { TFile, notices } from "obsidian";` }, bundle: true, platform: "node", format: "esm", write: false,
 plugins: [{ name: "stubs", setup(builder) {
  builder.onResolve({ filter: /^(obsidian|.*TaskNoteUtils\.js|.*BugReporter\.js)$/ }, ({ path }) => ({ path, namespace: "stub" }));
  builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: path === "obsidian" ? `export class TFile { constructor(path) { this.path = path; } } export const notices = []; export class Notice { constructor(message) { notices.push(message); } } export const moment = {}; export const Platform = {};` : path.includes("TaskNoteUtils") ? `export function isTaskNotePresentInFrontmatter(tag, fm, key = "tags") { return (fm?.[key] || []).includes(tag); } export function isTaskNotePresentInTags(tag, tags) { return tags.includes(tag); }` : `export const bugReporterManagerInsatance = { addToLogs() {} };` }));
 } }] });
const { PomodoroManager, todayItems, TFile, notices } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
globalThis.window = { setInterval: () => 1, clearInterval: () => {} };
function fixture() {
 const file = new TFile("note.md"); const fm = { tags: ["taskNote"] }; let saved = null;
 const plugin = { settings: { data: { taskNoteIdentifierTag: "taskNote", taskProperties: [{ key: "tags", id: "tags" }] } },
  app: { loadLocalStorage: () => saved && structuredClone(saved), saveLocalStorage: (_key, value) => { saved = structuredClone(value); }, vault: { getAbstractFileByPath: path => path === file.path ? file : null }, fileManager: { processFrontMatter: async (_file, cb) => cb(fm) } } };
 return { plugin, fm, file };
}

test("focus entries use UTC instants, exclude pauses and survive a reload", async () => {
 const f = fixture(); const original = Date.now; let now = Date.parse("2026-12-01T07:13:42.075Z"); Date.now = () => now;
 try {
  let manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
  assert.deepEqual(f.fm.timeEntries, [{ startTime: "2026-12-01T07:13:42.075Z" }]);
  now += 60000; await manager.pause(); assert.equal(manager.state.remaining, 1440);
  assert.equal(f.fm.timeEntries[0].endTime, "2026-12-01T07:14:42.075Z");
  now += 3600000; manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.resume();
  assert.equal(f.fm.timeEntries[1].startTime, "2026-12-01T08:14:42.075Z");
  now += 30000; await manager.stop(); assert.equal(f.fm.timeEntries[1].endTime, "2026-12-01T08:15:12.075Z");
  assert.equal(manager.state.active, false);
 } finally { Date.now = original; }
});

test("completion after reload closes at the deadline and prepares a break", async () => {
 const f = fixture(); const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.setDuration(1); await manager.start("note.md");
  now += 120000; const restored = new PomodoroManager(f.plugin); restored.initialize(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.fm.timeEntries[0].endTime, "2026-12-01T07:01:00.000Z");
  assert.equal(restored.state.phase, "short-break"); assert.equal(restored.state.completed, 1);
 } finally { Date.now = original; }
});

test("rejects non task notes, existing tracking and malformed entries without losing data", async () => {
 const f = fixture(); const manager = new PomodoroManager(f.plugin); manager.initialize();
 f.fm.tags = []; await manager.start("note.md"); assert.equal(manager.state.active, false); assert.equal(f.fm.timeEntries, undefined);
 f.fm.tags = ["taskNote"]; f.fm.timeEntries = "bad"; await manager.start("note.md"); assert.equal(f.fm.timeEntries, "bad");
 f.fm.timeEntries = [{ startTime: "existing" }]; await manager.start("note.md"); assert.deepEqual(f.fm.timeEntries, [{ startTime: "existing" }]);
 assert.ok(notices.length >= 3);
});

test("today timeline respects date-only fields, time ranges and date-time duration", () => {
 const date = Date.UTC(2026, 11, 1, 12); const now = new Date(2026, 11, 1, 12);
 const task = (title, extra) => ({ title, filePath: `${title}.md`, tags: [], ...extra });
 const plugin = { settings: { data: { taskProperties: [{ key: "scheduledDate", type: "date" }], taskNoteIdentifierTag: "taskNote", timeEstimateProperty: "duration", universalDate: "scheduledDate" } }, vaultScanner: { tasksCache: { Pending: { a: [task("timed", { scheduledDate: date, time: "9:30 am - 10:45 am" }), task("all day", { scheduledDate: date }), task("tomorrow", { scheduledDate: date + 86400000 })] } } } };
 const items = todayItems(plugin, now); assert.deepEqual(items.map(i => [i.task.title, i.start, i.end]), [["all day", null, null], ["timed", 570, 645]]);
});

test("rename follows a moved folder and stop preserves earlier entries", async () => {
 const f = fixture(); f.fm.timeEntries = [{startTime: "2026-01-01T00:00:00.000Z", endTime: "2026-01-01T00:30:00.000Z", note: "prior"}];
 f.file.path = "folder/note.md";
 const manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("folder/note.md");
 f.file.path = "moved/note.md"; manager.rename("folder", "moved"); await manager.stop();
 assert.equal(f.fm.timeEntries.length, 2); assert.equal(f.fm.timeEntries[0].note, "prior"); assert.ok(f.fm.timeEntries[1].endTime);
});

test("date-time timeline entries use the configured duration in local time", () => {
 const dateTime = new Date(2026, 11, 1, 14, 15).getTime();
 const plugin = { settings: { data: { taskProperties: [{key:"scheduledDate",type:"date-time"}], taskNoteIdentifierTag:"taskNote", timeEstimateProperty:"duration", universalDate:"scheduledDate" } }, vaultScanner: { tasksCache: { Pending: { a:[{title:"meeting",filePath:"meeting.md",tags:[],scheduledDate:dateTime,duration:90}] } } } };
 assert.deepEqual(todayItems(plugin, new Date(2026, 11, 1, 12)).map(({start,end}) => [start,end]), [[855,945]]);
});


test("a failed pause preserves the running session for recovery", async () => {
 const f = fixture(); const manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
 const originalEntry = f.fm.timeEntries[0]; f.fm.timeEntries = []; await manager.pause();
 assert.equal(manager.state.active, true); assert.notEqual(manager.state.runningSince, undefined);
 f.fm.timeEntries = [originalEntry]; await manager.pause(); assert.equal(manager.state.runningSince, undefined); assert.ok(f.fm.timeEntries[0].endTime);
});
