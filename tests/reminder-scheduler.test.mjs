import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

process.env.TZ = "Asia/Kolkata";
const result = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { ReminderScheduler } from "./src/services/reminders/ReminderScheduler.ts";
    export { getReminderEpoch, formatDateTimeAsPerSettings } from "./src/utils/DateTimeCalculations.ts";
  ` },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{name: "date-host-stubs", setup(builder) {
    builder.onResolve({filter: /^(obsidian|.*BugReporter\.js)$/}, args => ({path: args.path, namespace: "stub"}));
    builder.onLoad({filter: /.*/, namespace: "stub"}, () => ({contents: "export const moment = {}; export const bugReporterManagerInsatance = {addToLogs() {}};"}));
  }}],
});
const { ReminderScheduler, getReminderEpoch, formatDateTimeAsPerSettings } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

function fixture(initial = [], start = 1000) {
  let now = start, tasks = initial, enabled = true, stored = [], timer, nextId = 0;
  const shown = [];
  const deps = {
    getPendingTasks: () => tasks,
    isEnabled: () => enabled,
    deliver: (task) => shown.push(task.title),
    loadDelivered: () => stored,
    saveDelivered: (keys) => { stored = keys; },
    now: () => now,
    setTimer: (fn, delay) => { timer = { fn, delay, id: ++nextId }; return nextId; },
    clearTimer: (id) => { if (timer?.id === id) timer = undefined; },
  };
  return { deps, shown, setTasks: (v) => { tasks = v; }, setEnabled: (v) => { enabled = v; }, advance: (v) => { now = v; timer.fn(); }, get timer() { return timer; } };
}
function task(title, reminder, line = 1) {
  return { id: "random", legacyId: "", title, reminder, filePath: "note.md", taskLocation: { startLine: line }, status: " " };
}

test("fires at the reminder time once, and preserves delivery across restart and rescan", () => {
  const f = fixture([task("First", 2500)]);
  let scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  assert.equal(f.timer.delay, 1500);
  assert.deepEqual(f.shown, []);
  f.advance(2500);
  assert.deepEqual(f.shown, ["First"]);
  f.setTasks([{ ...task("Edited title", 2500), id: "new random id" }]);
  scheduler.refresh();
  scheduler.stop();
  scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  assert.equal(f.shown.length, 1);
  scheduler.stop();
  assert.equal(f.timer, undefined);
});

test("edits, removal and completion cancel or reschedule reminders", () => {
  const f = fixture([task("First", 2000), task("Second", 1500, 2)]);
  const scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  f.setTasks([task("First", 4000)]);
  scheduler.refresh();
  f.advance(2000);
  assert.deepEqual(f.shown, []);
  f.advance(4000);
  assert.deepEqual(f.shown, ["First"]);
  f.setTasks([]); // completed tasks leave Pending
  scheduler.refresh();
  f.setTasks([task("First", 4000)]);
  scheduler.refresh();
  assert.equal(f.shown.length, 2);
  scheduler.stop();
});

test("first-seen overdue reminders stay silent and scheduled reminders catch up after sleep", () => {
  const f = fixture([task("Past", 500), task("Future", 3000, 2), task("Invalid", NaN, 3)]);
  f.setEnabled(false);
  const scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  assert.deepEqual(f.shown, []);
  f.setEnabled(true);
  scheduler.refresh();
  assert.deepEqual(f.shown, []);
  f.advance(5000);
  assert.deepEqual(f.shown, ["Future"]);
  scheduler.stop();
});

test("waits for 00:10 in IST and skips a new reminder scanned at 00:15", () => {
  const due = getReminderEpoch("2026-11-29T00:10");
  assert.equal(due, Date.parse("2026-11-29T00:10+05:30"));
  assert.equal(getReminderEpoch("2026-11-29T00:00"), Date.parse("2026-11-29T00:00+05:30"));
  assert.equal(getReminderEpoch("2026-11-29T00:10Z"), Date.parse("2026-11-29T00:10Z"));
  assert.equal(formatDateTimeAsPerSettings(new Date("2026-11-29T12:00Z"), undefined, true), "2026-11-29T17:30");
  const existing = task("Scheduled", due);
  const f = fixture([existing], Date.parse("2026-11-29T00:04+05:30"));
  const scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  assert.deepEqual(f.shown, []);
  f.advance(due - 1);
  assert.equal(f.timer.delay, 1);
  assert.deepEqual(f.shown, []);
  f.advance(due);
  assert.deepEqual(f.shown, ["Scheduled"]);
  f.setTasks([existing, task("Already overdue", due, 2)]);
  f.advance(Date.parse("2026-11-29T00:15+05:30"));
  assert.deepEqual(f.shown, ["Scheduled"]);
  scheduler.stop();
});

test("task-note reminders schedule independently, follow their anchor, and keep IDs at the same instant", () => {
  const start = Date.parse("2030-01-01T10:00:00Z");
  const note = task("Note", [
    { id: "first", type: "relative", relatedTo: "due", offset: "-PT15M" },
    { id: "second", type: "absolute", absoluteTime: "2030-01-01T10:45:00Z" },
    { id: "third", type: "relative", relatedTo: "customDate", offset: "PT30M" },
    { id: "invalid", type: "relative", relatedTo: "missing", offset: "PT1H" },
  ]);
  note.dueDate = Date.parse("2030-01-01T11:00:00Z");
  note.customDate = Date.parse("2030-01-01T10:15:00Z");
  const f = fixture([note], start);
  f.deps.getDateType = () => "dateTime";
  const ids = [];
  f.deps.deliver = (_, time, reminder) => ids.push([time, reminder.id]);
  const scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  assert.equal(f.timer.delay, 60_000);
  f.advance(Date.parse("2030-01-01T10:45:00Z"));
  assert.deepEqual(ids.map(x => x[1]), ["first", "second", "third"]);
  scheduler.refresh();
  assert.equal(ids.length, 3);
  f.setTasks([{ ...note, dueDate: Date.parse("2030-01-01T12:00:00Z") }]);
  scheduler.refresh();
  f.advance(Date.parse("2030-01-01T11:45:00Z"));
  assert.equal(ids.at(-1)[1], "first");
  scheduler.stop();
});

test("date-only anchors use local midnight and invalid ISO offsets are ignored", () => {
  const note = task("Note", [
    { id: "date", type: "relative", relatedTo: "scheduled", offset: "-P1DT30M" },
    { id: "bad", type: "relative", relatedTo: "scheduled", offset: "nonsense" },
  ]);
  note.scheduledDate = Date.UTC(2030, 0, 4, 12);
  const now = Date.parse("2030-01-02T20:00:00+05:30");
  const f = fixture([note], now);
  f.deps.getDateType = () => "date";
  const shown = [];
  f.deps.deliver = (_, timestamp, reminder) => shown.push([timestamp, reminder.id]);
  const scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  const expected = Date.parse("2030-01-02T23:30:00+05:30");
  f.advance(expected);
  assert.deepEqual(shown, [[expected, "date"]]);
  scheduler.stop();
});
