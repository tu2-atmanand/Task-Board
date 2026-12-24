import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

process.env.TZ = "Etc/UTC";

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./src/services/external_calendar/CalendarFeeds.ts";
    export * from "./src/services/google_calendar/CalendarEventLayout.ts";
    export { TFile } from "obsidian";
  ` },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-fixture", setup(builder) {
    builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: `
      export const requestUrl = options => globalThis.calendarFeedRequest(options);
      export class Notice {}
      export class TFile {}
    ` }));
  } }],
});
const { CalendarFeeds, googleEventsByDay, TFile, feedUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
);

const fixture = [
  "BEGIN:VCALENDAR", "VERSION:2.0",
  "BEGIN:VEVENT", "UID:all-day", "DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261226",
  "SUMMARY:Holiday", "END:VEVENT",
  "BEGIN:VEVENT", "UID:series", "DTSTART:20261223T100000Z", "DTEND:20261223T110000Z",
  "RRULE:FREQ=DAILY;COUNT=5", "EXDATE:20261225T100000Z", "SUMMARY:Recurring", "END:VEVENT",
  "BEGIN:VEVENT", "UID:series", "RECURRENCE-ID:20261227T100000Z", "DTSTART:20261224T150000Z",
  "DTEND:20261224T160000Z", "SUMMARY:Moved", "END:VEVENT",
  "BEGIN:VEVENT", "UID:series", "RECURRENCE-ID:20261224T100000Z", "STATUS:CANCELLED", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");
const from = new Date("2026-12-24T00:00:00");
const to = new Date("2026-12-27T00:00:00");
const source = { id: "work", group: "other", kind: "url", address: "https://example.test/feed?key=test",
  name: "Work", enabled: true, hours: 1, color: "#abcdef" };

function pluginFixture() {
  const saved = new Map();
  return {
    googleCalendar: {},
    registerInterval() {},
    app: {
      secretStorage: { getSecret: key => saved.get(key), setSecret: (key, value) => saved.set(key, value) },
      vault: { getAbstractFileByPath: () => new TFile(), cachedRead: async () => fixture },
    },
  };
}

test("a vault calendar lays out all-day spans, exclusions, cancellations and moved occurrences as read-only cards", async () => {
  const feeds = new CalendarFeeds(pluginFixture());
  feeds.set({ ...source, kind: "file", address: "Calendar/work.ics" });
  await feeds.refresh(source.id);
  const entries = feeds.events(from, to);
  assert.equal(entries.length, 3);
  assert.ok(entries.every(entry => entry.feed && entry.calendar.accessRole === "reader"));
  const days = googleEventsByDay(entries, "2026-12-24", "2026-12-26");
  const titles = day => days.get(day)?.map(entry => entry.google.event.summary).sort();
  assert.deepEqual(titles("2026-12-24"), ["Holiday", "Moved"]);
  assert.deepEqual(titles("2026-12-25"), ["Holiday"]);
  assert.deepEqual(titles("2026-12-26"), ["Recurring"]);
});

test("URL refresh reuses validators and keeps visible events after a provider error, but never after removal", async () => {
  const plugin = pluginFixture();
  const feeds = new CalendarFeeds(plugin);
  const original = globalThis.calendarFeedRequest;
  const requests = [];
  try {
    globalThis.calendarFeedRequest = async request => {
      requests.push(request);
      if (requests.length === 1) return { status: 200, text: fixture, headers: { etag: "fixture-version" } };
      return { status: requests.length === 2 ? 304 : 503, headers: {} };
    };
    feeds.set(source);
    await feeds.refresh(source.id);
    assert.equal(requests.length, 1);
    await feeds.refresh(source.id);
    assert.deepEqual(requests[1].headers, { "If-None-Match": "fixture-version" });
    await feeds.refresh(source.id);
    assert.match(feeds.status(source.id).error, /Couldn't refresh/);
    assert.equal(feeds.events(from, to).length, 3);
    feeds.remove(source.id);
    assert.equal(feeds.events(from, to).length, 0);
    assert.equal(feedUrl("webcal://example.test/work.ics"), "https://example.test/work.ics");
    assert.throws(() => feedUrl("file:///work.ics"), /HTTPS/);
  } finally { globalThis.calendarFeedRequest = original; }
});
