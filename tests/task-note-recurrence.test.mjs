import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

process.env.TZ = "America/New_York";
const result = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/core/managers/Recurrence/Rule.ts";
    export * from "./src/utils/TimeEstimate.ts";
    export * from "./src/ui/task_board_views/CalendarView/AssignedTime.ts";
    export * from "./src/utils/GanttDates.ts";
    export * from "./src/utils/TaskDependencies.ts";
    export { TFile } from "obsidian";
    export { convertInlineTaskToTaskNote } from "./src/services/InlineTaskNoteConversion.ts";
    export { activityMetadata, addActivityComment, emptyActivity, readActivity, splitTaskNoteActivity } from "./src/utils/task_note/TaskNoteActivity.ts";
    export { DEFAULT_TASK_CACHE_KEYS } from "./src/interfaces/Enums.ts";
    export { DEFAULT_SETTINGS, migrateLegacyPropertySettings } from "./src/interfaces/GlobalSettings.ts";
    export { sanitizeTaskProperty } from "./src/utils/task_line/TaskContentFormatter.ts";
    export * from "./src/core/managers/Recurrence/TaskNoteRecurrence.ts";
    export { planMissedOccurrences } from "./src/core/managers/Recurrence/MissedOccurrences.ts";
    export { registerRecurringAutoSkip } from "./src/core/managers/Recurrence/AutoSkip.ts";
    export { readModifiedInstances } from "./src/core/managers/Recurrence/Instances.ts";
    export { extractTaskPropertiesOfSingleFormat } from "./src/utils/task_line/PropertiesParsing.ts";
    export { extractTaskNoteProperties, formatTaskNoteContent, updateFrontmatterInMarkdownFile, saveTaskInstance, changeTaskInstanceOutcome, activeTaskInstance, projectTaskInstance } from "./src/utils/task_note/TaskNoteUtils.ts";
  ` },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-note-stubs", setup(builder) {
    builder.onResolve({ filter: /^(obsidian|.*(?:BugReporter|OpenModals|DiffContentCompareModal)\.js)$/ }, ({ path }) => ({ path, namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: `
      export const openDiffContentCompareModal = () => { throw new Error("Unexpected diff prompt"); };
      export const isTheContentDiffAreOnlySpaces_V2 = () => false;
      export const moment = {};
      export const Notice = class {};
      export const TFile = class {};
      export const Platform = {};
      export const parseYaml = JSON.parse;
      export const stringifyYaml = value => JSON.stringify(value) + "\\n";
      export const normalizePath = (path) => path;
      export const bugReporterManagerInsatance = { addToLogs() {}, showNotice() {} };
    ` }));
  } }],
});
const { convertInlineTaskToTaskNote, activityMetadata, addActivityComment, emptyActivity, readActivity, splitTaskNoteActivity, initialOccurrence, completeOccurrence, applyTaskNoteRecurrence, applyOccurrenceAction, planMissedOccurrences, registerRecurringAutoSkip, readModifiedInstances, readRecurrenceAnchor, writeRecurrenceAnchor,
  extractTaskPropertiesOfSingleFormat, extractTaskNoteProperties, formatTaskNoteContent, updateFrontmatterInMarkdownFile, saveTaskInstance, changeTaskInstanceOutcome, activeTaskInstance, projectTaskInstance, assignedTimeByDay,
  calendarDurationFields, withTimeEstimate, sanitizeTaskProperty, DEFAULT_TASK_CACHE_KEYS, DEFAULT_SETTINGS,
  addTaskDependency, removeTaskDependency, TFile, migrateLegacyPropertySettings, resolveGanttDateProperties, resolveGanttTaskRange, projectGanttTask, readGanttDay, writeGanttDay } =
  await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

test("weekdays start on the next matching day and retain a fixed DTSTART", () => {
  const rule = initialOccurrence("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "2026-03-07");
  assert.equal(rule.date, "2026-03-09");
  assert.match(rule.recurrence, /^DTSTART:20260307;/);
  const result = completeOccurrence(rule.recurrence, "scheduled", {
    scheduled: "2026-03-09", due: "2026-03-11", start: "2026-03-08",
  }, "2026-03-06", []);
  assert.deepEqual(result.completeInstances, ["2026-03-09"]);
  assert.deepEqual(result.next, { scheduled: "2026-03-10", due: "2026-03-12", start: "2026-03-09" });
});

test("overdue fixed recurrence advances one occurrence at a time and respects exclusions and COUNT", () => {
  const rule = "DTSTART:20261101;FREQ=DAILY;COUNT=7";
  const result = completeOccurrence(rule, "scheduled", { scheduled: "2026-11-02" },
    "2026-11-05", ["2026-11-01"], ["2026-11-05", "2026-11-06"]);
  assert.equal(result.next.scheduled, "2026-11-03");
  assert.equal(result.recurrence, rule);
  assert.equal(completeOccurrence(rule, "scheduled", { scheduled: "2026-11-07" }, "2026-11-07",
    result.completeInstances).next, undefined);
});

test("completion anchor resets the interval and consumes one count per completion", () => {
  const first = completeOccurrence("DTSTART:20261101;FREQ=DAILY;INTERVAL=3;COUNT=2",
    "completion", { scheduled: "2026-11-01" }, "2026-11-05", []);
  assert.deepEqual(first.completeInstances, ["2026-11-05"]);
  assert.equal(first.next.scheduled, "2026-11-08");
  assert.match(first.recurrence, /^DTSTART:20261105;.*COUNT=1/);
  const last = completeOccurrence(first.recurrence, "completion", first.next, "2026-11-08", first.completeInstances);
  assert.deepEqual(last.completeInstances, ["2026-11-05", "2026-11-08"]);
  assert.equal(last.next, undefined);
});

test("RFC date-only DTSTART, monthly ordinal and inclusive UNTIL work; Tasks text is rejected", () => {
  const rule = "DTSTART;VALUE=DATE:20261101\nRRULE:FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261225";
  const first = initialOccurrence(rule, "2026-11-05");
  assert.equal(first.date, "2026-11-27");
  const next = completeOccurrence(first.recurrence, "scheduled", { scheduled: first.date }, first.date, []);
  assert.equal(next.next.scheduled, "2026-12-25");
  assert.equal(completeOccurrence(next.recurrence, "scheduled", next.next, "2026-12-25", []).next, undefined);
  for (const invalid of ["every week when done", "FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;COUNT=-1"]) {
    assert.throws(() => initialOccurrence(invalid, "2026-11-05"));
  }
});

test("note completion keeps pending status while another occurrence exists and ignores a stale repeat click", () => {
  const frontmatter = {};
  const settings = { customStatuses: [{ symbol: " ", type: "TODO" }, { symbol: "x", type: "DONE" }] };
  const scheduled = new Date(2099, 10, 6).getTime();
  const recurrence = "DTSTART:20991106;FREQ=DAILY;COUNT=2";
  const request = { status: "x", recurrence, scheduledDate: scheduled, completedDate: scheduled };
  const next = applyTaskNoteRecurrence(settings, frontmatter, request, " ", recurrence, scheduled);
  assert.equal(next.status, " ");
  assert.equal(next.completedDate, undefined);
  assert.equal(next.scheduledDate, new Date(2099, 10, 7).getTime());
  assert.deepEqual(frontmatter.modifiedInstances.map(row => row.instance), ["2099-11-06"]);
  assert.ok(Number.isFinite(Date.parse(frontmatter.modifiedInstances[0].completedDate)));
  assert.equal(applyTaskNoteRecurrence(settings, frontmatter, request, " ", recurrence, next.scheduledDate), null);
  const last = applyTaskNoteRecurrence(settings, frontmatter,
    { ...next, status: "x" }, " ", recurrence, next.scheduledDate);
  assert.equal(last.status, "x");
  assert.deepEqual(frontmatter.modifiedInstances.map(row => row.instance), ["2099-11-06", "2099-11-07"]);
});

test("clearing recurrence only removes its anchor and preserves occurrence history", () => {
  const frontmatter = { recurrenceAnchor: "completion", completeInstances: ["2026-11-06"] };
  assert.equal(readRecurrenceAnchor(frontmatter), "completion");
  writeRecurrenceAnchor(frontmatter, { recurrence: "", recurrenceAnchor: "scheduled" });
  assert.equal(readRecurrenceAnchor(frontmatter), undefined);
  assert.deepEqual(frontmatter.completeInstances, ["2026-11-06"]);
});

test("editing a series does not move its active date backwards", () => {
  const dates = { scheduledDate: new Date(2099, 10, 12).getTime() };
  const next = applyTaskNoteRecurrence({ customStatuses: [] }, {}, {
    ...dates, recurrence: "DTSTART:20991105;FREQ=DAILY;INTERVAL=2",
  }, " ", "DTSTART:20991105;FREQ=DAILY");
  assert.equal(next.scheduledDate, new Date(2099, 10, 13).getTime());
});

test("reads a configured task note field without treating an inline recurrence as a board rule", () => {
  const properties = [{ key: "recurrence", id: "repeats", type: "text", default: true }];
  const data = { taskProperties: properties, taskPropertyFormat: "3" };
  const recurrence = "FREQ=MONTHLY;BYMONTHDAY=3";
  const note = extractTaskNoteProperties({ repeats: recurrence, recurrenceAnchor: "completion" }, { data });
  assert.equal(note.recurrence, recurrence);
  assert.equal(note.recurrenceAnchor, "completion");
  const inline = extractTaskPropertiesOfSingleFormat(`- [ ] Sample [repeats:: ${recurrence}] 🔁 every week`, data);
  assert.equal(inline.recurrence, undefined);
});

test("completion updates mapped note frontmatter while preserving unrelated fields", async () => {
  const setting = (key, id, type) => ({ key, id, type, default: true });
  const recurrence = "DTSTART:20991106;FREQ=DAILY;COUNT=2";
  const tracked = [{ totalTimeSpent: 60 }, { startTime: "2099-11-06T15:00:00Z", endTime: "2099-11-06T15:01:00Z", note: "manual" }];
  const frontmatter = { state: "Todo", repeats: recurrence, planned: "2099-11-06",
    labels: ["taskNote"], unrelated: "keep", timeEntries: structuredClone(tracked) };
  const plugin = {
    settings: { data: {
      dateFormat: "yyyy-MM-dd", dateTimeFormat: "yyyy-MM-dd HH:mm", taskNoteIdentifierTag: "taskNote",
      taskProperties: [setting("status", "state", "text"), setting("scheduledDate", "planned", "date"),
        setting("recurrence", "repeats", "text"), setting("tags", "labels", "list"), setting("timeEntries", "timeEntries", "list")],
      customStatuses: [{ name: "Todo", symbol: " ", type: "TODO" }, { name: "Done", symbol: "x", type: "DONE" }],
    } },
    app: { vault: { read: async () => "", getFileByPath: () => ({}) }, fileManager: {
      processFrontMatter: async (_file, update) => update(frontmatter),
    } },
  };
  await updateFrontmatterInMarkdownFile(plugin, {
    ...extractTaskNoteProperties(frontmatter, plugin.settings), status: "x", filePath: "Note.md",
  });
  assert.equal(frontmatter.state, "Todo");
  assert.equal(frontmatter.planned, "2099-11-07");
  assert.equal(frontmatter.repeats, recurrence);
  assert.equal(frontmatter.unrelated, "keep");
  assert.deepEqual(frontmatter.timeEntries, tracked);
  assert.deepEqual(frontmatter.modifiedInstances.map(row => row.instance), ["2099-11-06"]);
  assert.ok(Number.isFinite(Date.parse(frontmatter.modifiedInstances[0].completedDate)));
});

const estimateSettings = {
  timeEstimateProperty: "duration", universalDate: "scheduledDate",
  dateFormat: "yyyy-MM-dd", dateTimeFormat: "yyyy-MM-dd HH:mm",
  taskProperties: [
    { key: "scheduledDate", id: "scheduled", type: "date-time", emoji: "⏳", default: true },
    { key: "duration", id: "estimate", type: "numeric", emoji: "🕐", default: true, defaultValue: 75 },
  ],
};
test("duration defaults only when the selected date-time is actually present", () => {
  const undated = { time: "09:00 - 10:00" };
  assert.deepEqual(withTimeEstimate(estimateSettings, undated), undated);
  const task = { scheduledDate: +new Date(2026, 11, 1, 9) };
  assert.equal(withTimeEstimate(estimateSettings, task).duration, 75);
  assert.equal(withTimeEstimate(estimateSettings, { ...task, duration: 25 }).duration, 25);
  const dateOnly = { ...estimateSettings, taskProperties: [{ ...estimateSettings.taskProperties[0], type: "date" }] };
  assert.deepEqual(withTimeEstimate(dateOnly, task), task);
  assert.deepEqual(withTimeEstimate({ ...estimateSettings, timeEstimateProperty: "startAndEndTime" }, task), task);
});
test("calendar date and duration round-trip in all inline formats and task note YAML", () => {
  const task = calendarDurationFields(estimateSettings, new Date(2026, 11, 1), 9 * 60 + 30);
  assert.deepEqual(task, { scheduledDate: +new Date(2026, 11, 1, 9, 30), duration: 75, time: undefined });
  for (const taskPropertyFormat of ["1", "2", "3", "4"]) {
    const settings = { ...estimateSettings, taskPropertyFormat };
    let line = "- [ ] Test";
    for (const key of ["scheduledDate", "duration"]) line = sanitizeTaskProperty(settings, line, key, task[key]);
    const parsed = extractTaskPropertiesOfSingleFormat(line, settings);
    assert.equal(parsed.scheduledDate, task.scheduledDate);
    assert.equal(parsed.duration, 75);
    const updated = sanitizeTaskProperty(settings, line, "scheduledDate", +new Date(2026, 11, 2, 11));
    assert.equal(extractTaskPropertiesOfSingleFormat(updated, settings).scheduledDate, +new Date(2026, 11, 2, 11));
    assert.ok(!updated.includes("09:30"), updated);
  }
  assert.equal(extractTaskNoteProperties({ scheduled: "2026-12-01 09:30", estimate: 75 }, { data: estimateSettings }).scheduledDate, task.scheduledDate);
  assert.equal(calendarDurationFields(estimateSettings, new Date(2026, 11, 1), 570, 45).duration, 45);
});
test("completing a recurring date-time task retains its wall-clock start", () => {
  const settings = { ...estimateSettings, customStatuses: [{ symbol: " ", type: "TODO" }, { symbol: "x", type: "DONE" }] };
  const scheduledDate = +new Date(2099, 10, 6, 9, 30);
  const recurrence = "DTSTART:20991106;FREQ=DAILY;COUNT=2";
  const next = applyTaskNoteRecurrence(settings, {}, { recurrence, scheduledDate, duration: 75, status: "x" },
    " ", recurrence, scheduledDate);
  assert.equal(next.scheduledDate, +new Date(2099, 10, 7, 9, 30));
  assert.equal(next.duration, 75);
});

test("task-note scans expose structured tracked history without a configured custom property", () => {
 const settings = { data: { taskProperties: [] } };
 const legacy = { timeEntries: [{ startTime: "2026-12-02T05:13:49.830Z", endTime: "2026-12-02T05:43:54.651Z" }] };
 assert.deepEqual(extractTaskNoteProperties(legacy, settings).timeEntries, [{ totalTimeSpent: 1804 }, ...legacy.timeEntries]);
 assert.equal(extractTaskNoteProperties({}, settings).timeEntries, undefined);
});

test("Gantt dates round-trip for migrated boards, custom fields, and task-note frontmatter", async () => {
  const data = structuredClone(DEFAULT_SETTINGS.data);
  const stored = { taskProperties: data.taskProperties.filter(({ key }) => key !== "endDate") };
  stored.taskProperties.push({
    key: "campaignFinish", id: "campaign-finish", name: "Campaign finish", type: "date-time", default: false, rank: 30,
  });
  migrateLegacyPropertySettings(data, stored);
  assert.equal(resolveGanttDateProperties(data).start.key, "startDate");
  assert.equal(resolveGanttDateProperties(data).end.key, "endDate");
  data.ganttEndProperty = "campaignFinish";
  const mapped = resolveGanttDateProperties(data);
  assert.equal(mapped.end.key, "campaignFinish");

  const start = Date.UTC(2026, 11, 4, 12);
  const end = Date.UTC(2026, 11, 7, 12);
  const oldClock = +new Date(2026, 10, 1, 15, 45);
  const customEnd = writeGanttDay(readGanttDay(end, "date"), mapped.end.type, oldClock);
  assert.equal(customEnd, +new Date(2026, 11, 7, 15, 45));
  assert.equal(writeGanttDay(readGanttDay(end, "date"), mapped.end.type, undefined), end);

  const range = { startDate: start, endDate: end, campaignFinish: customEnd };
  for (const taskPropertyFormat of ["1", "2", "3", "4"]) {
    const settings = { ...data, taskPropertyFormat };
    const line = Object.entries(range).reduce((title, [key, value]) => sanitizeTaskProperty(settings, title, key, value), "- [ ] Campaign");
    assert.deepEqual(extractTaskPropertiesOfSingleFormat(line, settings), range);
  }

  const frontmatter = { unrelated: "keep" };
  const plugin = {
    settings: { data },
    app: {
      vault: { read: async () => "", getFileByPath: () => ({}) },
      fileManager: { processFrontMatter: async (_file, update) => update(frontmatter) },
    },
  };
  await updateFrontmatterInMarkdownFile(plugin, { ...range, status: " ", title: "Campaign", filePath: "Campaign.md" });
  const scanned = extractTaskNoteProperties(frontmatter, plugin.settings);
  for (const [key, value] of Object.entries(range)) assert.equal(scanned[key], value);
  assert.equal(frontmatter.unrelated, "keep");
});

test("Gantt shows the configured universal date only until there is an explicit range", () => {
  const settings = { ...DEFAULT_SETTINGS.data, universalDate: "scheduledDate" };
  const fields = resolveGanttDateProperties(settings);
  const scheduledDate = Date.UTC(2026, 11, 5, 12);
  const day = readGanttDay(scheduledDate, "date");
  const task = { scheduledDate, dueDate: Date.UTC(2026, 11, 11, 12) };
  assert.deepEqual(resolveGanttTaskRange(task, fields), [day, day]);
  assert.deepEqual(resolveGanttTaskRange({ ...task, startDate: scheduledDate, endDate: scheduledDate + 2 * 86400000 }, fields), [day, day + 2]);
  assert.equal(resolveGanttTaskRange({ dueDate: task.dueDate }, fields), undefined);

  const customFields = resolveGanttDateProperties({
    ...settings, universalDate: "review",
    taskProperties: [...settings.taskProperties, { key: "review", type: "date-time" }],
  });
  const localEvening = +new Date(2026, 11, 5, 22);
  assert.deepEqual(resolveGanttTaskRange({ review: localEvening }, customFields), [day, day]);
});

test("Gantt date overrides choose the single day and its icon field while preserving ranges", () => {
  const settings = {
    ...DEFAULT_SETTINGS.data, universalDate: "scheduledDate",
    taskProperties: [...DEFAULT_SETTINGS.data.taskProperties, { key: "prepared", type: "date-time", icon: "calendar-check" }],
  };
  const localEvening = +new Date(2026, 11, 8, 22);
  const scheduledDate = Date.UTC(2026, 11, 5, 12);
  const task = { scheduledDate, prepared: localEvening };
  const fields = resolveGanttDateProperties(settings, "prepared");
  const oneDay = projectGanttTask(task, fields);
  assert.deepEqual(oneDay.range, [readGanttDay(localEvening, "date-time"), readGanttDay(localEvening, "date-time")]);
  assert.equal(oneDay.dateProperty.icon, "calendar-check");
  assert.equal(projectGanttTask({ scheduledDate }, fields), undefined);
  assert.equal(projectGanttTask(task, resolveGanttDateProperties(settings, "removed")).dateProperty.key, "scheduledDate");
  const spanning = projectGanttTask({ ...task, startDate: scheduledDate, endDate: scheduledDate + 2 * 86400000 }, fields);
  assert.deepEqual(spanning.range, [readGanttDay(scheduledDate, "date"), readGanttDay(scheduledDate, "date") + 2]);
  assert.equal(spanning.dateProperty, undefined);
});


test("blocked by task IDs retain their existing keys in inline tasks and task notes", async () => {
  const settings = structuredClone(DEFAULT_SETTINGS.data);
  assert.equal(DEFAULT_TASK_CACHE_KEYS.BlockedByTasks, "dependsOn");
  assert.equal(DEFAULT_TASK_CACHE_KEYS.BlockingTasks, "parentTasks");
  const field = settings.taskProperties.find((property) => property.key === "dependsOn");
  assert.equal(field.name, "Blocked by tasks");
  const ids = ["468", "267"];
  for (const format of ["1", "2", "3", "4"]) {
    const current = { ...settings, taskPropertyFormat: format };
    const line = sanitizeTaskProperty(current, "- [ ] Third task", "dependsOn", ids);
    assert.deepEqual(extractTaskPropertiesOfSingleFormat(line, current).dependsOn, ids, line);
  }
  const example = "- [ ] Third task 🆔 343 🔺 ⛔ 468, 267 📅 2026-12-10";
  const emojiSettings = { ...settings, taskPropertyFormat: "2" };
  assert.deepEqual(extractTaskPropertiesOfSingleFormat(example, emojiSettings).dependsOn, ids);
  const edited = sanitizeTaskProperty(emojiSettings, example, "dependsOn", ["267"]);
  assert.deepEqual(extractTaskPropertiesOfSingleFormat(edited, emojiSettings).dependsOn, ["267"]);
  assert.ok(edited.includes("📅 2026-12-10"));
  assert.ok(!edited.includes("468"));
  const original = { ...field, name: "Depends on", id: "predecessors" };
  migrateLegacyPropertySettings(settings, { taskProperties: [original] });
  const migrated = settings.taskProperties.find((property) => property.key === "dependsOn");
  assert.equal(migrated.name, "Blocked by tasks");
  assert.equal(migrated.id, "predecessors");
  migrateLegacyPropertySettings(settings, { taskProperties: [{ ...original, name: "Prerequisites" }] });
  assert.equal(settings.taskProperties.find((property) => property.key === "dependsOn").name, "Prerequisites");
  const renamed = { ...original, key: "blockedByTasks", id: "blockedByTasks" };
  migrateLegacyPropertySettings(settings, { taskProperties: [renamed] });
  const migratedNew = settings.taskProperties.filter((property) => property.key === "dependsOn");
  assert.equal(migratedNew.length, 1);
  assert.equal(migratedNew[0].id, "blockedByTasks");
  const frontmatter = { blockedByTasks: ids, unrelated: "keep" };
  const plugin = { settings: { data: settings }, app: { vault: { read: async () => "", getFileByPath: () => ({}) }, fileManager: {
    processFrontMatter: async (_file, update) => update(frontmatter),
  } } };
  const task = extractTaskNoteProperties(frontmatter, plugin.settings);
  assert.deepEqual(task.dependsOn, ids);
  await updateFrontmatterInMarkdownFile(plugin, { ...task, title: "Third", status: " ", filePath: "Third.md", dependsOn: ["468"] });
  assert.deepEqual(frontmatter.blockedByTasks, ["468"]);
  assert.equal(frontmatter.unrelated, "keep");
});

test("shared dependency writes preserve IDs on inline tasks and task notes", async () => {
  const settings = { ...structuredClone(DEFAULT_SETTINGS.data), taskPropertyFormat: "2", autoAddUniqueID: false };
  const field = settings.taskProperties.find(({ key }) => key === "dependsOn");
  field.id = "predecessors";
  const original = "- [ ] Inline target ⛔ 267";
  let line = original;
  const file = new TFile();
  const frontmatter = { predecessors: ["267"], tags: [settings.taskNoteIdentifierTag], unrelated: "keep" };
  const refreshed = [];
  const plugin = {
    settings: { data: settings },
    app: {
      vault: {
        read: async () => "",
        getAbstractFileByPath: () => file, getFileByPath: () => file,
        process: async (_file, update) => { line = update(line); },
      },
      fileManager: { processFrontMatter: async (_file, update) => update(frontmatter) },
    },
    realTimeScanner: { processAllUpdatedFiles: async (path) => { refreshed.push(path); } },
  };
  const source = { id: "transient", legacyId: "468", filePath: "Source.md" };
  const inline = {
    id: "inline", status: " ", filePath: "Inline.md", title: original, dependsOn: ["267"],
    taskLocation: { startLine: 1, startCharIndex: 0, endLine: 1, endCharIndex: original.length },
  };
  await addTaskDependency(plugin, source, inline);
  assert.deepEqual(extractTaskPropertiesOfSingleFormat(line.trim(), settings).dependsOn, ["267", "468"]);
  assert.equal(extractTaskPropertiesOfSingleFormat(line.trim(), settings).legacyId, undefined);
  const note = { ...extractTaskNoteProperties(frontmatter, plugin.settings), id: "note", filePath: "Target.md" };
  await addTaskDependency(plugin, source, note);
  assert.deepEqual(frontmatter.predecessors, ["267", "468"]);
  const linked = { ...note, dependsOn: [...frontmatter.predecessors] };
  await addTaskDependency(plugin, source, linked);
  assert.equal(await removeTaskDependency(plugin, "468", linked), true);
  assert.deepEqual(frontmatter.predecessors, ["267"]);
  assert.equal(frontmatter.unrelated, "keep");
  assert.deepEqual(refreshed, ["Inline.md", "Target.md", "Target.md"]);
});

test("configured text, numeric, list and boolean fields round-trip in all inline task formats", () => {
  for (const format of ["1", "2", "3", "4"]) {
    const fields = [
      { key: "assignee", id: "assignee", type: "text", emoji: "" },
      { key: "points", id: "points", type: "numeric", emoji: "🔢" },
      { key: "reviewers", id: "reviewers", type: "list", emoji: "👥" },
      { key: "approved", id: "approved", type: "boolean", emoji: "" },
    ];
    const settings = { ...DEFAULT_SETTINGS.data, taskPropertyFormat: format, taskProperties: fields };
    const values = ["Ada Lovelace (on call) [EU]", 0, ["Grace Hopper", "Lin"], false];
    let line = fields.reduce((title, field, index) => sanitizeTaskProperty(settings, title, field.key, values[index]), "- [ ] Example task");
    let data = extractTaskPropertiesOfSingleFormat(line, settings);
    assert.deepEqual(fields.map(({ key }) => data[key]), values, line);
    line = sanitizeTaskProperty(settings, line, "assignee", undefined);
    data = extractTaskPropertiesOfSingleFormat(line, settings);
    assert.equal(data.assignee, undefined);
    assert.deepEqual(data.reviewers, values[2]);
  }
});

test("recurring task notes keep occurrence identity when moved and advance only their mapped universal date", async () => {
 const prop = (key, id, type = "text") => ({ key, id, type, default: true });
 const fm = {
  status: "Todo", title: "Recurring task", tags: ["taskNote"], time: "12:00 - 13:00",
  planned: "2026-12-01", start: "2026-11-30", end: "2026-12-20", due: "2026-12-31",
  recurrence: "DTSTART:20261201;FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,TH,SA",
  completeInstances: ["2026-11-28"], skippedInstances: ["2026-12-05"],
 };
 const file = { path: "note.md" };
 const plugin = {
  settings: { data: {
   universalDate: "scheduledDate", calendarView: { calendarShowRecurringOccurrences: true, calendarShowCompletedTasks: true },
   dateFormat: "yyyy-MM-dd", dateTimeFormat: "yyyy-MM-dd HH:mm", taskNoteIdentifierTag: "taskNote",
   taskProperties: [prop("scheduledDate", "planned", "date"), prop("startDate", "start", "date"),
    prop("endDate", "end", "date"), prop("dueDate", "due", "date"), prop("title", "title"),
    prop("time", "time"), prop("recurrence", "recurrence"), prop("status", "status"), prop("tags", "tags", "list"),
    prop("description", "description")],
   customStatuses: [{ name: "Todo", symbol: " ", type: "TODO" }, { name: "Done", symbol: "x", type: "DONE" }],
  }},
  app: { vault: { read: async () => "", getFileByPath: () => file }, metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
   fileManager: { processFrontMatter: async (_file, cb) => cb(fm) } },
  vaultScanner: { extractTasksFromFiles: async () => true },
 };
 const task = () => ({ ...extractTaskNoteProperties(fm, plugin.settings), filePath: file.path, body: ["shared body"] });
 await updateFrontmatterInMarkdownFile(plugin, { ...task(), status: "x" });
 assert.equal(fm.planned, "2026-12-03");
 assert.deepEqual([fm.start, fm.end, fm.due, fm.time, fm.status], ["2026-11-30", "2026-12-20", "2026-12-31", "12:00 - 13:00", "Todo"]);
 assert.equal(fm.completeInstances, undefined);
 assert.equal(fm.skippedInstances, undefined);
 assert.equal(fm.modifiedInstances.find(row => row.instance === "2026-12-01").status, "Done");

 const active = projectTaskInstance(plugin, task(), "2026-12-03");
 await saveTaskInstance(plugin, active, {
  scheduledDate: Date.UTC(2026, 11, 4, 12), time: "15:00 - 16:30", title: "Moved occurrence", description: "local description", body: ["local body"],
 });
 const projected = activeTaskInstance(plugin, task());
 assert.equal(projected.title, "Moved occurrence");
 assert.deepEqual(projected.body, ["shared body"]);
 assert.equal(fm.planned, "2026-12-03");
 assert.equal(fm.title, "Recurring task");
 assert.deepEqual(fm.modifiedInstances.find(row => row.instance === "2026-12-03"),
  { instance: "2026-12-03", planned: "2026-12-04", time: "15:00 - 16:30", title: "Moved occurrence" });

 let entries = assignedTimeByDay(plugin, { Pending: [task()], Completed: [] }, "2026-12-01", "2026-12-08", "2026-12-09");
 assert.equal(entries.has("2026-12-03"), false);
 assert.equal(entries.get("2026-12-05")[0].state, "skipped");
 assert.equal(entries.get("2026-12-01")[0].state, "completed");
 assert.deepEqual(entries.get("2026-12-04").map(entry => [entry.task.recurrenceInstance, entry.startMinutes, entry.endMinutes]), [["2026-12-03", 900, 990]]);
 const future = entries.get("2026-12-08")[0].task;
 await saveTaskInstance(plugin, future, { scheduledDate: Date.UTC(2026, 11, 4, 12) });
 entries = assignedTimeByDay(plugin, { Pending: [task()], Completed: [] }, "2026-12-04", "2026-12-04", "2026-12-09");
 assert.deepEqual(entries.get("2026-12-04").map(entry => entry.task.recurrenceInstance), ["2026-12-03", "2026-12-08"]);
 await saveTaskInstance(plugin, projected, { status: "x" });
 assert.equal(fm.planned, "2026-12-08");
 assert.ok(Number.isFinite(Date.parse(fm.modifiedInstances.find(row => row.instance === "2026-12-03").completedDate)));
});

test("occurrence outcomes use configured statuses and revert only the selected outcome", async () => {
 const property = (key, id, type = "text") => ({ key, id, type, default: true });
 const fm = {
  state: "Todo", planned: "2026-12-01", due: "2026-12-31", time: "12:00 - 13:00",
  recurrence: "DTSTART:20261201;FREQ=WEEKLY;BYDAY=TU,TH,SA",
  tags: ["taskNote"],
  modifiedInstances: [{ instance: "2026-12-01", planned: "2026-12-02", time: "15:00 - 16:00" }],
 };
 const file = { path: "test.md" };
 const plugin = {
  settings: { data: {
   universalDate: "scheduledDate", dateFormat: "yyyy-MM-dd", dateTimeFormat: "yyyy-MM-dd HH:mm",
   taskNoteIdentifierTag: "taskNote", calendarView: { calendarShowRecurringOccurrences: true },
   taskProperties: [property("scheduledDate", "planned", "date"), property("dueDate", "due", "date"),
    property("status", "state"), property("time", "time"), property("recurrence", "recurrence"), property("tags", "tags", "list")],
   customStatuses: [{ symbol: " ", name: "Todo", type: "TODO" }, { symbol: "d", name: "Delivered", type: "DONE" },
    { symbol: "x", name: "Done", type: "DONE" }, { symbol: "-", name: "Dropped", type: "CANCELLED" },
    { symbol: "c", name: "Cancelled", type: "CANCELLED" }],
  }},
  app: {
   vault: { read: async () => "", getFileByPath: () => file }, metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
   fileManager: { processFrontMatter: async (_file, write) => write(fm) },
  },
  vaultScanner: { extractTasksFromFiles: async () => true },
 };
 const task = () => ({ ...extractTaskNoteProperties(fm, plugin.settings), filePath: file.path });
 const mark = (instance, outcome, at) => changeTaskInstanceOutcome(plugin, task(), instance, { type: "mark", outcome, at: new Date(at) });
 const revert = (instance, outcome) => changeTaskInstanceOutcome(plugin, task(), instance, { type: "revert", outcome });
 await mark("2026-12-01", "completed", "2026-12-09T15:42:00.000Z");
 assert.equal(fm.planned, "2026-12-03");
 assert.deepEqual(fm.modifiedInstances[0], {
  instance: "2026-12-01", planned: "2026-12-02", time: "15:00 - 16:00",
  state: "Delivered", completedDate: "2026-12-09T15:42:00.000Z",
 });
 await mark("2026-12-03", "cancelled", "2026-12-09T16:00:00.000Z");
 assert.equal(fm.planned, "2026-12-05");
 assert.deepEqual(fm.modifiedInstances[1], { instance: "2026-12-03", state: "Dropped", cancelledDate: "2026-12-09T16:00:00.000Z" });
 await mark("2026-12-08", "skipped", "2026-12-09T17:00:00.000Z");
 assert.equal(fm.planned, "2026-12-05");
 await mark("2026-12-05", "skipped", "2026-12-09T17:05:00.000Z");
 assert.equal(fm.planned, "2026-12-10");
 assert.deepEqual(fm.modifiedInstances[2], { instance: "2026-12-05", skippedDate: "2026-12-09T17:05:00.000Z" });

 const entries = assignedTimeByDay(plugin, { Pending: [task()], Completed: [] }, "2026-12-01", "2026-12-10", "2026-12-09");
 assert.equal(entries.get("2026-12-02")[0].state, "completed");
 assert.equal(entries.get("2026-12-03")[0].state, "cancelled");
 assert.equal(entries.get("2026-12-05")[0].state, "skipped");

 await revert("2026-12-01", "completed");
 await revert("2026-12-03", "cancelled");
 await revert("2026-12-05", "skipped");
 assert.deepEqual(fm.modifiedInstances, [
  { instance: "2026-12-01", planned: "2026-12-02", time: "15:00 - 16:00" },
  { instance: "2026-12-08", skippedDate: "2026-12-09T17:00:00.000Z" },
 ]);
 assert.deepEqual([fm.planned, fm.state, fm.due, fm.time], ["2026-12-10", "Todo", "2026-12-31", "12:00 - 13:00"]);
});

test("calendar history records the selected day and survives saving an older editor draft", async () => {
 const settings = structuredClone(DEFAULT_SETTINGS);
 const field = key => settings.data.taskProperties.find(property => property.key === key).id;
 const day = "2026-12-01";
 const at = new Date("2026-12-09T10:09:38.327Z");
 const recurrence = "DTSTART:20261201;FREQ=DAILY";
 const fm = {
  [field("title")]: "Original title",
  [field("scheduledDate")]: day,
  [field("recurrence")]: recurrence,
  modifiedInstances: [{ instance: day, description: "Keep this override" }],
 };
 const draft = `---\n${JSON.stringify(fm)}\n---\nDraft body\n`;
 const file = { path: "repeat.md" };
 const plugin = {
  settings,
  app: {
   vault: { read: async () => "", getFileByPath: () => file },
   fileManager: { processFrontMatter: async (_file, apply) => apply(fm) },
  },
  vaultScanner: { extractTasksFromFiles: async () => true },
 };
 const task = { ...extractTaskNoteProperties(fm, settings), filePath: file.path };
 let occurrenceHistory;
 for (const [outcome, dateKey] of [["completed", "completedDate"], ["skipped", "skippedDate"], ["cancelled", "cancelledDate"]]) {
  occurrenceHistory = await changeTaskInstanceOutcome(plugin, task, day, { type: "mark", outcome, at }, { advanceSeries: false });
  const row = fm.modifiedInstances[0];
  assert.deepEqual(["completedDate", "skippedDate", "cancelledDate"].filter(key => key in row), [dateKey]);
  assert.equal(row[dateKey], at.toISOString());
  assert.equal(row.description, "Keep this override");
 }
 assert.equal(fm[field("scheduledDate")], day);
 assert.equal(fm[field("recurrence")], recurrence);

 const saved = formatTaskNoteContent(plugin, { ...task, title: "Draft title" }, draft, { previousTask: task, occurrenceHistory });
 assert.deepEqual(JSON.parse(saved.newFrontmatter).modifiedInstances, fm.modifiedInstances);
 assert.match(saved.newContent, /Draft body/);
});

test("task-note reminder arrays survive frontmatter extraction and updates", async () => {
  const reminders = [
    { id: "a", type: "absolute", absoluteTime: "2030-01-01T10:15:00Z", description: "Call" },
    { id: "b", type: "relative", relatedTo: "due", offset: "-PT1H" },
    { id: "c", type: "relative", relatedTo: "meeting", offset: "P2D" },
  ];
  const settings = structuredClone(DEFAULT_SETTINGS);
  const reminder = settings.data.taskProperties.find(p => p.key === "reminder");
  const frontmatter = { [reminder.id]: reminders, unrelated: "keep" };
  const extracted = extractTaskNoteProperties(frontmatter, settings);
  assert.deepEqual(extracted.reminder, reminders);
  const file = { path: "reminders.md" };
  const plugin = { settings, vaultScanner: { generateTaskId: () => "1" }, app: { vault: { read: async () => "", getFileByPath: () => file }, fileManager: { processFrontMatter: async (_, fn) => fn(frontmatter) } } };
  await updateFrontmatterInMarkdownFile(plugin, { ...extracted, filePath: file.path, title: "Reminder", status: " ", tags: [], taskLocation: { startLine: 1 } });
  assert.deepEqual(frontmatter[reminder.id], reminders);
  assert.equal(frontmatter.unrelated, "keep");
});

test("converting with activity preserves the source location and replaces the original task with a link", async () => {
  const data = structuredClone(DEFAULT_SETTINGS.data);
  data.taskNoteDefaultLocation = "";
  data.activityUsername = "alex";
  const file = Object.assign(new TFile(), { path: "Daily_Notes/source.md" });
  const original = {
    id: "cache-id", legacyId: "2239", filePath: file.path, title: "- [ ] Original task", status: " ",
    tags: ["wip"], body: ["\t- [ ] subtask", "\tDescription"],
    taskLocation: { startLine: 2, endLine: 4, startCharIndex: 0, endCharIndex: 12 },
  };
  let source = ["# Daily", original.title, ...original.body, "Keep this line"].join("\n");
  let created;
  const plugin = {
    settings: { data },
    app: { vault: {
      getAbstractFileByPath: path => path === file.path ? file : null,
      create: async (path, content) => { created = { path, content }; return created; },
      process: async (_file, update) => { source = update(source); },
    } },
    vaultScanner: { extractInlineTasksFromContent: () => [original] },
    realTimeScanner: { onFileModified: () => {} },
  };
  await convertInlineTaskToTaskNote(plugin, original, original, true);
  assert.match(created.path, /^\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}\.md$/);
  assert.equal(source, `# Daily\n- [[${created.path.slice(0, -3)}]]\nKeep this line`);
  const { editable, activity } = splitTaskNoteActivity(created.content);
  const fm = JSON.parse(editable.split("\n")[1]);
  assert.equal(String(fm.id), "2239");
  assert.equal(fm["source-file"], file.path);
  assert.deepEqual(fm["task-location"], { line: 2 });
  assert.match(editable, /## Description\n\n- \[ \] subtask\nDescription/);
  assert.equal(readActivity(activity)[0].value.action, "Inline task was converted to task-note.");
  assert.equal(readActivity(activity)[0].value.author, "alex");
  assert.equal(original.taskLocation.endLine, 4);

  source = ["# Daily", original.title, ...original.body, "Keep this line"].join("\n");
  created = undefined;
  const staged = addActivityComment(emptyActivity, "A draft comment", activityMetadata(data));
  assert.equal(created, undefined);
  assert.match(source, /Original task/);
  await convertInlineTaskToTaskNote(plugin, original, original, true, staged);
  assert.equal(readActivity(splitTaskNoteActivity(created.content).activity)[0].value.body, "A draft comment");
});

test("editor draft advances past every recorded outcome and saves the new date with history", () => {
 const settings = structuredClone(DEFAULT_SETTINGS);
 settings.data.universalDate = "scheduledDate";
 const field = key => settings.data.taskProperties.find(property => property.key === key).id;
 const plugin = {settings};
 const fm = {
  [field("title")]: "Recurring task",
  [field("scheduledDate")]: "2026-12-01",
  [field("recurrence")]: "DTSTART:20261201;FREQ=DAILY",
  modifiedInstances: [
   {instance:"2026-12-02", completedDate:"2026-12-02"},
   {instance:"2026-12-03", skippedDate:"2026-12-03"},
   {instance:"2026-12-04", cancelledDate:"2026-12-04"},
  ],
 };
 const draft = `---
${JSON.stringify(fm)}
---
Original body
`;
 const task = {...extractTaskNoteProperties(fm, settings), filePath:"repeat.md"};
 for (const outcome of ["completed", "cancelled", "skipped"]) {
  const draftFrontmatter = structuredClone(fm);
  const updated = applyOccurrenceAction(settings.data, draftFrontmatter, task, "2026-12-01",
   {type:"mark", outcome, at:new Date("2026-12-01T10:00:00Z")});
  const saved = formatTaskNoteContent(plugin, updated, draft, {
   previousTask:task, occurrenceHistory:readModifiedInstances(draftFrontmatter),
  });
  const written = JSON.parse(saved.newFrontmatter);
  assert.match(written[field("scheduledDate")], /2026-12-05/);
  assert.equal(written.modifiedInstances[0].instance, "2026-12-01");
  assert.ok(written.modifiedInstances[0][`${outcome}Date`]);
  assert.equal(fm[field("scheduledDate")], "2026-12-01");
  assert.match(saved.newContent, /Original body/);
 }
});

test("recurrence catch-up preserves outcomes and advances over missed days to the first unhandled occurrence", () => {
 const settings = structuredClone(DEFAULT_SETTINGS);
 settings.data.universalDate = "scheduledDate";
 const field = key => settings.data.taskProperties.find(property => property.key === key).id;
 const fm = {
  [field("scheduledDate")]: "2026-12-22",
  [field("recurrence")]: "DTSTART:20261201;FREQ=WEEKLY;BYDAY=TU,TH,SA",
  modifiedInstances: [
   {instance:"2026-12-22", completedDate:"2026-12-23", description:"Preserve outcome"},
   {instance:"2026-12-24", description:"Keep override"},
   {instance:"2026-12-26", cancelledDate:"2026-12-25"},
  ],
 };
 const task = extractTaskNoteProperties(fm, settings);
 const now = new Date(2026, 11, 25, 8);
 const next = planMissedOccurrences(settings.data, fm, task, now);
 assert.equal(new Date(next.date).toISOString().slice(0,10), "2026-12-29");
 assert.deepEqual(next.instances.get("2026-12-24"), {instance:"2026-12-24", description:"Keep override", skippedDate:now.toISOString()});
 assert.deepEqual(next.instances.get("2026-12-22"), fm.modifiedInstances[0]);
 assert.deepEqual(next.instances.get("2026-12-26"), fm.modifiedInstances[2]);
 assert.equal(fm.modifiedInstances.length, 3);
});

test("recurrence catch-up handles a daily backlog and an exhausted series idempotently", () => {
 const settings = structuredClone(DEFAULT_SETTINGS);
 settings.data.universalDate = "scheduledDate";
 const field = key => settings.data.taskProperties.find(property => property.key === key).id;
 const fm = {[field("scheduledDate")]:"2026-12-22", [field("recurrence")]:"DTSTART:20261222;FREQ=DAILY"};
 const task = extractTaskNoteProperties(fm, settings);
 const now = new Date(2026, 11, 25);
 const next = planMissedOccurrences(settings.data, fm, task, now);
 assert.deepEqual([...next.instances.keys()], ["2026-12-22", "2026-12-23", "2026-12-24"]);
 assert.equal(new Date(next.date).toISOString().slice(0,10), "2026-12-25");
 assert.equal(planMissedOccurrences(settings.data, fm, {...task,scheduledDate:next.date}, now), undefined);
 const terminal = {...task, recurrence: "DTSTART:20261222;FREQ=DAILY;COUNT=2"};
 const final = planMissedOccurrences(settings.data, fm, terminal, now);
 assert.deepEqual([...final.instances.keys()], ["2026-12-22","2026-12-23"]);
 assert.equal(planMissedOccurrences(settings.data,{modifiedInstances:[...final.instances.values()]},{...terminal,scheduledDate:final.date},now), undefined);
});

test("recurrence catch-up runs at startup and local midnight only while enabled", async t => {
 const clock = new Date(2026, 11, 25, 23, 59, 50);
 let now = +clock;
 const RealDate = Date;
 const originalWindow = globalThis.window;
 let callback, delay, dispose;
 globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
 };
 globalThis.window = {
  setTimeout(fn, timeout) { callback=fn; delay=timeout; return 1; },
  clearTimeout() { callback=undefined; },
 };
 t.after(() => { globalThis.Date=RealDate; globalThis.window=originalWindow; });
 const settings = structuredClone(DEFAULT_SETTINGS);
 settings.data.universalDate = "scheduledDate";
 settings.data.autoSkipMissedRecurringInstances = true;
 const field = key => settings.data.taskProperties.find(property => property.key === key).id;
 const fm = {tags:[settings.data.taskNoteIdentifierTag],[field("scheduledDate")]:"2026-12-24",[field("recurrence")]:"DTSTART:20261224;FREQ=DAILY"};
 const file = {path:"recurring.md"};
 let rescans = 0;
 const plugin = {
  settings,
  app:{
   vault:{getMarkdownFiles:()=>[file],read:async()=>""},
   metadataCache:{getFileCache:()=>({frontmatter:fm})},
   fileManager:{processFrontMatter:async(_file,update)=>update(fm)},
  },
  vaultScanner:{extractTasksFromFiles:async()=>{rescans++;}},
  registerDomEvent(){},
  register(fn){dispose=fn;},
 };
 registerRecurringAutoSkip(plugin);
 assert.equal(delay, 5000);
 now += delay; callback();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(delay, 5000);
 assert.equal(fm[field("scheduledDate")], "2026-12-25");
 now += delay; callback();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fm[field("scheduledDate")], "2026-12-26");
 settings.data.autoSkipMissedRecurringInstances=false;
 now += delay; callback();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(rescans,2);
 assert.equal(fm[field("scheduledDate")], "2026-12-26");
 dispose();
 assert.equal(callback,undefined);
});

test("recurrence catch-up advances a completion anchored series from each missed date", () => {
 const settings = structuredClone(DEFAULT_SETTINGS);
 settings.data.universalDate = "scheduledDate";
 const field = key => settings.data.taskProperties.find(property => property.key === key).id;
 const fm = {
  [field("scheduledDate")]: "2026-12-21",
  [field("recurrence")]: "DTSTART:20261221;FREQ=DAILY;INTERVAL=2;COUNT=4",
  recurrenceAnchor: "completion",
 };
 const task = extractTaskNoteProperties(fm, settings);
 const plan = planMissedOccurrences(settings.data, fm, task, new Date(2026,11,26));
 assert.deepEqual([...plan.instances.keys()], ["2026-12-21","2026-12-23","2026-12-25"]);
 assert.equal(new Date(plan.date).toISOString().slice(0,10),"2026-12-27");
 assert.match(plan.recurrence,/COUNT=1/);
});
