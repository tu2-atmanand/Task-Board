import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  stdin: { contents: 'export { startReminderNotifications } from "./src/services/reminders/ReminderNotifications.ts"; export { SessionReminders } from "./src/services/reminders/SessionReminders.ts"; export { eventEmitter } from "./src/services/EventEmitter.ts";', resolveDir: process.cwd() },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-stub", setup(build) {
    const stubs = {
      obsidian: 'export const Platform = globalThis.testPlatform; export const setIcon = () => {}; export const parseYaml = JSON.parse; export const stringifyYaml = JSON.stringify; export class Notice { constructor(body) { globalThis.testNotices.push(body); } }',
      i18next: 'export const t = key => key;',
      'DateTimePickerModal.js': 'export class DateTimePickerModal { open() { globalThis.picker = this; } close() { this.onClosed?.(); } }',
      'DateTimeCalculations.js': 'export const formatDateTimeAsPerSettings = date => date.toISOString(); export const getReminderEpoch = value => new Date(value).getTime();',
      'UserTaskEvents.js': 'export const openFileAndHighlightTask = (...args) => globalThis.openTask(...args); export const updateTaskItemStatus = (...args) => globalThis.completeTask(...args);',
      'TaskContentFormatter.js': 'export const sanitizeTaskProperty = (_, title, key, date) => title + " " + date.toISOString();',
      'TaskNoteUtils.js': 'export const getCustomFrontmatterKey = () => "reminder"; export const isTaskNotePresentInTags = () => false;',
    };
    build.onResolve({ filter: /^(obsidian|i18next)$|(?:DateTimePickerModal|DateTimeCalculations|UserTaskEvents|TaskContentFormatter|TaskNoteUtils)\.js$/ }, (args) => ({ path: args.path.split("/").at(-1), namespace: "mock" }));
    build.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
  } }],
});
globalThis.testPlatform = { isDesktop: true };
globalThis.testNotices = [];

let now = 1;
Date.now = () => now;
function element(parent, text) {
  const node = { text, children: [], events: {}, disabled: false };
  Object.defineProperty(node, "childElementCount", { get: () => node.children.length });
  node.createEl = (_, options) => element(node, options.text);
  node.createDiv = () => element(node);
  node.addEventListener = (event, fn) => { node.events[event] = fn; };
  node.remove = () => { if (parent) parent.children = parent.children.filter(child => child !== node); };
  parent?.children.push(node);
  return node;
}
globalThis.document = { body: element() };
const system = [], native = [], listeners = new Map(), timers = new Map();
let nextTimer = 0;
globalThis.window = {
  require: () => ({ remote: { Notification: class { constructor(options) { this.options = options; } show() { system.push(this.options); native.push(this); } on(_, listener) { this.onClose = listener; } close() { this.closed = true; this.onClose?.({ reason: "applicationHidden" }); } } } }),
  setTimeout: (fn) => { timers.set(++nextTimer, fn); return nextTimer; },
  clearTimeout: (id) => timers.delete(id),
  addEventListener: (name, fn) => listeners.set(name, fn),
  removeEventListener: (name) => listeners.delete(name),
};
const { startReminderNotifications, SessionReminders, eventEmitter } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const task = (line) => ({ id: "random", legacyId: "", title: `Task ${line}`, filePath: "note.md", taskLocation: { startLine: line }, reminder: 1 });

test("connects settings and cache updates to system delivery, mobile fallback and cleanup", () => {
  const stored = new Map(), rendered = [];
  const plugin = { settings: { data: { reminderDelivery: false, showSystemNotification: true } }, vaultScanner: { tasksCache: { Pending: { "note.md": [task(1)] } } }, app: { loadLocalStorage: (key) => stored.get(key), saveLocalStorage: (key, value) => { stored.set(key, value); } }, setRibbonActivity: (count, highlighted) => rendered.push([count, highlighted]) };
  const reminders = new SessionReminders(plugin);
  const stop = startReminderNotifications(plugin, reminders);
  assert.equal(system.length, 0);
  assert.equal(reminders.pending.size, 0);
  plugin.settings.data.reminderDelivery = true;
  eventEmitter.emit("REMINDER_DELIVERY_CHANGED");
  assert.deepEqual(system, [{ title: "Task Board", body: "Task 1\nnote.md", timeoutType: "default" }]);
  assert.deepEqual(rendered.at(-1), [1, true]);
  plugin.settings.data.keepSystemNotificationOnScreen = true;
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(4));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(system.at(-1).timeoutType, "never");
  assert.equal(document.body.children[0].children.length, 1); // only the nonpersistent notification has a toast

  try {
    const later = now + 6 * 60_000;
    Date.now = () => later;
    eventEmitter.emit("TASKS_CACHE_UPDATED");
    assert.deepEqual(rendered.at(-1), [2, false]); // highlight expires; badge does not
  } finally {
    Date.now = () => now;
  }
  native[0].onClose({ reason: "timedOut" });
  assert.equal(reminders.pending.size, 2);
  native[1].onClose({ reason: "userCanceled" });
  assert.equal(reminders.pending.size, 1);
  globalThis.testPlatform.isDesktop = false;
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(2));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(document.body.children[0].children[1].children[0].text, "Task 2");
  assert.deepEqual(rendered.at(-1), [2, true]);
  assert.equal(reminders.pending.size, 2);
  const sidebar = element();
  reminders.appendActions(sidebar, reminders.pending.keys().next().value);
  sidebar.children[0].children[2].events.click();
  assert.equal(native[0].closed, true);
  assert.equal(rendered.at(-1)[0], 1);
  assert.equal(reminders.pending.size, 1);
  stop();
  plugin.vaultScanner.tasksCache.Pending["note.md"].push(task(3));
  eventEmitter.emit("TASKS_CACHE_UPDATED");
  assert.equal(document.body.children.length, 0);
  assert.equal(timers.size, 0);
  const nextSession = new SessionReminders(plugin);
  const stopNext = startReminderNotifications(plugin, nextSession);
  assert.deepEqual([...nextSession.pending.values()].map(({ task }) => task.title), ["Task 3"]);
  stopNext();
  assert.equal(listeners.size, 0);
  assert.deepEqual(rendered.at(-1), [0, false]);
});

test("toast actions dismiss, snooze through the picker, and complete via the status handler", async () => {
  const pending = [task(1), task(2), task(3)];
  const rendered = [];
  const file = { path: "note.md" };
  let contents = "Task 1\nTask 2\nTask 3";
  const plugin = {
    settings: { data: { reminderDelivery: true, showSystemNotification: false, customStatuses: [{type: "DONE", symbol: "x"}] } },
    vaultScanner: { tasksCache: { Pending: { "note.md": pending } } },
    app: { loadLocalStorage: () => null, saveLocalStorage() {}, vault: {
      getFileByPath: () => file,
      process: async (_, edit) => { contents = edit(contents); },
    } },
    realTimeScanner: { async processAllUpdatedFiles() {} },
    setRibbonActivity: (count, highlighted) => rendered.push([count, highlighted]),
  };
  globalThis.completeTask = async (_, current, updated, status) => {
    assert.equal(current.title, "Task 3");
    assert.equal(updated, current);
    assert.equal(status, "x");
    pending.pop();
    eventEmitter.emit("TASKS_CACHE_UPDATED");
  };
  const reminders = new SessionReminders(plugin);
  const stop = startReminderNotifications(plugin, reminders);
  try {
    const cards = document.body.children[0];
    const click = (index, action) => cards.children[index].children[3].children[action].events.click();
    globalThis.openTask = (_, task) => { assert.equal(task.filePath, "note.md"); opened = true; };
    let opened = false;
    cards.children[0].children[1].children[0].events.click({ preventDefault() {} });
    assert.equal(opened, true);
    cards.children[0].children[2].events.click();
    assert.equal(cards.children.length, 2);
    assert.equal(reminders.pending.size, 3);
    assert.equal(rendered.at(-1)[0], 3);
    const sidebar = element();
    reminders.appendActions(sidebar, reminders.pending.keys().next().value);
    sidebar.children[0].children[2].events.click();
    eventEmitter.emit("TASKS_CACHE_UPDATED");
    assert.equal(cards.children.length, 2); // sidebar dismissal removed the already hidden entry
    assert.equal(reminders.pending.size, 2);
    click(0, 1);
    globalThis.picker.onDateTimeSelected("2090-01-15T10:30");
    globalThis.picker.close();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(contents, /^Task 1\nTask 2 2090-01-15T[^\n]+\nTask 3$/);
    assert.equal(cards.children.length, 1);
    assert.equal(reminders.pending.size, 1);
    click(0, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.body.children.length, 0);
    assert.deepEqual(globalThis.testNotices, []);
    assert.equal(rendered.at(-1)[0], 0);
    assert.equal(reminders.pending.size, 0);
  } finally {
    stop();
  }
});
