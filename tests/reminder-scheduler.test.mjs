import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({ entryPoints: ["src/services/reminders/ReminderScheduler.ts"], bundle: true, platform: "node", format: "esm", write: false });
const { ReminderScheduler } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

function fixture(initial = []) {
  let now = 1000, tasks = initial, enabled = true, stored = [], timer, nextId = 0;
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

test("disabled mode retains overdue reminders, enabling applies immediately, and sleep is caught up", () => {
  const f = fixture([task("Past", 500), task("Future", 3000, 2), task("Invalid", NaN, 3)]);
  f.setEnabled(false);
  const scheduler = new ReminderScheduler(f.deps);
  scheduler.start();
  assert.deepEqual(f.shown, []);
  f.setEnabled(true);
  scheduler.refresh();
  assert.deepEqual(f.shown, ["Past"]);
  f.advance(5000);
  assert.deepEqual(f.shown, ["Past", "Future"]);
  scheduler.stop();
});
