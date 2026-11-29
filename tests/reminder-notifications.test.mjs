import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  stdin: { contents: 'export { startReminderNotifications } from "./src/services/reminders/ReminderNotifications.ts"; export { eventEmitter } from "./src/services/EventEmitter.ts";', resolveDir: process.cwd() },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-stub", setup(build) {
    const stubs = {
      obsidian: 'export const Platform = globalThis.testPlatform; export class Notice { constructor(body) { globalThis.testNotices.push(body); } }',
      i18next: 'export const t = key => key;',
      'DateTimePickerModal.js': 'export class DateTimePickerModal { open() { globalThis.picker = this; } close() { this.onClosed?.(); } }',
      'DateTimeCalculations.js': 'export const formatDateTimeAsPerSettings = date => date.toISOString(); export const parseDateTimeValue = value => new Date(value); export const getDateTimeEpochFromDateValue = date => date.getTime();',
      'UserTaskEvents.js': 'export const updateTaskItemStatus = (...args) => globalThis.completeTask(...args);',
      'TaskContentFormatter.js': 'export const sanitizeTaskProperty = (_, title, key, date) => title + " " + date.toISOString();',
      'TaskNoteUtils.js': 'export const getCustomFrontmatterKey = () => "reminder"; export const isTaskNotePresentInTags = () => false;',
    };
    build.onResolve({ filter: /^(obsidian|i18next)$|(?:DateTimePickerModal|DateTimeCalculations|UserTaskEvents|TaskContentFormatter|TaskNoteUtils)\.js$/ }, (args) => ({ path: args.path.split("/").at(-1), namespace: "mock" }));
    build.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  } }],
});
globalThis.testPlatform = { isDesktop: true };
globalThis.testNotices = [];
function element(parent, text) {
  const node = { text, children: [], events: {}, disabled: false };
  node.createEl = (_, options) => element(node, options.text);
  node.createDiv = () => element(node);
  node.addEventListener = (event, fn) => { node.events[event] = fn; };
  node.remove = () => { if (parent) parent.children = parent.children.filter(child => child !== node); };
  parent?.children.push(node);
  return node;
}
globalThis.document = { body: element() };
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
  assert.deepEqual(system, [{ title: "Task Board", body: "Task 1\nnote.md", timeoutType: "default" }]);
  assert.deepEqual(rendered.at(-1), [1, true]);
  plugin.settings.data.keepSystemNotificationOnScreen = true;
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(4));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(system.at(-1).timeoutType, "never");
  globalThis.testPlatform.isDesktop = false;
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(2));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(document.body.children[0].children[0].children[0].text, "Task 2");
  assert.deepEqual(rendered.at(-1), [3, true]);
  stop();
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(3));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(document.body.children.length, 0);
  assert.equal(timers.size, 0);
  assert.equal(listeners.size, 0);
  assert.deepEqual(rendered.at(-1), [0, false]);
});

test("toast actions dismiss, snooze through the picker, and complete via the status handler", async () => {
  const pending = [task(1), task(2), task(3)];
  const file = { path: "note.md" };
  let contents = "Task 1\nTask 2\nTask 3";
  const plugin = {
    settings: { data: { reminderDelivery: "notice", customStatuses: [{type: "DONE", symbol: "x"}] } },
    vaultScanner: { tasksCache: { Pending: { "note.md": pending } } },
    app: { loadLocalStorage: () => null, saveLocalStorage() {}, vault: {
      getFileByPath: () => file,
      process: async (_, edit) => { contents = edit(contents); },
    } },
    realTimeScanner: { async processAllUpdatedFiles() {} },
    setRibbonActivity() {},
  };
  globalThis.completeTask = async (_, current, updated, status) => {
    assert.equal(current.title, "Task 3");
    assert.equal(updated, current);
    assert.equal(status, "x");
    pending.pop();
    eventEmitter.emit("TASKS_CACHE_UPDATED");
  };
  const stop = startReminderNotifications(plugin);
  try {
    const cards = document.body.children[0];
    const click = (index, action) => cards.children[index].children[2].children[action].events.click();
    click(0, 2);
    eventEmitter.emit("TASKS_CACHE_UPDATED");
    assert.equal(cards.children.length, 2);
    click(0, 1);
    globalThis.picker.onDateTimeSelected("2090-01-15T10:30");
    globalThis.picker.close();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(contents, /^Task 1\nTask 2 2090-01-15T[^\n]+\nTask 3$/);
    assert.equal(cards.children.length, 1);
    click(0, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.body.children.length, 0);
    assert.deepEqual(globalThis.testNotices, []);
  } finally {
    stop();
  }
});
