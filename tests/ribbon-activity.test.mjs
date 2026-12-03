import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({ entryPoints: ["src/services/reminders/RibbonActivity.ts"], bundle: true, platform: "node", format: "esm", write: false });
const { RibbonActivity } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const local = (hour, minute = 0) => new Date(2026, 0, 15, hour, minute).getTime();
const dateOnly = Date.UTC(2026, 0, 15, 12);
const task = (line, extra = {}) => ({ filePath: "note.md", legacyId: "", id: `id-${line}`, title: "Task", taskLocation: { startLine: line }, ...extra });

function fixture(initial = [], time = local(9)) {
  let now = time, tasks = initial, stored = {}, timer, nextId = 0, rendered;
  const deps = {
    getPendingTasks: () => tasks, getDateType: () => "date",
    loadShown: () => stored, saveShown: (v) => { stored = v; },
    render: (count, highlighted) => { rendered = [count, highlighted]; },
    now: () => now,
    setTimer: (fn, delay) => { timer = { fn, delay, id: ++nextId }; return nextId; },
    clearTimer: (id) => { if (timer?.id === id) timer = undefined; },
  };
  return { deps, setTasks: (v) => { tasks = v; }, advance: (v) => { now = v; timer.fn(); }, get state() { return rendered; }, get timer() { return timer; } };
}

test("recent reminders count once, expire after five minutes, and survive restart", () => {
  const a = task(1, { reminder: local(9) });
  const f = fixture([a]);
  let activity = new RibbonActivity(f.deps);
  activity.start();
  assert.deepEqual(f.state, [0, false]);
  activity.notified(a);
  assert.deepEqual(f.state, [1, true]);
  activity.stop();
  activity = new RibbonActivity(f.deps);
  activity.start();
  assert.deepEqual(f.state, [1, true]);
  f.advance(local(9, 5));
  assert.deepEqual(f.state, [0, false]);
  activity.stop();
  assert.equal(f.timer, undefined);
});

test("a delivered reminder remains highlighted through its task end, with overlapping active tasks counted once", () => {
  const a = task(1, { reminder: local(9), startDate: dateOnly, time: "9:30 - 10:30" });
  const b = task(2, { startDate: dateOnly, time: "9:00 - 10:00" });
  const f = fixture([a, b]);
  const activity = new RibbonActivity(f.deps);
  activity.start();
  assert.deepEqual(f.state, [1, false]);
  activity.notified(a);
  assert.deepEqual(f.state, [2, true]);
  f.advance(local(9, 30));
  assert.deepEqual(f.state, [2, true]);
  f.advance(local(10));
  assert.deepEqual(f.state, [1, true]);
  f.advance(local(10, 30));
  assert.deepEqual(f.state, [0, false]);
  activity.stop();
});

test("cache changes, completion and a changed reminder remove stale highlights", () => {
  const a = task(1, { reminder: local(9), startDate: dateOnly, time: "9:00-11:00" });
  const b = task(2, { reminder: local(9) });
  const f = fixture([a, b]);
  const activity = new RibbonActivity(f.deps);
  activity.start();
  activity.notified(a);
  activity.notified(b);
  f.setTasks([{ ...a, reminder: local(12) }]);
  activity.refresh();
  assert.deepEqual(f.state, [1, false]);
  f.setTasks([]);
  activity.refresh();
  assert.deepEqual(f.state, [0, false]);
  activity.stop();
});

test("handles overnight ranges and falls back to five minutes for invalid or already ended ranges", () => {
  const a = task(1, { reminder: local(23), startDate: dateOnly, time: "11:00 pm - 1:00 am" });
  const b = task(2, { reminder: local(23), startDate: dateOnly, time: "9:00 - 10:00" });
  const f = fixture([a, b], local(23));
  const activity = new RibbonActivity(f.deps);
  activity.start();
  activity.notified(a);
  activity.notified(b);
  f.advance(local(23, 5));
  assert.deepEqual(f.state, [1, true]);
  f.advance(new Date(2026, 0, 16, 1).getTime());
  assert.deepEqual(f.state, [0, false]);
  activity.stop();
});
