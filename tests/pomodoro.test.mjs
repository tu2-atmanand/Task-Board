import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
process.env.TZ = "America/New_York";
const result = await build({ stdin: { resolveDir: process.cwd(), contents: `export * from "./src/core/managers/Pomodoro/PomodoroManager.ts"; export * from "./src/core/managers/Pomodoro/Sessions.ts"; export * from "./src/core/managers/Pomodoro/StatusCountdown.ts"; export * from "./src/ui/task_board_views/CalendarView/ActualTime.ts"; export * from "./src/ui/task_board_views/CalendarView/CardDetails.ts"; export * from "./src/core/managers/Pomodoro/TimeEntries.ts"; export * from "./src/ui/task_board_views/CalendarView/RangeTimeEntry.ts"; export * from "./src/core/managers/Pomodoro/Selection.ts"; export { DEFAULT_SETTINGS } from "./src/interfaces/GlobalSettings.ts"; export { TFile, notices } from "obsidian";` }, bundle: true, platform: "node", format: "esm", write: false,
 plugins: [{ name: "stubs", setup(builder) {
  builder.onResolve({ filter: /^(obsidian|.*TaskNoteUtils\.js|.*BugReporter\.js)$/ }, ({ path }) => ({ path, namespace: "stub" }));
  builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: path === "obsidian" ? `export class TFile { constructor(path) { this.path = path; } } export const notices = []; export class Notice { constructor(message) { notices.push(message); } } export const moment = {}; export const Platform = {}; export const parseYaml = JSON.parse; export const stringifyYaml = JSON.stringify;` : path.includes("TaskNoteUtils") ? `export const projectTaskInstance = (_p, task) => task; export const recurringNoteFrontmatter = () => undefined; export function isTaskNotePresentInFrontmatter(tag, fm, key = "tags") { return (fm?.[key] || []).includes(tag); } export function isTaskNotePresentInTags(tag, tags) { return tags.includes(tag); }` : `export const bugReporterManagerInsatance = { addToLogs() {} };` }));
 } }] });
const { DEFAULT_SETTINGS, PomodoroManager, PomodoroSessions, statusCountdown, actualTimeByDay, addCalendarTimeEntry, calendarCardDetails, readTimeEntries, focusMinutes, taskNotes, TFile, notices } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
globalThis.window = { setTimeout: () => 1, clearTimeout: () => {} };
function fixture() {
 const file = new TFile("note.md"); const fm = { tags: ["taskNote"] }; const saved = new Map();
 const task = { title: "Note", filePath: "note.md", tags: ["taskNote"] };
 const plugin = { settings: { data: { taskNoteIdentifierTag: "taskNote", pomodoroInitialDuration: 25, pomodoroStoreNewEntryForPause: true, timeEstimateProperty: "startAndEndTime", taskProperties: [{ key: "tags", id: "tags" }] } }, vaultScanner: { extractTasksFromFiles: async () => { task.timeEntries = readTimeEntries(fm.timeEntries); return true; }, tasksCache: { Pending: { "note.md": [task] }, Completed: {} } },
  app: { metadataCache: { getFileCache: () => ({ frontmatter: fm }) }, loadLocalStorage: key => structuredClone(saved.get(key) ?? null), saveLocalStorage: (key, value) => { saved.set(key, structuredClone(value)); }, vault: { read: async () => "", getAbstractFileByPath: path => path === file.path ? file : null, getFileByPath: path => path === file.path ? file : null }, fileManager: { processFrontMatter: async (_file, cb) => cb(fm) } } };
 return { plugin, fm, file, task };
}

test("focus entries use UTC instants, exclude pauses and survive a reload", async () => {
 const f = fixture(); const original = Date.now; let now = Date.parse("2026-12-01T07:13:42.075Z"); Date.now = () => now;
 try {
  let manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
  assert.deepEqual(f.fm.timeEntries, [{ totalTimeSpent: 0 }, { startTime: "2026-12-01T07:13:42.075Z" }]);
  now += 60000; await manager.pause(); assert.equal(manager.state.remaining, 1440);
  assert.equal(f.fm.timeEntries[1].endTime, "2026-12-01T07:14:42.075Z");
  now += 3600000; manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.resume();
  assert.equal(f.fm.timeEntries[2].startTime, "2026-12-01T08:14:42.075Z");
  now += 30000; await manager.stop(); assert.equal(f.fm.timeEntries[2].endTime, "2026-12-01T08:15:12.075Z");
  assert.equal(manager.state.active, false);
  assert.deepEqual(f.task.timeEntries[0], { totalTimeSpent: 90 });
 } finally { Date.now = original; }
});

test("consolidated pauses do not write until resume, accumulate across reloads, and exclude pauses from totals", async () => {
 const f = fixture(); f.plugin.settings.data.pomodoroStoreNewEntryForPause = false;
 const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 try {
  let manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
  let writes = 0; const write = f.plugin.app.fileManager.processFrontMatter;
  f.plugin.app.fileManager.processFrontMatter = async (...args) => { writes++; return write(...args); };
  now += 120_000; const before = structuredClone(f.fm); await manager.pause();
  assert.equal(writes, 0); assert.deepEqual(f.fm, before); assert.equal(manager.remaining(), 23 * 60);
  now += 345_000; manager.destroy(); manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.resume();
  assert.equal(f.fm.timeEntries.length, 2); assert.equal(f.fm.timeEntries[1].pauseTotal, 345);
  now += 60_000; await manager.pause(); now += 546_000; await manager.resume();
  assert.equal(f.fm.timeEntries[1].pauseTotal, 891);
  now += 30_000; await manager.stop();
  assert.equal(f.fm.timeEntries.length, 2); assert.equal(f.fm.timeEntries[1].endTime, new Date(now).toISOString());
  assert.equal(f.fm.timeEntries[0].totalTimeSpent, 210);
  assert.equal(f.task.timeEntries[1].pauseTotal, 891);
  const day = new Date(now); const result = actualTimeByDay([f.task], [day], day);
  const [entry] = result.values().next().value;
  assert.deepEqual(Object.fromEntries(calendarCardDetails(entry)), {
   "Start time": "Dec 1, 02:00:00", "End time": "Dec 1, 02:18:21",
   "Pause duration": "14m 51s", "Time spent": "3m 30s",
  });
 } finally { Date.now = original; }
});

test("stopping while consolidated pause is active counts the pause through the stop deadline", async () => {
 for (const automatic of [false, true]) {
  const f = fixture(); Object.assign(f.plugin.settings.data, {pomodoroStoreNewEntryForPause: false, pomodoroAutoStopTaskOnEndTime: automatic});
  f.plugin.settings.data.taskProperties.push({key:"scheduledDate",type:"date"});
  f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "10:00 - 10:05";
  const original = Date.now; let now = +new Date(2026, 11, 2, 10, 0); Date.now = () => now;
  try {
   let manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
   now += 120_000; await manager.pause(); manager.destroy();
   now += 240_000; manager = new PomodoroManager(f.plugin); manager.initialize();
   if (automatic) await new Promise(resolve => setImmediate(resolve)); else await manager.stop();
   assert.equal(manager.state.active, false);
   assert.equal(f.fm.timeEntries[1].pauseTotal, automatic ? 180 : 240);
   assert.equal(f.fm.timeEntries[1].endTime, new Date(now - (automatic ? 60_000 : 0)).toISOString());
   assert.equal(f.fm.timeEntries[0].totalTimeSpent, 120);
  } finally { Date.now = original; }
 }
});

test("changing the setting while paused completes the pending pause in its original mode", async () => {
 for (const split of [false, true]) {
  const f = fixture(); f.plugin.settings.data.pomodoroStoreNewEntryForPause = split;
  const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
  try {
   const manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
   now += 60_000; await manager.pause(); f.plugin.settings.data.pomodoroStoreNewEntryForPause = !split;
   now += 30_000; await manager.resume(); now += 60_000; await manager.stop();
   assert.equal(f.fm.timeEntries.length, split ? 3 : 2);
   if (!split) assert.equal(f.fm.timeEntries[1].pauseTotal, 30);
   assert.equal(f.fm.timeEntries[0].totalTimeSpent, 120);
  } finally { Date.now = original; }
 }
});

test("a failed consolidated resume keeps the pause available for retry", async () => {
 const f = fixture(); f.plugin.settings.data.pomodoroStoreNewEntryForPause = false;
 const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
  now += 60_000; await manager.pause(); const entry = f.fm.timeEntries[1]; f.fm.timeEntries = [];
  now += 30_000; await manager.resume(); assert.equal(manager.state.runningSince, undefined);
  f.fm.timeEntries = [entry]; now += 10_000; await manager.resume();
  assert.equal(f.fm.timeEntries[1].pauseTotal, 40); await manager.stop();
  assert.equal(f.fm.timeEntries[0].totalTimeSpent, 60);
 } finally { Date.now = original; }
});

test("completion after reload closes at the deadline and returns to focus", async () => {
 const f = fixture(); const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.setDuration(1); await manager.start("note.md");
  now += 120000; const restored = new PomodoroManager(f.plugin); restored.initialize(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.fm.timeEntries[1].endTime, "2026-12-01T07:01:00.000Z");
  assert.equal(restored.state.active, false); assert.equal(restored.state.completed, 1);
 } finally { Date.now = original; }
});

test("rejects non task notes, existing tracking and malformed entries without losing data", async () => {
 const f = fixture(); const manager = new PomodoroManager(f.plugin); manager.initialize();
 f.fm.tags = []; await manager.start("note.md"); assert.equal(manager.state.active, false); assert.equal(f.fm.timeEntries, undefined);
 f.fm.tags = ["taskNote"]; f.fm.timeEntries = "bad"; await manager.start("note.md"); assert.equal(f.fm.timeEntries, "bad");
 f.fm.timeEntries = [{ startTime: "existing" }]; await manager.start("note.md"); assert.deepEqual(f.fm.timeEntries, [{ startTime: "existing" }]);
 assert.ok(notices.length >= 3);
});

test("rename follows a moved folder and stop preserves earlier entries", async () => {
 const f = fixture(); f.fm.timeEntries = [{startTime: "2026-01-01T00:00:00.000Z", endTime: "2026-01-01T00:30:00.000Z", note: "prior"}];
 f.file.path = "folder/note.md";
 const manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("folder/note.md");
 f.file.path = "moved/note.md"; f.task.filePath = "moved/note.md"; manager.rename("folder", "moved"); await manager.stop();
 assert.equal(f.fm.timeEntries.length, 3); assert.equal(f.fm.timeEntries[1].note, "prior"); assert.ok(f.fm.timeEntries[2].endTime);
});

test("a failed pause preserves the running session for recovery", async () => {
 const f = fixture(); const manager = new PomodoroManager(f.plugin); manager.initialize(); await manager.start("note.md");
 const originalEntry = f.fm.timeEntries[1]; f.fm.timeEntries = []; await manager.pause();
 assert.equal(manager.state.active, true); assert.notEqual(manager.state.runningSince, undefined);
 f.fm.timeEntries = [originalEntry]; await manager.pause(); assert.equal(manager.state.runningSince, undefined); assert.ok(f.fm.timeEntries[1].endTime);
});


test("focus estimate uses configured default, valid ranges and durations without a 180 minute cap", () => {
 const initial = 40;
 const timeMode = "startAndEndTime", durationMode = "duration";
 assert.equal(focusMinutes(undefined, initial, timeMode), 40);
 assert.equal(focusMinutes({time:"09:00 - 10:30"}, initial, timeMode), 90);
 assert.equal(focusMinutes({time:"1:15 pm - 3:00 pm"}, initial, timeMode), 105);
 assert.equal(focusMinutes({duration:240}, initial, timeMode), 240);
 assert.equal(focusMinutes({time:"09:00 - 10:00",duration:120}, initial, timeMode), 60);
 assert.equal(focusMinutes({time:"09:00 - 10:00",duration:120}, initial, durationMode), 120);
 for (const time of ["09:00", "09:00 - 08:00", "bad - 12:00", "08:70 - 10:00"]) assert.equal(focusMinutes({time}, initial, timeMode), 40);
 assert.equal(focusMinutes({duration:0}, initial, durationMode), 40);
});

test("selecting and clearing a task updates the initial timer without resetting a running session", async () => {
 const f = fixture(); f.plugin.settings.data.pomodoroInitialDuration = 35; f.task.duration = 210;
 const manager = new PomodoroManager(f.plugin); manager.initialize();
 assert.equal(manager.state.duration, 35 * 60);
 manager.selectTask("note.md"); assert.equal(manager.state.duration, 210 * 60);
 manager.setDuration(211); manager.refreshWorkDuration(); assert.equal(manager.state.duration, 211 * 60);
 await manager.start("note.md"); f.task.duration = 75; manager.refreshWorkDuration(); assert.equal(manager.state.duration, 211 * 60);
 await manager.stop(); assert.equal(manager.state.duration, 75 * 60);
 manager.selectTask(); assert.equal(manager.state.duration, 35 * 60);
});

test("task selector candidates require task-note frontmatter", () => {
 const f = fixture(); f.plugin.vaultScanner.tasksCache.Pending.inline = [{title:"inline",filePath:"inline.md",tags:["taskNote"]}];
 assert.deepEqual(taskNotes(f.plugin).map(task => task.filePath), ["note.md"]);
 f.fm.tags = []; assert.deepEqual(taskNotes(f.plugin), []);
});

test("selection and estimate survive reopening and session completion", async () => {
 const f = fixture(); f.task.time = "10:00 - 11:20"; const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 try {
  let manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
  manager = new PomodoroManager(f.plugin); manager.initialize(); assert.equal(manager.state.selectedTaskPath, "note.md"); assert.equal(manager.state.remaining, 80 * 60);
  await manager.start("note.md"); now += 80 * 60000; await manager.tick(); assert.equal(manager.state.active, false);
  assert.equal(manager.state.selectedTaskPath, "note.md"); assert.equal(manager.state.remaining, 80 * 60);
 } finally { Date.now = original; }
});

test("updated estimates and default setting refresh only an idle work timer", async () => {
 const f = fixture(); const manager = new PomodoroManager(f.plugin); manager.initialize();
 f.plugin.settings.data.pomodoroInitialDuration = 45; manager.refreshWorkDuration(); assert.equal(manager.state.remaining, 45 * 60);
 f.task.time = "10:00 - 11:30"; manager.selectTask("note.md"); assert.equal(manager.state.remaining, 90 * 60);
 f.task.time = "10:00 - 12:00"; manager.refreshWorkDuration(); assert.equal(manager.state.remaining, 120 * 60);
 await manager.start("note.md"); f.task.time = "10:00 - 13:00"; manager.refreshWorkDuration(); assert.equal(manager.state.duration, 120 * 60);
 await manager.stop(); assert.equal(manager.state.duration, 180 * 60);
});

test("selection and duration cannot change while a start is being written", async () => {
 const f = fixture(); let release; f.plugin.app.fileManager.processFrontMatter = (_file, callback) => new Promise(resolve => { release = () => { callback(f.fm); resolve(); }; });
 f.task.duration = 45; const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
 const starting = manager.start("note.md"); assert.equal(manager.isBusy, true);
 manager.selectTask(); manager.setDuration(50); assert.equal(manager.state.selectedTaskPath, "note.md"); assert.equal(manager.state.duration, 45 * 60);
 await Promise.resolve(); release(); await starting; assert.equal(manager.state.taskPath, "note.md"); assert.equal(manager.isBusy, false);
});

test("legacy timestamps backfill the requested totals without counting an open session", () => {
 const rows = [
  { startTime: "2026-12-01T07:41:45.963Z", endTime: "2026-12-01T07:42:09.011Z" },
  { startTime: new Date("2026-12-01T07:42:19.322Z"), endTime: "2026-12-01T13:31:03.075+05:30" },
  { startTime: "2026-12-01T08:01:06.338Z" },
 ];
 const open = readTimeEntries(rows);
 assert.deepEqual(open[0], { totalTimeSpent: 1146 });
 assert.equal(open[2].endTime, "2026-12-01T08:01:03.075Z");
 rows[2].endTime = "2026-12-01T09:10:03.075Z";
 const closed = readTimeEntries([{ totalTimeSpent: 123 }, ...rows, { startTime: "bad" }, { startTime: rows[0].endTime, endTime: rows[0].startTime }]);
 assert.deepEqual(closed[0], { totalTimeSpent: 5282 });
 assert.equal(closed.length, 4);
});

test("actual time uses local dates and splits individual sessions at midnight independently of scheduled dates", () => {
 const task = { id: "note", title: "Unscheduled", timeEntries: readTimeEntries([
  { startTime: "2026-12-02T04:45:00.000Z", endTime: "2026-12-02T05:15:00.000Z" },
  { startTime: "2026-12-02T05:20:00.000Z" },
 ]) };
 const now = new Date("2026-12-02T05:40:00.000Z");
 const result = actualTimeByDay([task], [new Date(2026, 11, 1), new Date(2026, 11, 2)], now);
 const fields = entries => entries.map(e => [e.startMinutes, e.endMinutes, e.timeLabel]);
 assert.deepEqual(fields(result.get("2026-12-01")), [[1425, 1440, "23:45 – 24:00"]]);
 assert.deepEqual(fields(result.get("2026-12-02")), [[0, 15, "00:00 – 00:15"], [20, 40, "00:20 – In progress"]]);
 assert.equal(Object.fromEntries(calendarCardDetails(result.get("2026-12-01")[0], +now))["Time spent"], "30m 0s");
 assert.equal(Object.fromEntries(calendarCardDetails(result.get("2026-12-02")[1], +now))["Time spent"], "20m 0s");
});

test("five-minute adjustments leave the mapped estimate unchanged and preserve elapsed focus through pause", async () => {
 const f = fixture();
 f.plugin.settings.data.taskProperties.push({key:"time",id:"interval"});
 f.task.time = f.fm.interval = "10:15 - 10:45";
 const original = Date.now; let now = +new Date(2026, 11, 2, 10, 20); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
  await manager.start("note.md"); now += 120000;
  await manager.adjustDuration(5);
  assert.equal(f.fm.interval, "10:15 - 10:45"); assert.equal(manager.remaining(), 33 * 60);
  await manager.pause(); now += 180000; await manager.adjustDuration(-5);
  assert.equal(f.fm.interval, "10:15 - 10:45"); assert.equal(manager.remaining(), 28 * 60);
  assert.equal(f.fm.timeEntries[0].totalTimeSpent, 120);
 } finally { Date.now = original; }
});

test("scheduled end stops a late start and retains the task while the elapsed duration limit is disabled", async () => {
 const f = fixture();
 Object.assign(f.plugin.settings.data, {pomodoroAutoStopTaskOnEndTime:true,pomodoroAutoStopTaskOnDurationComplete:false,timeEstimateProperty:"duration",universalDate:"scheduledDate"});
 f.plugin.settings.data.taskProperties.push({key:"scheduledDate",type:"date-time"});
 f.task.scheduledDate = +new Date(2026, 11, 2, 10, 15); f.task.duration = f.fm.duration = 30;
 const original = Date.now; let now = +new Date(2026, 11, 2, 10, 35); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
  await manager.start("note.md"); await manager.adjustDuration(5); assert.equal(f.fm.duration, 30);
  now = +new Date(2026, 11, 2, 10, 51); await manager.tick();
  assert.equal(manager.state.active, false); assert.equal(manager.state.selectedTaskPath, "note.md");
  assert.equal(f.fm.timeEntries[1].endTime, new Date(2026, 11, 2, 10, 45).toISOString());
 } finally { Date.now = original; }
});

test("auto-selection shows a minute countdown and selects without starting or undoing Clear task", async () => {
 const f = fixture();
 f.plugin.settings.data.pomodoroAutoSelectNextTask = true;
 f.plugin.settings.data.taskProperties.push({key:"scheduledDate",type:"date"});
 f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "12:50 - 13:30";
 const original = Date.now; let now = +new Date(2026, 11, 2, 12, 20); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize();
  assert.equal(manager.nextTaskMinutes, 30); assert.equal(manager.state.selectedTaskPath, undefined);
  now += 30 * 60000; await manager.tick();
  assert.equal(manager.state.selectedTaskPath, "note.md"); assert.equal(manager.remaining(), 40 * 60);
  assert.equal(manager.state.active, false); assert.equal(f.fm.timeEntries, undefined);
  manager.selectTask(); await manager.tick(); assert.equal(manager.state.selectedTaskPath, undefined);
 } finally { Date.now = original; }
});

test("disabling both limits keeps tracking overtime until stopped manually", async () => {
 const f = fixture(); f.plugin.settings.data.pomodoroAutoStopTaskOnDurationComplete = false;
 const original = Date.now; let now = +new Date(2026, 11, 2, 10); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.setDuration(1);
  await manager.start("note.md"); now += 120000; await manager.tick();
  assert.equal(manager.state.active, true); assert.equal(manager.remaining(), -60);
  await manager.stop(); assert.equal(f.fm.timeEntries[0].totalTimeSpent, 120);
 } finally { Date.now = original; }
});

test("scheduled end stops a paused task without adding the paused time", async () => {
 const f = fixture(); f.plugin.settings.data.pomodoroAutoStopTaskOnEndTime = true;
 f.plugin.settings.data.taskProperties.push({key:"scheduledDate",type:"date"});
 f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "10:15 - 10:45";
 const original = Date.now; let now = +new Date(2026, 11, 2, 10, 35); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
  await manager.start("note.md"); now += 120000; await manager.pause();
  now += 8 * 60000; await manager.tick();
  assert.equal(manager.state.active, false); assert.equal(manager.state.selectedTaskPath, "note.md");
  assert.equal(f.fm.timeEntries[0].totalTimeSpent, 120);
 } finally { Date.now = original; }
});


test("new vault defaults select scheduled tasks, keep tracking after the estimate, and use the assigned calendar", async () => {
 const { pomodoroAutoSelectNextTask, pomodoroAutoStopTaskOnDurationComplete, pomodoroAutoStopTaskOnEndTime, calendarView: { calendarTimeDisplay } } = DEFAULT_SETTINGS.data;
 assert.deepEqual({ pomodoroAutoSelectNextTask, pomodoroAutoStopTaskOnDurationComplete, pomodoroAutoStopTaskOnEndTime, calendarTimeDisplay }, {
  pomodoroAutoSelectNextTask: true, pomodoroAutoStopTaskOnDurationComplete: false,
  pomodoroAutoStopTaskOnEndTime: false, calendarTimeDisplay: "assigned",
 });
 const f = fixture(); Object.assign(f.plugin.settings.data, { pomodoroAutoSelectNextTask, pomodoroAutoStopTaskOnDurationComplete, pomodoroAutoStopTaskOnEndTime });
 f.plugin.settings.data.taskProperties.push({ key: "scheduledDate", type: "date" });
 f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "12:50 - 13:30";
 const original = Date.now; let now = +new Date(2026, 11, 2, 12, 50); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize();
  assert.equal(manager.state.selectedTaskPath, "note.md");
  await manager.start("note.md"); now += 41 * 60000; await manager.tick();
  assert.equal(manager.state.active, true); assert.equal(manager.remaining(), -60);
  await manager.stop(); assert.equal(f.fm.timeEntries[0].totalTimeSpent, 41 * 60);
 } finally { Date.now = original; }
});

test("an automatic duration stop keeps the card for ten seconds and clears it even across a reload", async () => {
 const f = fixture();
 Object.assign(f.plugin.settings.data, {pomodoroAutoSelectNextTask: true, pomodoroAutoStopTaskOnDurationComplete: true, pomodoroAutoClearTaskOnStop: true});
 f.plugin.settings.data.taskProperties.push({key:"scheduledDate",type:"date"});
 f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "12:50 - 13:30";
 const original = Date.now; let now = +new Date(2026, 11, 2, 12, 50); Date.now = () => now;
 try {
  let manager = new PomodoroManager(f.plugin); manager.initialize(); manager.setDuration(1);
  await manager.start("note.md"); now += 60_000; await manager.tick();
  assert.equal(manager.state.active, false); assert.equal(manager.state.stopped, true);
  assert.equal(manager.state.selectedTaskPath, "note.md");
  manager.destroy();
  now += 9_999; manager = new PomodoroManager(f.plugin); manager.initialize();
  assert.equal(manager.state.selectedTaskPath, "note.md");
  now += 1; await manager.tick(); assert.equal(manager.state.selectedTaskPath, undefined);
  await manager.tick(); assert.equal(manager.state.selectedTaskPath, undefined);
  assert.equal(f.fm.timeEntries[0].totalTimeSpent, 60);
 } finally { Date.now = original; }
});

test("an automatic scheduled stop clears after ten seconds, but a manual stop retains the task", async () => {
 for (const manual of [false, true]) {
  const f = fixture();
  Object.assign(f.plugin.settings.data, {pomodoroAutoStopTaskOnEndTime: true, pomodoroAutoStopTaskOnDurationComplete: false, pomodoroAutoClearTaskOnStop: true});
  f.plugin.settings.data.taskProperties.push({key:"scheduledDate",type:"date"});
  f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "12:00 - 13:00";
  const original = Date.now; let now = +new Date(2026, 11, 2, 12, 59); Date.now = () => now;
  try {
   const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
   await manager.start("note.md");
   now += 60_000;
   if (manual) await manager.stop(); else await manager.tick();
   assert.equal(manager.state.active, false); assert.equal(manager.state.selectedTaskPath, "note.md");
   now += 10_000; await manager.tick();
   assert.equal(manager.state.selectedTaskPath, manual ? "note.md" : undefined);
   assert.equal(f.fm.timeEntries[0].totalTimeSpent, 60);
  } finally { Date.now = original; }
 }
});

test("restarting the selected task cancels its pending auto-clear", async () => {
 const f = fixture(); f.plugin.settings.data.pomodoroAutoClearTaskOnStop = true;
 const original = Date.now; let now = +new Date(2026, 11, 2, 12); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.selectTask("note.md");
  manager.setDuration(1); await manager.start("note.md"); now += 60_000; await manager.tick();
  now += 5_000; await manager.start("note.md"); now += 5_000; await manager.tick();
  assert.equal(manager.state.active, true); assert.equal(manager.state.selectedTaskPath, "note.md");
  await manager.stop(); now += 10_000; await manager.tick();
  assert.equal(manager.state.selectedTaskPath, "note.md");
 } finally { Date.now = original; }
});

test("a restored legacy break and a completed standalone timer both return to idle focus", async () => {
 const f = fixture();
 f.plugin.app.saveLocalStorage("task-board-pomodoro-state", {phase:"short-break", duration:300, remaining:300, active:true, runningSince:Date.now(), completed:2, completedDay:"2026-12-2"});
 const original = Date.now; let now = +new Date(2026, 11, 2, 12); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize();
  assert.equal(manager.state.active, false); assert.equal(manager.state.completed, 2); assert.equal(manager.remaining(), 25 * 60);
  manager.setDuration(1); await manager.start(); now += 60_000; await manager.tick();
  assert.equal(manager.state.active, false); assert.equal(manager.state.completed, 3); assert.equal(manager.remaining(), 25 * 60);
 } finally { Date.now = original; }
});

test("scheduled start respects reminder delivery, starts the task on demand, and deduplicates across reload", async () => {
 const f = fixture();
 Object.assign(f.plugin.settings.data, { pomodoroNotifyOnTaskStart: true, universalDate: "scheduledDate" });
 f.task.scheduledDate = +new Date(2026, 11, 2); f.task.time = "10:15 - 10:45";
 const original = Date.now; let now = +new Date(2026, 11, 2, 10, 14); Date.now = () => now;
 try {
  const sent = [];
  let manager = new PomodoroManager(f.plugin, (...args) => sent.push(args)); manager.initialize();
  now += 60_000; await manager.tick(); assert.equal(sent.length, 0);
  f.plugin.settings.data.reminderDelivery = true;
  await manager.tick(); await manager.tick();
  assert.equal(sent.length, 1); assert.equal(sent[0][2], "start"); assert.equal(manager.state.active, false);
  assert.equal(await sent[0][3](), true);
  assert.equal(manager.state.taskPath, "note.md"); assert.equal(manager.state.duration, 30 * 60);
  await manager.stop(); manager.destroy();
  manager = new PomodoroManager(f.plugin, (...args) => sent.push(args)); manager.initialize();
  assert.equal(sent.length, 1);
 } finally { Date.now = original; }
});

test("duration notification excludes pauses, ignores local adjustments, and cannot stop a later session", async () => {
 const f = fixture();
 Object.assign(f.plugin.settings.data, { reminderDelivery: true, pomodoroNotifyOnDurationComplete: true, pomodoroAutoStopTaskOnDurationComplete: false });
 f.task.duration = 5;
 const original = Date.now; let now = +new Date(2026, 11, 2, 10); Date.now = () => now;
 try {
  const sent = [];
  const manager = new PomodoroManager(f.plugin, (...args) => sent.push(args)); manager.initialize();
  manager.selectTask("note.md"); await manager.start("note.md"); await manager.adjustDuration(5);
  now += 120_000; await manager.pause(); now += 600_000;
  await manager.tick(); assert.equal(sent.length, 0);
  await manager.resume(); now += 180_000;
  await manager.tick(); await manager.tick();
  assert.equal(sent.length, 1); assert.equal(sent[0][2], "complete"); assert.equal(manager.state.active, true);
  assert.equal(await sent[0][3](), true); assert.equal(manager.state.active, false);
  now += 60_000; await manager.start("note.md");
  assert.equal(await sent[0][3](), true); assert.equal(manager.state.active, true);
 } finally { Date.now = original; }
});

test("concurrent task sessions restore independently and stopping one leaves the other open", async () => {
 const f = fixture();
 f.plugin.saveSettings = async () => {};
 f.plugin.settings.data.pomodoroStoreNewEntryForPause = false;
 const second = new TFile("second.md");
 const secondFm = { tags: ["taskNote"] };
 const fmFor = file => file === second ? secondFm : f.fm;
 const { vault, metadataCache, fileManager } = f.plugin.app;
 vault.getAbstractFileByPath = vault.getFileByPath = path => path === f.file.path ? f.file : path === second.path ? second : null;
 metadataCache.getFileCache = file => ({ frontmatter: fmFor(file) });
 fileManager.processFrontMatter = async (file, update) => update(fmFor(file));
 const secondTask = { id: "2", legacyId: "second", filePath: second.path, title: "Second" };
 f.task.legacyId = "first";
 f.plugin.vaultScanner.tasksCache.Pending[second.path] = [secondTask];
 const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 let sessions;
 try {
  sessions = new PomodoroSessions(f.plugin);
  await sessions.primary.start(f.file.path);
  now += 10_000;
  const starting = sessions.startTask(second.path);
  assert.equal(await sessions.startTask(second.path), undefined);
  const secondManager = await starting;
  assert.equal(await sessions.startTask(second.path), secondManager);
  assert.equal(secondFm.timeEntries.length, 2);
  assert.deepEqual(sessions.entries.map(({ taskId, filePath }) => [taskId, filePath]), [["first", f.file.path], ["second", second.path]]);
  now += 60_000; await secondManager.pause();
  sessions.destroy(); sessions = new PomodoroSessions(f.plugin);
  assert.ok(sessions.active(f.file.path)?.state.runningSince);
  assert.equal(sessions.active(second.path)?.state.runningSince, undefined);
  assert.equal(sessions.task(sessions.entries[1]), secondTask);
  now += 20_000; await sessions.active(second.path).stop();
  assert.equal(secondFm.timeEntries[1].pauseTotal, 20);
  assert.equal(secondFm.timeEntries[1].endTime, new Date(now).toISOString());
  assert.equal(f.fm.timeEntries[1].endTime, undefined);
  assert.deepEqual(sessions.entries.map(entry => entry.taskId), ["first"]);
  const missing = sessions.entries[0];
  f.task.legacyId = "replacement";
  assert.equal(sessions.task(missing), undefined);
  await sessions.removeMissing(missing);
  assert.ok(f.fm.timeEntries[1].endTime);
  assert.equal(sessions.entries.length, 0);
 } finally { sessions?.destroy(); Date.now = original; }
});

test("the status countdown changes from rounded minutes to seconds in the final minute", () => {
 assert.deepEqual(statusCountdown(125), { rounded: 180, text: "3 min", delay: 5000 });
 assert.deepEqual(statusCountdown(61), { rounded: 120, text: "2 min", delay: 1000 });
 assert.deepEqual(statusCountdown(60), { rounded: 60, text: "60s", delay: 1000 });
 assert.equal(statusCountdown(0.5).text, "1s");
 assert.equal(statusCountdown(0).text, "0s");
});

test("the next scheduled task is available to the status bar without enabling auto-selection", async () => {
 const f = fixture();
 f.plugin.settings.data.pomodoroAutoSelectNextTask = false;
 f.plugin.settings.data.taskProperties.push({ key: "scheduledDate", type: "date" });
 f.task.scheduledDate = Date.UTC(2026, 11, 2, 12); f.task.time = "12:50 - 13:30";
 const original = Date.now; let now = +new Date(2026, 11, 2, 12, 49); Date.now = () => now;
 const manager = new PomodoroManager(f.plugin);
 try {
  manager.initialize();
  assert.equal(manager.nextTask?.task, f.task);
  assert.equal(manager.nextTask?.start, now + 60_000);
  now += 60_000; await manager.tick();
  assert.equal(manager.nextTask, undefined);
  assert.equal(manager.state.selectedTaskPath, undefined);
 } finally { manager.destroy(); Date.now = original; }
});

test("closing one of two Pomodoro surfaces keeps the displayed timer available", async () => {
 const f = fixture();
 f.plugin.saveSettings = async () => {};
 const sessions = new PomodoroSessions(f.plugin);
 try {
  const timer = sessions.forTask(f.file.path);
  sessions.attach(timer);
  sessions.attach(timer);
  sessions.detach(timer);
  await timer.start(f.file.path);
  assert.equal(sessions.active(f.file.path), timer);
  await timer.stop();
  const key = [...f.plugin.settings.data.activePomodoroSessions];
  assert.equal(key.length, 0);
  await timer.start(f.file.path);
  assert.equal(sessions.active(f.file.path), timer);
  await timer.stop();
  sessions.detach(timer);
 } finally { sessions.destroy(); }
});

test("manual Calendar time entries preserve an active timer and refresh the tracked total", async () => {
 const f = fixture();
 const day = new Date(2026, 11, 9, 12);
 f.fm.timeEntries = [
  { totalTimeSpent: 0 },
  { startTime: "2026-12-09T17:00:00.000Z", source: "active session" },
 ];
 await addCalendarTimeEntry(f.plugin, f.task, { day, start: 60 * 23 + 30, end: 1440 });
 assert.deepEqual(f.fm.timeEntries, [
  { totalTimeSpent: 1800 },
  { startTime: "2026-12-09T17:00:00.000Z", source: "active session" },
  { startTime: "2026-12-10T04:30:00.000Z", endTime: "2026-12-10T05:00:00.000Z" },
 ]);
 assert.equal(f.task.timeEntries[0].totalTimeSpent, 1800);
 f.fm.tags = [];
 await assert.rejects(addCalendarTimeEntry(f.plugin, f.task, { day, start: 30, end: 60 }), /Only task notes/);
 f.fm.tags = ["taskNote"];
 f.fm.timeEntries = "unrecognized";
 await assert.rejects(addCalendarTimeEntry(f.plugin, f.task, { day, start: 30, end: 60 }), /not a list/);
 assert.equal(f.fm.timeEntries, "unrecognized");
});

test("analytics records completed and stopped Pomodoros with focus time excluding pauses", async () => {
 const f = fixture(); const original = Date.now; let now = Date.parse("2026-12-01T07:00:00Z"); Date.now = () => now;
 try {
  const manager = new PomodoroManager(f.plugin); manager.initialize(); manager.setDuration(1); await manager.start("note.md");
  now += 30_000; await manager.pause(); now += 120_000; await manager.resume(); now += 30_000;
  await manager.stop();
  let history = f.plugin.app.loadLocalStorage("task-board-pomodoro-history");
  assert.equal(history.length, 1); assert.equal(history[0].completed, true); assert.equal(history[0].seconds, 60); assert.equal(history[0].taskTitle, "Note");
  await manager.start(); now += 10_000; await manager.stop();
  history = f.plugin.app.loadLocalStorage("task-board-pomodoro-history");
  assert.equal(history.length, 2); assert.equal(history[1].completed, false); assert.equal(history[1].seconds, 10);
 } finally { Date.now = original; }
});
