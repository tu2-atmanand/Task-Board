import assert from "node:assert/strict";
import { test } from "node:test";
import * as crypto from "node:crypto";
import * as http from "node:http";
import { build } from "esbuild";

process.env.TZ = "America/New_York";
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/services/google_calendar/GoogleOAuth.ts";
    export * from "./src/services/google_calendar/GoogleCalendarApi.ts";
    export * from "./src/services/google_calendar/GoogleCalendarSync.ts";
    export * from "./src/services/google_calendar/GoogleCalendarService.ts";
    export * from "./src/services/external_calendar/CalendarFeeds.ts";
    export * from "./src/services/google_calendar/GoogleEventNotes.ts";
    export * from "./src/services/google_calendar/GoogleEventNoteData.ts";
    export * from "./src/services/google_calendar/GoogleNoteDescription.ts";
    export * from "./src/services/google_calendar/GoogleReminders.ts";
    export { resolveReminders } from "./src/services/reminders/ReminderValues.ts";
    export * from "./src/settings/CalendarViewSettings.ts";
    export { assignedTimeByDay } from "./src/ui/task_board_views/CalendarView/AssignedTime.ts";
    export * from "./src/services/google_calendar/CalendarEventLayout.ts";
    export * from "./src/services/google_calendar/TaskSchedule.ts";
    export { applyGoogleSchedule, ensureTaskId } from "./src/services/google_calendar/TaskCalendarFiles.ts";
    export { extractTaskNoteProperties } from "./src/utils/task_note/TaskNoteUtils.ts";
    export { DEFAULT_SETTINGS } from "./src/interfaces/GlobalSettings.ts";
  ` },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-test-adapter", setup(builder) {
    builder.onResolve({ filter: /^(obsidian|.*(?:BugReporter|OpenModals|DiffContentCompareModal|FileSystem)\.js)$/ }, ({ path }) => ({ path, namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: String.raw`
      export const createFolderRecursively = (app, folder) => app.vault.createFolder(folder).then(() => true);
      export const requestUrl = options => globalThis.googleCalendarTestRequest(options);
      export const moment = {};
      export const Notice = class {};
      export const TFile = class {};
      export const Platform = { isDesktopApp: true };
      export const parseYaml = JSON.parse;
      export const stringifyYaml = JSON.stringify;
      export const getFrontMatterInfo = content => {
        const end = content.indexOf("\n---", 4);
        return { exists: content.startsWith("---\n") && end >= 0, frontmatter: content.slice(4, end), contentStart: end + 5 };
      };
      export const normalizePath = path => path;
      export const openDiffContentCompareModal = () => {};
      export const isTheContentDiffAreOnlySpaces_V2 = () => false;
      export const bugReporterManagerInsatance = { addToLogs() {}, showNotice() {} };
    ` }));
  } }],
});
const {
  authorizeDesktop, GoogleCalendarError, GoogleCalendarApi, GoogleCalendarSync, GoogleCalendarService, CalendarFeeds, getTaskSchedule, scheduleToTaskFields, scheduleKey, googleEventsByDay, movedGoogleSchedule, DEFAULT_SETTINGS, applyGoogleSchedule, ensureTaskId, extractTaskNoteProperties, GoogleEventNotes, readEventNoteLink, migrateCalendarView, assignedTimeByDay, splitGoogleNoteDescription, toGoogleReminderOverrides, fromGoogleReminders, noteReminderKey, resolveReminders, GOOGLE_EVENT_START,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

const dueDate = Date.UTC(2026, 11, 9, 12);
const startDateTime = +new Date("2026-12-09T09:30:00");
const settings = structuredClone(DEFAULT_SETTINGS.data);
const durationSettings = {
  ...settings, universalDate: "custom", taskProperties: [...settings.taskProperties, { key: "custom", id: "custom", type: "date-time" }],
};

test("automatic export requires the universal date and a valid Time or Date-time plus Duration", () => {
  assert.equal(getTaskSchedule(settings, { startDate: dueDate, time: "09:00 - 10:00" }, true), undefined);
  assert.equal(getTaskSchedule(settings, { dueDate, duration: 65 }, true), undefined);
  assert.equal(getTaskSchedule(settings, { dueDate, time: "bad time" }, true), undefined);
  assert.equal(getTaskSchedule(durationSettings, { custom: startDateTime, duration: -4 }, true), undefined);
  assert.equal(getTaskSchedule(settings, { dueDate, time: "9:30 AM - 10:30 AM", recurrenceInstance: "2026-12-09" }, true), undefined);
  assert.deepEqual(getTaskSchedule(settings, { dueDate }, false), {
    kind: "date", start: { date: "2026-12-09" }, end: { date: "2026-12-10" },
  });
  assert.deepEqual(getTaskSchedule(durationSettings, { custom: startDateTime, duration: 65 }, true), {
    kind: "duration", start: { dateTime: "2026-12-09T14:30:00.000Z" }, end: { dateTime: "2026-12-09T15:35:00.000Z" },
  });
});

test("an overnight Time range preserves the exclusive end and round trips after a Google event edit", () => {
  const task = { dueDate, time: "11:30 PM - 1:00 AM" };
  const original = getTaskSchedule(settings, task, true);
  assert.equal(original.start.dateTime, "2026-12-10T04:30:00.000Z");
  assert.equal(original.end.dateTime, "2026-12-10T06:00:00.000Z");
  const event = {
    start: { dateTime: "2026-12-12T23:15:00-05:00" }, end: { dateTime: "2026-12-13T01:45:00-05:00" },
  };
  const next = scheduleToTaskFields(settings, original, event);
  assert.equal(next.time, "23:15 - 01:45");
  assert.equal(scheduleKey(getTaskSchedule(settings, { ...task, ...next }, true)), scheduleKey(event));
});

test("all day events end on an exclusive date while timed events span local midnight", () => {
  const wrap = (id, start, end) => ({ calendar: { id: "primary" }, event: { id, start, end } });
  const entries = googleEventsByDay([
    wrap("all", { date: "2026-12-08" }, { date: "2026-12-10" }),
    wrap("night", { dateTime: "2026-12-09T23:30:00-05:00" }, { dateTime: "2026-12-10T02:00:00-05:00" }),
  ], "2026-12-09", "2026-12-10");
  assert.deepEqual([...entries].map(([date, rows]) => [date, ...rows.map(row => [row.google.event.id, row.startMinutes, row.endMinutes])]), [
    ["2026-12-09", ["all", null, null], ["night", 1410, 1440]],
    ["2026-12-10", ["night", 0, 120]],
  ]);
});

test("moving a displayed event segment preserves the whole timed or all-day occurrence", () => {
  const timed = {
    id: "recurring-instance",
    start: { dateTime: "2026-03-07T23:00:00-05:00" },
    end: { dateTime: "2026-03-08T05:00:00-04:00" },
  };
  assert.deepEqual(movedGoogleSchedule(timed, "2026-03-08", "2026-03-09"), {
    start: { dateTime: "2026-03-09T03:00:00.000Z" },
    end: { dateTime: "2026-03-09T08:00:00.000Z" },
  });
  assert.deepEqual(movedGoogleSchedule(timed, "2026-03-08", "2026-03-08", 90), {
    start: { dateTime: "2026-03-08T05:30:00.000Z" },
    end: { dateTime: "2026-03-08T10:30:00.000Z" },
  });
  assert.equal(movedGoogleSchedule(timed, "2026-03-08", "2026-03-08"), undefined);
  const allDay = { id: "all-day", start: { date: "2026-03-07" }, end: { date: "2026-03-10" } };
  assert.deepEqual(movedGoogleSchedule(allDay, "2026-03-08", "2026-03-10"), {
    start: { date: "2026-03-09" }, end: { date: "2026-03-12" },
  });
});

test("Google reminder conversion resolves timestamps, anchors and calendar time zones", () => {
  const at = { dateTime: "2026-12-10T15:00:00Z" };
  const relative = (offset, relatedTo = GOOGLE_EVENT_START) => ({ id: offset, type: "relative", offset, relatedTo });
  const absolute = absoluteTime => ({ id: absoluteTime, type: "absolute", absoluteTime });
  const toOverrides = (reminder, start = at, task = {}, tz) =>
    toGoogleReminderOverrides({ ...task, reminder }, start, DEFAULT_SETTINGS.data.taskProperties, tz);
  assert.deepEqual(toOverrides([relative("-PT15M"), relative("PT0M"), absolute("2026-12-10T14:45:00Z")]), [
    { method: "popup", minutes: 0 }, { method: "popup", minutes: 15 },
  ]);
  assert.deepEqual(toOverrides([relative("-PT1H", "due")], at, { dueDate: Date.UTC(2026, 11, 10, 12) }), [
    { method: "popup", minutes: 660 },
  ]);
  assert.deepEqual(toOverrides([absolute("2026-12-10T04:45:00Z")], { date: "2026-12-10" }, {}, "America/New_York"), [
    { method: "popup", minutes: 15 },
  ]);
  assert.deepEqual(toOverrides(Date.parse("2026-12-10T14:55:00Z")), [{ method: "popup", minutes: 5 }]);
  assert.deepEqual(toOverrides([relative("-P28D")]), [{ method: "popup", minutes: 40320 }]);
  for (const offset of ["PT1M", "-P29D", "-PT30S"]) assert.throws(() => toOverrides([relative(offset)]), /whole number of minutes/);
  assert.throws(() => toOverrides([relative("-PT5M", "scheduled")]), /valid date and time/);
  assert.throws(() => toOverrides(Array.from({ length: 6 }, (_, i) => relative(`-PT${i}M`))), /up to five/);
});

test("a date-only Start Date on the timed event's day uses the event time for Google reminders", () => {
  const data = { ...settings, universalDate: "scheduledDate" };
  const date = Date.UTC(2026, 11, 11, 12);
  const task = {
    startDate: date, scheduledDate: date, time: "20:30 - 21:30",
    reminder: [{ id: "start", type: "relative", relatedTo: "startDate", offset: "-PT15M" }],
  };
  const { start } = getTaskSchedule(data, task, false);
  const overrides = (fields, boundary = start) => toGoogleReminderOverrides({ ...task, ...fields }, boundary, data.taskProperties);
  assert.deepEqual(overrides({}), [{ method: "popup", minutes: 15 }]);
  assert.deepEqual(overrides({ startDate: date - 86_400_000 }), [{ method: "popup", minutes: 2685 }]);
  assert.deepEqual(overrides({}, { date: "2026-12-11" }), [{ method: "popup", minutes: 15 }]);
});

test("native Google reminders round-trip delivery methods at the same offset", () => {
  const start = { date: "2026-12-10", timeZone: "Asia/Kolkata" };
  const overrides = [{ method: "email", minutes: 15 }, { method: "popup", minutes: 15 }];
  const reminder = fromGoogleReminders({ useDefault: false, overrides });
  const task = {
    reminder, googleCalendarEvent: {
      accountId: "account", calendarId: "calendar", eventId: "event", localSchedule: "[]", localTitle: "Title",
      event: { summary: "Title", start, end: { date: "2026-12-11" } },
    },
  };
  assert.deepEqual(toGoogleReminderOverrides(task, start, DEFAULT_SETTINGS.data.taskProperties), overrides);
  assert.deepEqual(resolveReminders(task).map(r => r.timestamp), Array(2).fill(Date.parse("2026-12-09T18:15:00Z")));
  assert.deepEqual(fromGoogleReminders({ useDefault: false }), []);
  assert.equal(fromGoogleReminders({ useDefault: true }), undefined);
});

test("OAuth binds to loopback, rejects mismatched state, and exchanges the PKCE verifier", async () => {
  let authorizationUrl;
  globalThis.googleCalendarTestRequest = async options => {
    assert.equal(options.url, "https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(options.body);
    assert.equal(body.get("code"), "fake-code");
    assert.equal(body.get("redirect_uri"), authorizationUrl.searchParams.get("redirect_uri"));
    assert.equal(crypto.createHash("sha256").update(body.get("code_verifier")).digest("base64url"), authorizationUrl.searchParams.get("code_challenge"));
    return { status: 200, json: { access_token: "mock", refresh_token: "refresh", expires_in: 3600 } };
  };
  const controller = new AbortController();
  let callback;
  const result = authorizeDesktop({ clientId: "fake", clientSecret: "fake" }, controller.signal, url => {
    callback = (async () => {
      authorizationUrl = new URL(url);
      assert.equal(authorizationUrl.origin, "https://accounts.google.com");
      const redirect = new URL(authorizationUrl.searchParams.get("redirect_uri"));
      assert.equal(redirect.hostname, "127.0.0.1");
      assert.equal((await fetch(`${redirect}?code=fake-code&state=wrong`)).status, 404);
      redirect.searchParams.set("code", "fake-code");
      redirect.searchParams.set("state", authorizationUrl.searchParams.get("state"));
      assert.equal((await fetch(redirect)).status, 200);
    })().catch(error => { controller.abort(); throw error; });
  }, () => ({ http, crypto }));
  assert.equal((await result).access, "mock");
  await callback;
});

test("Calendar API expands recurring events, paginates, refreshes a rejected token and preserves optimistic locking", async () => {
  const requests = [];
  const api = new GoogleCalendarApi({ access: async stale => stale ? "refreshed" : "original" }, async request => {
    requests.push(request);
    const url = new URL(request.url);
    if (requests.length === 1) return { status: 401 };
    if (request.method === "PATCH") return { status: 412 };
    if (url.searchParams.has("pageToken")) return { status: 200, json: { items: [{ id: "instance-2" }] } };
    return { status: 200, json: { nextPageToken: "next", items: [{ id: "instance-1" }] } };
  }, "https://calendar.example");
  assert.deepEqual((await api.listEvents("shared/id", new Date("2026-12-01"), new Date("2027-01-01"))).map(row => row.id), ["instance-1", "instance-2"]);
  assert.match(requests[0].url, /shared%2Fid.*singleEvents=true/);
  assert.equal(requests[1].headers.Authorization, "Bearer refreshed");
  assert.match(requests[2].url, /pageToken=next/);
  await assert.rejects(api.updateEvent("shared/id", { id: "instance-1", etag: '"rev1"' }, { summary: "Updated" }), { status: 412 });
  assert.equal(requests[3].headers["If-Match"], '"rev1"');
});

test("task sync creates one deterministic event, pulls a reschedule safely and avoids recreating deleted events", async () => {
  const task = { id: "1", legacyId: "1", title: "- [ ] Review plan", status: " ", dueDate, time: "09:30 - 10:30", filePath: "Work.md", taskLocation: { startLine: 1 } };
  const candidate = { ...task, id: "2", legacyId: "2", time: undefined, duration: 60 };
  let content = task.title;
  const cache = { Pending: { "Work.md": [task, candidate] }, Completed: {} };
  const plugin = {
    settings: { data: settings },
    app: { vault: { getFileByPath: () => ({}), process: async (_file, update) => { content = update(content); } } },
    vaultScanner: { tasksCache: cache, extractTasksFromFiles: async () => true },
  };
  let event;
  let inserts = 0;
  let patches = 0;
  const calendar = { id: "work", accessRole: "owner" };
  const api = {
    listTaskEvents: async () => event ? [event] : [],
    getEvent: async () => { if (!event) throw new GoogleCalendarError("Gone", 404); return event; },
    createEvent: async (_, fields) => { inserts++; return event = { ...fields, etag: '"first"' }; },
    updateEvent: async (_, old, fields) => { patches++; assert.equal(old.etag, event.etag); return event = { ...event, ...fields }; },
  };
  const context = {
    api, calendars: [calendar], target: calendar, bindings: Object.create(null), auto: true, vaultId: "123",
    assertCurrent() {}, assertAuto() {}, save() {},
  };
  const sync = new GoogleCalendarSync(plugin);
  assert.equal((await sync.run(context)).error, undefined);
  assert.equal(inserts, 1);
  assert.match(event.id, /^taskboard[0-9a-f]{64}$/);
  assert.equal(event.summary, "Review plan");
  assert.equal(context.bindings["2"], undefined);
  assert.equal((await sync.run(context)).changed, false);

  event = { ...event, start: { dateTime: "2026-12-09T17:00:00.000Z" }, end: { dateTime: "2026-12-09T18:00:00.000Z" } };
  assert.equal((await sync.run(context)).error, undefined);
  assert.match(content, /12:00.*13:00/);
  assert.equal(patches, 0);

  task.title = content;
  task.time = "12:00 - 13:00";

  task.time = "13:00 - 14:00";
  event = { ...event, start: { dateTime: "2026-12-09T19:00:00.000Z" }, end: { dateTime: "2026-12-09T20:00:00.000Z" } };
  assert.equal((await sync.run(context)).error.status, 409);
  assert.equal(patches, 0);
  assert.equal((await sync.run(context, task)).error, undefined);
  assert.equal(patches, 1);
  assert.equal(event.start.dateTime, "2026-12-09T18:00:00.000Z");

  event = undefined;
  assert.equal((await sync.run(context)).error, undefined);
  assert.equal(context.bindings["1"].deleted, true);
  assert.equal((await sync.run(context)).error, undefined);
  assert.equal(inserts, 1);
});

test("task notes receive a persistent ID and update only their verified schedule fields", async () => {
  const noteData = structuredClone(durationSettings);
  const propId = key => noteData.taskProperties.find(p => p.key === key).id;
  const fm = {
    [propId("title")]: "Read notes",
    [propId("tags")]: [noteData.taskNoteIdentifierTag],
    custom: "2026-12-09T09:30:00", [propId("duration")]: 45, unrelated: "Keep me",
  };
  const file = { basename: "Note" };
  let scans = 0;
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, data: noteData },
    app: { vault: { read: async () => "", getFileByPath: () => file }, fileManager: { processFrontMatter: async (_file, edit) => edit(fm) } },
    vaultScanner: {
      generateTaskId: () => "100",
      extractTasksFromFiles: async (files, notices, readCurrent) => {
        assert.deepEqual(files, [file]);
        assert.equal(notices, false);
        assert.equal(readCurrent, true);
        scans++;
        return true;
      },
    },
  };
  const task = { ...extractTaskNoteProperties(fm, plugin.settings), legacyId: "", filePath: "Note.md" };
  assert.equal(await ensureTaskId(plugin, task, () => {}), "100");
  assert.equal(fm[propId("id")], "100");
  task.legacyId = "100";
  const local = getTaskSchedule(noteData, task, true);
  const remote = { start: { dateTime: "2026-12-10T19:00:00Z" }, end: { dateTime: "2026-12-10T19:30:00Z" } };
  const changes = scheduleToTaskFields(noteData, local, remote);
  await applyGoogleSchedule(plugin, task, local, changes, scheduleKey(remote), () => {});
  const saved = extractTaskNoteProperties(fm, plugin.settings);
  assert.equal(saved.custom, Date.parse(remote.start.dateTime));
  assert.equal(saved.duration, 30);
  assert.equal(fm.unrelated, "Keep me");
  assert.equal(scans, 2);
  await assert.rejects(applyGoogleSchedule(plugin, task, local, changes, scheduleKey(remote), () => {}), { status: 409 });
});

test("Two way sync replaces Google feeds, lists calendars, and saves edits", async () => {
  const secrets = new Map([["task-board-google-calendar-client", JSON.stringify({
    clientId: "fixture.apps.googleusercontent.com", clientSecret: "desktop-fixture",
  })]]);
  const preferences = new Map();
  const readOnly = { id: "read-only", accessRole: "reader", selected: true };
  const primary = { id: "primary", accessRole: "owner", primary: true };
  const hidden = { id: "hidden", accessRole: "owner", selected: true, hidden: true };
  const plugin = {
    app: {
      secretStorage: { getSecret: key => secrets.get(key) ?? null, setSecret: (key, value) => secrets.set(key, value) },
      loadLocalStorage: key => preferences.get(key),
      saveLocalStorage: (key, value) => preferences.set(key, structuredClone(value)),
    },
    settings: { data: settings },
  };
  const start = new Date("2026-12-09T15:00:00Z");
  const end = new Date("2026-12-09T16:00:00Z");
  let event = { id: "existing", etag: '"1"', summary: "Original title", start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } };
  const shared = { ...event, id: "shared", summary: "Shared event" };
  const requests = [];
  let callback;
  let browserOpens = 0;
  let exchange;
  let service;
  let reopened;
  let blockPrimaryEvents;
  let primaryEventStatus = 200;
  const originalWindow = globalThis.window;
  const originalRequest = globalThis.googleCalendarTestRequest;
  globalThis.window = {
    require: module => {
      if (module === "node:http") return http;
      if (module === "node:crypto") return crypto;
      assert.equal(module, "electron");
      return { shell: { openExternal: async url => {
        browserOpens++;
        const auth = new URL(url);
        const redirect = new URL(auth.searchParams.get("redirect_uri"));
        exchange = { clientId: auth.searchParams.get("client_id"), redirect: redirect.href };
        redirect.searchParams.set("state", auth.searchParams.get("state"));
        redirect.searchParams.set("code", "fake-consent");
        callback = fetch(redirect);
        assert.equal((await callback).status, 200);
      } } };
    },
  };
  globalThis.googleCalendarTestRequest = async ({ url, method, headers, body }) => {
    const address = new URL(url);
    const { pathname } = address;
    requests.push([method, pathname]);
    if (address.origin === "https://oauth2.googleapis.com") {
      const fields = new URLSearchParams(body);
      if (pathname === "/revoke") {
        assert.equal(fields.get("token"), "mock-refresh");
        return { status: 200 };
      }
      assert.equal(pathname, "/token");
      assert.equal(fields.get("client_id"), "fixture.apps.googleusercontent.com");
      assert.equal(fields.get("client_secret"), "desktop-fixture");
      if (fields.get("grant_type") === "authorization_code") {
        assert.equal(exchange.clientId, fields.get("client_id"));
        assert.equal(exchange.redirect, fields.get("redirect_uri"));
        assert.equal(fields.get("code"), "fake-consent");
        return { status: 200, json: { access_token: "first-token", refresh_token: "mock-refresh", expires_in: 3600 } };
      }
      assert.equal(fields.get("grant_type"), "refresh_token");
      assert.equal(fields.get("refresh_token"), "mock-refresh");
      return { status: 200, json: { access_token: "renewed-token", expires_in: 3600 } };
    }
    assert.equal(address.origin, "https://www.googleapis.com");
    if (pathname === "/calendar/v3/users/me/calendarList") {
      return { status: 200, json: { items: [primary, readOnly, hidden] } };
    }
    if (pathname === "/calendar/v3/calendars/primary/events") {
      if (headers.Authorization === "Bearer first-token") return { status: 401 };
      assert.equal(headers.Authorization, "Bearer renewed-token");
      await blockPrimaryEvents?.();
      return { status: primaryEventStatus, json: { items: [event] } };
    }
    if (pathname === "/calendar/v3/calendars/read-only/events") {
      return { status: 200, json: { items: [shared] } };
    }
    assert.equal(pathname, "/calendar/v3/calendars/primary/events/existing");
    assert.equal(method, "PATCH");
    assert.equal(headers["If-Match"], event.etag);
    assert.equal(headers.Authorization, "Bearer renewed-token");
    event = { ...event, ...JSON.parse(body), etag: '"2"' };
    return { status: 200, json: event };
  };
  try {
    service = new GoogleCalendarService(plugin);
    plugin.googleCalendar = service;
    const feeds = plugin.calendarFeeds = new CalendarFeeds(plugin);
    feeds.sources = [
      { id: "google", group: "google", enabled: true },
      { id: "other", group: "other", enabled: true },
    ];
    await service.connect("two-way");
    assert.deepEqual(feeds.sources.map(source => source.enabled), [false, true]);
    await callback;
    assert.equal(service.ready, true);
    assert.deepEqual(service.shown, ["primary"]);
    service.setShown("read-only", true);

    const selected = (await service.events(start, end)).events;
    assert.deepEqual(selected.map(entry => entry.event.summary), ["Original title", "Shared event"]);
    await assert.rejects(service.update(selected[1], { summary: "Rejected" }), /read only/);
    await service.update(selected[0], { summary: "Edited in Task Board" });
    service.setShown("read-only", false);

    reopened = new GoogleCalendarService(plugin);
    await reopened.refresh();
    assert.equal(reopened.mode, "two-way");
    assert.equal(browserOpens, 1);
    assert.deepEqual((await reopened.events(start, end)).events.map(entry => entry.event.summary), ["Edited in Task Board"]);
    const unwatch = reopened.watchEventRange(start, end);
    const started = Promise.withResolvers();
    const pending = Promise.withResolvers();
    blockPrimaryEvents = () => { started.resolve(); return pending.promise; };
    const refreshing = reopened.refreshEvents();
    await started.promise;
    assert.equal(reopened.eventsRefreshing, true);
    const viewEvents = reopened.events(start, end);
    pending.resolve();
    await refreshing;
    assert.equal(reopened.eventsRefreshing, false);
    assert.equal((await viewEvents).events[0].event.summary, "Edited in Task Board");
    primaryEventStatus = 503;
    await assert.rejects(reopened.refreshEvents(), /Couldn't load 1 selected Google calendar/);
    assert.equal(reopened.eventsRefreshing, false);
    unwatch();
    await reopened.disconnect(true);
    assert.equal(reopened.mode, undefined);
    assert.deepEqual((await reopened.events(start, end)).events, []);
    assert.deepEqual(requests.filter(([method]) => method === "POST" || method === "PATCH"), [
      ["POST", "/token"], ["POST", "/token"], ["PATCH", "/calendar/v3/calendars/primary/events/existing"], ["POST", "/revoke"],
    ]);
  } finally {
    service?.dispose();
    reopened?.dispose();
    globalThis.window = originalWindow;
    globalThis.googleCalendarTestRequest = originalRequest;
  }
});

test("Two way sync rejects a client ID stored as the secret before opening the browser", async () => {
  const clientId = "synthetic-client.apps.googleusercontent.com";
  const invalid = { clientId, clientSecret: clientId };
  const service = new GoogleCalendarService({
    app: { secretStorage: {
      getSecret: key => key === "task-board-google-calendar-client" ? JSON.stringify(invalid) : null,
      setSecret: () => assert.fail("Invalid credentials must not be stored"),
    } },
  });
  const expected = /Client secret field contains a client ID/;
  assert.throws(() => service.oauth.saveCredentials(invalid), expected);
  await assert.rejects(service.connect("two-way"), expected);
  assert.equal(service.mode, undefined);
  assert.match(service.signInError.message, expected);
  assert.equal(service.signInError.mode, "two-way");
  service.dispose();
});

test("OAuth logs a rejected token exchange without printing credentials, codes, URLs, or response details", async () => {
  const originalRequest = globalThis.googleCalendarTestRequest;
  const originalInfo = console.info;
  const logs = [];
  let callback;
  try {
    console.info = (...args) => logs.push(args);
    globalThis.googleCalendarTestRequest = async () => ({
      status: 401,
      json: { error: "invalid_client", error_description: "private Google response", access_token: "synthetic-access" },
    });
    const controller = new AbortController();
    const result = authorizeDesktop({ clientId: "synthetic-id", clientSecret: "synthetic-secret" }, controller.signal, url => {
      callback = (async () => {
        const auth = new URL(url);
        const redirect = new URL(auth.searchParams.get("redirect_uri"));
        redirect.searchParams.set("code", "synthetic-authorization-code");
        redirect.searchParams.set("state", auth.searchParams.get("state"));
        const response = await fetch(redirect);
        assert.equal(response.status, 200);
        assert.match(await response.text(), /Return to Obsidian to finish connecting/);
      })();
      void callback.catch(() => controller.abort());
    }, () => ({ http, crypto }));
    await assert.rejects(result, { status: 401, message: /Verify that the client ID and secret belong to the same Desktop app/ });
    await callback;
    const serialized = JSON.stringify(logs);
    assert.match(serialized, /authorization code received.*token exchange still pending/);
    assert.match(serialized, /"grant":"authorization_code"/);
    assert.match(serialized, /"status":401,"code":"invalid_client"/);
    assert.doesNotMatch(serialized, /synthetic-|private Google response|https?:|code_verifier/);
  } finally {
    console.info = originalInfo;
    globalThis.googleCalendarTestRequest = originalRequest;
  }
});

test("moving calendar settings preserves legacy preferences and fills partial nested settings", () => {
  const data = migrateCalendarView({
    calendarShowAllDayRow: false,
    calendarTimeDisplay: "both",
    googleCalendarVaultId: "existing-vault-identity",
    googleCalendarEventColor: "#cd4700",
    calendarView: { calendarTimeDisplay: "actual", autoConvertEventToNote: true, newNoteFolder: "Events" },
  });
  assert.equal(data.calendarShowAllDayRow, false);
  assert.equal(data.calendarTimeDisplay, "actual");
  assert.equal(data.googleCalendarVaultId, "existing-vault-identity");
  assert.equal(data.googleCalendarEventColor, "#cd4700");
  assert.equal(data.autoConvertEventToNote, true);
  assert.equal(data.newNoteFolder, "Events");
  assert.equal(data.newTaskType, DEFAULT_SETTINGS.data.calendarView.newTaskType);
  assert.equal(migrateCalendarView({ calendarView: { googleCalendarEventColor: "" }, googleCalendarEventColor: "#aaa" }).googleCalendarEventColor, "");
});

test("single Google events become distinct offline task notes, reconcile changes, and unlink after deletion", async () => {
  const data = structuredClone(DEFAULT_SETTINGS.data);
  data.calendarView.newNoteFolder = "";
  const prop = key => data.taskProperties.find(prop => prop.key === key).id;
  const files = new Map();
  const storage = new Map();
  let nextId = 9;
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, data },
    app: {
      metadataCache: { getFileCache: file => ({ frontmatter: file.fm }) },
      vault: {
        getFileByPath: path => files.get(path),
        getMarkdownFiles: () => [...files.values()],
        read: async file => "---\n" + JSON.stringify(file.fm) + "\n---\n" + file.body,
        create: async (path, text) => {
          const file = { path, basename: path.split("/").at(-1).slice(0, -3), fm: JSON.parse(text.split("\n")[1]), body: "" };
          assert.equal(files.has(path), false);
          files.set(path, file);
          return file;
        },
      },
      fileManager: { processFrontMatter: async (file, update) => { update(file.fm); } },
    },
    vaultScanner: { generateTaskId: () => String(nextId++), extractTasksFromFiles: async () => true },
  };
  const calendar = { id: "work", accessRole: "owner" };
  const otherCalendar = { id: "private", accessRole: "owner" };
  const key = (id, eventId) => `${id}:${eventId}`;
  const event = { id: "original-google-id", summary: "Workshop", location: "Studio", etag: '"one"',
    start: { date: "2026-12-08" }, end: { date: "2026-12-11" }, attendees: [{ email: "unused@example.invalid" }],
    reminders: { useDefault: false, overrides: [{ method: "email", minutes: 20 }] } };
  storage.set(key(calendar.id, event.id), event);
  let patches = 0;
  let deletes = 0;
  let inserts = 0;
  const api = {
    getEvent: async (calendarId, id) => {
      const event = storage.get(key(calendarId, id));
      if (!event) throw new GoogleCalendarError("Missing", 404);
      return event;
    },
    listNoteEvents: async () => [],
    createEvent: async (calendarId, fields) => {
      inserts++;
      const result = { id: "google-assigned-id", ...fields };
      storage.set(key(calendarId, result.id), result);
      return result;
    },
    updateEvent: async (calendarId, existing, fields) => {
      patches++;
      assert.equal(existing.etag, storage.get(key(calendarId, existing.id)).etag);
      const result = { ...existing, ...fields };
      storage.set(key(calendarId, existing.id), result);
      return result;
    },
    deleteEvent: async (calendarId, event) => { deletes++; storage.delete(key(calendarId, event.id)); },
  };
  const context = { accountId: "test-account", calendars: [calendar, otherCalendar], api, assertCurrent() {} };
  const toTask = file => {
    const fields = extractTaskNoteProperties(file.fm, plugin.settings);
    return { ...fields, legacyId: fields.id, filePath: file.path };
  };
  let notes = new GoogleEventNotes(plugin);
  await notes.importFetched(context, [{ calendar, event }, { calendar, event }, {
    calendar, event: { ...event, id: "instance-id", recurringEventId: "series" },
  }], () => true);
  assert.equal(files.size, 1);
  const [file] = files.values();
  assert.equal(file.fm[prop("id")], "9");
  assert.equal(file.fm.googleCalendarEvent.eventId, event.id);
  assert.equal(file.fm.googleCalendarEvent.event.location, "Studio");
  assert.equal(file.fm.googleCalendarEvent.event.attendees, undefined);
  assert.deepEqual(file.fm[prop("reminder")], fromGoogleReminders(event.reminders));
  const offline = assignedTimeByDay(plugin, { Pending: [toTask(file)], Completed: [] }, "2026-12-08", "2026-12-12", "2026-12-09");
  assert.deepEqual([...offline.keys()], ["2026-12-08", "2026-12-09", "2026-12-10"]);
  assert.equal(offline.get("2026-12-10")[0].startMinutes, null);
  notes = new GoogleEventNotes(plugin); // Fresh index; the frontmatter is the durable identity.
  assert.equal(await notes.import(context, { calendar, event: { ...event, summary: "Renamed in Google" } }), file);
  assert.notEqual(await notes.import(context, { calendar: otherCalendar, event }), file);
  storage.set(key(otherCalendar.id, event.id), event);

  file.body = "User's notes";
  file.fm.extra = "custom field";
  file.fm[prop("title")] = "Workshop prep";
  const moved = { ...event, etag: '"two"', start: { date: "2026-12-09" }, end: { date: "2026-12-12" } };
  storage.set(key(calendar.id, event.id), moved);
  await notes.refresh(context);
  assert.equal(patches, 1);
  assert.equal(storage.get(key(calendar.id, event.id)).summary, "Workshop prep");
  assert.equal(file.fm.googleCalendarEvent.event.start.date, "2026-12-09");
  assert.equal(file.body, "User's notes");
  assert.equal(file.fm.extra, "custom field");

  // Editing the universal day of a multi-day all-day note keeps its original length.
  file.fm[prop(data.universalDate)] = "2026-12-15";
  await notes.refresh(context, true);
  assert.equal(patches, 2);
  assert.deepEqual(storage.get(key(calendar.id, event.id)).end, { date: "2026-12-18" });

  file.fm[prop("title")] = "Local title";
  storage.set(key(calendar.id, event.id), { ...moved, summary: "Remote title" });
  await assert.rejects(notes.refresh(context), /changed the same field/);
  assert.equal(patches, 2);
  assert.equal(file.fm[prop("title")], "Local title");

  await notes.remove(context, toTask(file), () => {});
  assert.equal(deletes, 1);
  assert.equal(readEventNoteLink(file.fm.googleCalendarEvent), undefined);
  assert.equal(file.fm[prop("id")], "9");
  assert.equal(file.body, "User's notes");
  assert.equal(files.size, 2);

  file.fm[prop("startDate")] = file.fm[prop(data.universalDate)];
  file.fm[prop("time")] = "20:30 - 21:30";
  const startReminder = { id: "start", type: "relative", relatedTo: "startDate", offset: "-PT15M" };
  file.fm[prop("reminder")] = [startReminder];
  const link = await notes.export(context, toTask(file), calendar, "vault-identity");
  assert.equal(inserts, 1);
  assert.equal(link.eventId, "google-assigned-id");
  assert.equal(file.fm.googleCalendarEvent.eventId, "google-assigned-id");
  const remoteID = key(calendar.id, link.eventId);
  const outgoing = storage.get(remoteID);
  assert.deepEqual(outgoing.reminders, { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] });
  const oldReminders = { useDefault: false, overrides: [{ method: "popup", minutes: 1245 }] };
  file.fm.googleCalendarEvent.localReminders = noteReminderKey(toTask(file), outgoing.start);
  file.fm.googleCalendarEvent.event.reminders = oldReminders;
  storage.set(remoteID, { ...outgoing, etag: '"old-anchor"', reminders: oldReminders });
  await notes.refresh(context, true);
  assert.equal(patches, 3);
  assert.deepEqual(storage.get(remoteID).reminders, outgoing.reminders);
  assert.deepEqual(file.fm[prop("reminder")], [startReminder]);
  await notes.refresh(context, true);
  assert.equal(patches, 3, "A corrected reminder does not trigger another write");

  storage.set(remoteID, { ...outgoing, etag: '"reminders"', reminders: { useDefault: false, overrides: [
    { method: "popup", minutes: 15 }, { method: "email", minutes: 30 },
  ] } });
  await notes.refresh(context);
  assert.equal(patches, 3, "An external reminder edit alone is not overwritten");
  assert.deepEqual(file.fm[prop("reminder")], [
    startReminder,
    fromGoogleReminders(storage.get(remoteID).reminders)[1],
  ]);
  file.fm[prop("reminder")][0].offset = "-PT5M";
  await notes.refresh(context, true);
  assert.deepEqual(storage.get(remoteID).reminders.overrides, [{ method: "popup", minutes: 5 }, { method: "email", minutes: 30 }]);
  file.fm[prop("reminder")] = [];
  await notes.refresh(context, true);
  assert.deepEqual(storage.get(remoteID).reminders, { useDefault: false, overrides: [] });
  delete file.fm[prop("reminder")];
  await notes.refresh(context, true);
  assert.deepEqual(storage.get(remoteID).reminders, { useDefault: true });
  storage.set(remoteID, { ...storage.get(remoteID), reminders: { useDefault: false, overrides: [] } });
  await notes.refresh(context);
  assert.deepEqual(file.fm[prop("reminder")], []);
  storage.get(remoteID).reminders = { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] };
  file.fm[prop("reminder")] = [{ id: "other", type: "relative", relatedTo: "due", offset: "-PT20M" }];
  await assert.rejects(notes.refresh(context, true), /Reminders changed/);

  storage.delete(key(calendar.id, link.eventId));
  await notes.refresh(context);
  assert.equal(file.fm.googleCalendarEvent.archived, true);
  assert.equal(file.fm[prop("id")], "9");
});

test("note documents sync across two vaults with timestamps, description preservation and conflict checks", async () => {
  const calendar = { id: "calendar", accessRole: "owner" };
  let event = {
    id: "syncable-event", etag: '"r1"', summary: "Review",
    start: { date: "2026-12-10" }, end: { date: "2026-12-11" },
    updated: "2026-12-10T08:00:00Z", description: "<b>Original agenda</b>",
  };
  let patches = 0;
  const context = {
    accountId: "signed-in-account", calendars: [calendar], assertCurrent() {},
    api: {
      getEvent: async () => event,
      updateEvent: async (_calendar, old, fields) => {
        assert.equal(old.etag, event.etag);
        patches++;
        return event = { ...event, ...fields, updated: `2026-12-10T08:${String(patches).padStart(2, "0")}:00Z`, etag: `"patch-${patches}"` };
      },
    },
  };
  const vault = firstId => {
    const data = structuredClone(DEFAULT_SETTINGS.data);
    data.calendarView.newNoteFolder = "";
    const files = new Map();
    const read = file => `---\n${JSON.stringify(file.fm)}\n---\n${file.body}`;
    const store = (file, content) => {
      const end = content.indexOf("\n---", 4);
      file.fm = JSON.parse(content.slice(4, end));
      file.body = content.slice(end + 5);
    };
    const plugin = {
      settings: { ...DEFAULT_SETTINGS, data },
      app: {
        metadataCache: { getFileCache: file => ({ frontmatter: file.fm }) },
        vault: {
          getMarkdownFiles: () => [...files.values()], getFileByPath: path => files.get(path),
          read: async file => read(file),
          create: async (path, content) => {
            const file = { path, basename: path.slice(0, -3) };
            store(file, content);
            files.set(path, file);
            return file;
          },
          process: async (file, callback) => store(file, callback(read(file))),
        },
        fileManager: { processFrontMatter: async (file, callback) => callback(file.fm) },
      },
      vaultScanner: { generateTaskId: () => String(firstId++), extractTasksFromFiles: async () => true },
    };
    return { data, notes: new GoogleEventNotes(plugin), property: key => data.taskProperties.find(prop => prop.key === key).id };
  };

  const first = vault(101);
  const existingCopy = vault(201);
  const previousImport = await existingCopy.notes.import(context, { calendar, event });
  const file = await first.notes.import(context, { calendar, event });
  assert.equal(file.fm.googleCalendarEvent.event.updated, event.updated);
  file.fm[first.property("priority")] = "high";
  file.fm.project = ["calendar"];
  file.body = "Notes about café ☕\n\n<literal>\n";
  await first.notes.refresh(context, true);
  assert.equal(patches, 0, "Document sync is off by default");
  event = { ...event, updated: "2026-12-10T08:00:30Z" };
  await first.notes.refresh(context);
  assert.equal(file.fm.googleCalendarEvent.event.updated, event.updated);
  assert.equal(file.body, "Notes about café ☕\n\n<literal>\n");

  first.data.calendarView.syncEventNoteContent = true;
  await first.notes.refresh(context, true);
  assert.equal(patches, 1);
  const payload = splitGoogleNoteDescription(event.description);
  assert.equal(payload.description, "<b>Original agenda</b>");
  assert.match(payload.markdown, /"project":\["calendar"\]/);
  assert.ok(payload.markdown.endsWith(file.body));
  assert.ok(!payload.markdown.includes("googleCalendarEvent"));
  assert.equal(file.fm.googleCalendarEvent.event.updated, event.updated);

  existingCopy.data.calendarView.syncEventNoteContent = true;
  await existingCopy.notes.refresh(context);
  assert.equal(previousImport.fm[existingCopy.property("id")], "201");
  assert.equal(previousImport.body, file.body);
  assert.deepEqual(previousImport.fm.project, ["calendar"]);

  const second = vault(301);
  second.data.calendarView.syncEventNoteContent = true;
  const restored = await second.notes.import(context, { calendar, event });
  assert.equal(restored.fm[second.property("id")], "301");
  assert.equal(restored.fm[second.property("priority")], "high");
  assert.equal(restored.body, file.body);
  assert.deepEqual(restored.fm.project, ["calendar"]);
  await second.notes.refresh(context, true);
  assert.equal(patches, 1, "Restoring a copy with a different internal ID does not republish it");

  file.fm[first.property("reminder")] = []; // Change only the native field on the other device.
  restored.body = "Updated from the second vault\n";
  restored.fm.project = ["updated"];
  event = { ...event, summary: "New Google title", updated: "2026-12-10T08:02:00Z", etag: '"google-edit"' };
  await second.notes.refresh(context, true);
  await first.notes.refresh(context);
  assert.equal(patches, 3);
  assert.equal(file.fm[first.property("title")], "New Google title");
  assert.equal(file.fm[first.property("id")], "101");
  assert.equal(file.body, restored.body);
  assert.deepEqual(file.fm.project, ["updated"]);
  assert.deepEqual(event.reminders, { useDefault: false, overrides: [] });
  assert.equal(file.fm.googleCalendarEvent.event.description, "<b>Original agenda</b>");

  restored.body = "Second device edit\n";
  await second.notes.refresh(context, true);
  file.body = "Conflicting first device edit\n";
  await assert.rejects(first.notes.refresh(context, true), /content differs/);
  assert.equal(file.body, "Conflicting first device edit\n");
  assert.equal(patches, 4);

  // A local-only reminder label should survive the optional document sync.
  const reminderProperty = second.property("reminder");
  restored.fm[reminderProperty] = [{ id: "named", type: "relative", relatedTo: GOOGLE_EVENT_START,
    offset: "-PT15M", googleMethod: "email" }];
  await second.notes.refresh(context, true);
  const reader = vault(401);
  reader.data.calendarView.syncEventNoteContent = true;
  const readerFile = await reader.notes.import(context, { calendar, event });
  restored.fm[reminderProperty][0].description = "Bring the agenda";
  await second.notes.refresh(context, true);
  await reader.notes.refresh(context);
  assert.deepEqual(readerFile.fm[reader.property("reminder")], restored.fm[reminderProperty]);
  assert.deepEqual(event.reminders, { useDefault: false, overrides: [{ method: "email", minutes: 15 }] });
  assert.equal(patches, 6);

  readerFile.body = "Second device edit\n\n# Activity\n> Below data is generated by the Task Board plugin. Editing it manually may corrupt it.\n\n"
    + "## Comment\nId: 1234567890\nvisible: true\ndate-time: 2026-12-10T09_00_00\n`````tb-comment\nMy private comment\n`````\n";
  readerFile.fm.project = ["shared"];
  await reader.notes.refresh(context, true);
  assert.doesNotMatch(splitGoogleNoteDescription(event.description).markdown, /# Activity|My private comment/);
  assert.match(readerFile.body, /My private comment/);
  await second.notes.refresh(context);
  restored.body = "A new shared edit\n";
  await second.notes.refresh(context, true);
  await reader.notes.refresh(context);
  assert.match(readerFile.body, /^A new shared edit/);
  assert.match(readerFile.body, /My private comment/);
  assert.match(readerFile.body, /property: "description"/);
});
