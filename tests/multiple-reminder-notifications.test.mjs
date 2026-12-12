import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({ stdin: { resolveDir: process.cwd(), contents: 'export { SessionReminders } from "./src/services/reminders/SessionReminders.ts"; export { reminderKey } from "./src/services/reminders/ReminderScheduler.ts";' }, bundle: true, platform: "node", format: "esm", write: false, plugins: [{ name: "mock", setup(b) {
  const stubs = {
    obsidian: 'export const setIcon = () => {}; export class Notice {} export const parseYaml = JSON.parse; export const stringifyYaml = JSON.stringify;',
    i18next: 'export const t = key => key;',
    'DateTimePickerModal.js': 'export class DateTimePickerModal { open() { globalThis.picker = this; } close() { this.onClosed?.(); } }',
    'DateTimeCalculations.js': 'export const formatDateTimeAsPerSettings = () => "unsupported format"; export const getReminderEpoch = v => typeof v === "string" ? Date.parse(v) : undefined;',
    'UserTaskEvents.js': 'export const openFileAndHighlightTask = () => {}; export const updateTaskItemStatus = () => {};',
    'TaskContentFormatter.js': 'export const cleanTaskTitleLegacy = task => task.title; export const sanitizeTaskProperty = () => "";',
    'TaskNoteUtils.js': 'export const getCustomFrontmatterKey = () => "reminder"; export const isTaskNotePresentInTags = () => true;',
  };
  b.onResolve({filter:/^(obsidian|i18next)$|(?:DateTimePickerModal|DateTimeCalculations|UserTaskEvents|TaskContentFormatter|TaskNoteUtils)\.js$/}, args => ({path: args.path.split("/").at(-1), namespace:"mock"}));
  b.onLoad({filter:/.*/,namespace:"mock"}, args => ({contents:stubs[args.path]}));
}}] });
const { SessionReminders, reminderKey } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
function element() {
  const node = { children: [], events: {}, disabled: false };
  node.createEl = () => { const child = element(); node.children.push(child); return child; };
  node.createDiv = node.createEl;
  node.addEventListener = (name, fn) => { node.events[name] = fn; };
  node.remove = () => {};
  return node;
}

test("snoozing one task-note reminder keeps the others and uses an absolute ISO instant", async () => {
  const reminders = [{ id: "a", type: "relative", relatedTo: "due", offset: "-PT1H", description: "First" }, { id: "b", type: "absolute", absoluteTime: "2090-01-01T10:00:00Z" }];
  const task = { title: "Task", filePath: "task.md", legacyId: "", taskLocation: { startLine: 1 }, tags: ["taskNote"], dueDate: Date.parse("2090-01-01T11:00:00Z"), reminder: reminders };
  const fm = { reminder: structuredClone(reminders), untouched: "yes" };
  const file = { path: task.filePath };
  const plugin = { settings: { data: { taskProperties: [], taskNoteIdentifierTag: "taskNote", dateTimeFormat: "date only" } }, vaultScanner: { tasksCache: { Pending: { [task.filePath]: [task] } } }, app: { vault: { read: async () => "", getFileByPath: () => file }, fileManager: { processFrontMatter: async (_, fn) => fn(fm) } }, realTimeScanner: { processAllUpdatedFiles: async () => {} } };
  const session = new SessionReminders(plugin);
  const key = reminderKey(task, Date.parse("2090-01-01T10:00:00Z"), "a");
  session.show(task, key, false);
  const otherKey = reminderKey(task, Date.parse("2090-01-01T10:00:00Z"), "b");
  session.show(task, otherKey, false);
  session.sync([task]);
  assert.equal(session.pending.size, 2);
  const host = element(); session.appendActions(host, key);
  host.children[0].children[1].events.click();
  globalThis.picker.onDateTimeSelected("2090-01-02T10:30");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fm.reminder[0].id, "a");
  assert.equal(fm.reminder[0].type, "absolute");
  assert.equal(fm.reminder[0].absoluteTime, new Date("2090-01-02T10:30").toISOString());
  assert.equal(fm.reminder[0].description, "First");
  assert.deepEqual(fm.reminder[1], reminders[1]);
  assert.equal(fm.untouched, "yes");
  assert.equal(session.pending.size, 1);
  assert.ok(session.pending.has(otherKey));
});

test("upcoming reminders show each pending reminder in the next 24 hours, earliest first", () => {
  const now = Date.parse("2090-01-01T10:00:00Z");
  const later = new Date(now + 86_400_000).toISOString();
  const task = { title: "Task note", filePath: "note.md", legacyId: "note", dueDate: now + 7_200_000, reminder: [
    { id: "boundary", type: "absolute", absoluteTime: later },
    { id: "elapsed", type: "absolute", absoluteTime: new Date(now).toISOString() },
    { id: "relative", type: "relative", relatedTo: "due", offset: "-PT1H", description: "Prepare" },
    { id: "outside", type: "absolute", absoluteTime: new Date(now + 86_460_000).toISOString() },
  ] };
  const inline = { title: "Inline task", filePath: "inline.md", taskLocation: { startLine: 1 }, reminder: now + 1_800_000 };
  const completed = { ...inline, filePath: "completed.md" };
  const session = new SessionReminders({
    settings: { data: { taskProperties: [] } },
    vaultScanner: { tasksCache: { Pending: { "note.md": [task], "inline.md": [inline] }, Completed: { "completed.md": [completed] } } },
  });
  assert.deepEqual(session.getUpcoming(now).map(item => [item.task.title, item.timestamp - now, item.description]), [
    ["Inline task", 1_800_000, undefined],
    ["Task note", 3_600_000, "Prepare"],
    ["Task note", 86_400_000, undefined],
  ]);
  assert.equal(session.pending.size, 0);
});
