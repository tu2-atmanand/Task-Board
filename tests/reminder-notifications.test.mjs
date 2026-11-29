import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  stdin: { contents: 'export { startReminderNotifications } from "./src/services/reminders/ReminderNotifications.ts"; export { eventEmitter } from "./src/services/EventEmitter.ts";', resolveDir: process.cwd() },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-stub", setup(build) {
    build.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "mock" }));
    build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: 'export const Platform = globalThis.testPlatform; export class Notice { constructor(body) { globalThis.testNotices.push(body); } }', loader: "js" }));
  } }],
});
globalThis.testPlatform = { isDesktop: true };
globalThis.testNotices = [];
const system = [], listeners = new Map(), timers = new Map();
let nextTimer = 0;
globalThis.window = {
  require: () => ({ remote: { Notification: class { constructor(options) { this.options = options; } show() { system.push(this.options); } } } }),
  setTimeout: (fn) => { timers.set(++nextTimer, fn); return nextTimer; },
  clearTimeout: (id) => timers.delete(id),
  addEventListener: (name, fn) => listeners.set(name, fn),
  removeEventListener: (name) => listeners.delete(name),
};
const { startReminderNotifications, eventEmitter } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const task = (line) => ({ id: "random", legacyId: "", title: `Task ${line}`, filePath: "note.md", taskLocation: { startLine: line }, reminder: 1 });

test("connects settings and cache updates to system delivery, mobile fallback and cleanup", () => {
  const stored = new Map(), rendered = [];
  const plugin = { settings: { data: { reminderDelivery: "off" } }, vaultScanner: { tasksCache: { Pending: { "note.md": [task(1)] } } }, app: { loadLocalStorage: (key) => stored.get(key), saveLocalStorage: (key, value) => { stored.set(key, value); } }, setRibbonActivity: (count, highlighted) => rendered.push([count, highlighted]) };
  const stop = startReminderNotifications(plugin);
  assert.equal(system.length, 0);
  plugin.settings.data.reminderDelivery = "system";
  eventEmitter.emit("REMINDER_DELIVERY_CHANGED");
  assert.deepEqual(system, [{ title: "Task Board", body: "Task 1\nnote.md" }]);
  assert.deepEqual(rendered.at(-1), [1, true]);
  globalThis.testPlatform.isDesktop = false;
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(2));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.deepEqual(globalThis.testNotices, ["Task 2\nnote.md"]);
  assert.deepEqual(rendered.at(-1), [2, true]);
  stop();
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(3));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(globalThis.testNotices.length, 1);
  assert.equal(timers.size, 0);
  assert.equal(listeners.size, 0);
  assert.deepEqual(rendered.at(-1), [0, false]);
});
