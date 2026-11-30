import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/core/managers/Recurrence/CalendarOccurrences.ts"],
  bundle: true, platform: "node", format: "esm", write: false,
});
const { calendarOccurrences } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const dates = {
  current: "2026-11-26", scheduled: "2026-11-27", finished: false,
  from: "2026-11-23", to: "2026-11-30", today: "2026-11-26",
};
const entries = (input) => Object.fromEntries(calendarOccurrences({ ...dates, ...input }));

test("scheduled series shows recorded completions, the active date and bounded projections with the start-date offset", () => {
  assert.deepEqual(entries({
    rule: "DTSTART:20261124;FREQ=DAILY;COUNT=8",
    completeInstances: ["2026-11-24", "bad-date"], skippedInstances: ["2026-11-26"],
  }), {
    "2026-11-23": "completed", "2026-11-24": "projection", "2026-11-26": "current",
    "2026-11-27": "projection", "2026-11-28": "projection", "2026-11-29": "projection", "2026-11-30": "projection",
  });
});

test("completion anchored series uses actual past completions and estimates remaining dates from today when overdue", () => {
  assert.deepEqual(entries({
    rule: "DTSTART:20261122;FREQ=DAILY;INTERVAL=2;COUNT=3",
    anchor: "completion", current: "2026-11-24", scheduled: "2026-11-24",
    today: "2026-11-25", completeInstances: ["2026-11-23"], skippedInstances: ["2026-11-27"],
    to: "2026-12-03",
  }), {
    "2026-11-23": "completed", "2026-11-24": "current", "2026-11-29": "projection", "2026-12-01": "projection",
  });
});

test("finished and invalid series retain the actual card and history without inventing future dates", () => {
  assert.deepEqual(entries({
    rule: "DTSTART:20261125;FREQ=DAILY;UNTIL=20261205", finished: true,
    completeInstances: ["2026-11-25", "2026-11-27"],
  }), { "2026-11-24": "completed", "2026-11-25": "projection", "2026-11-26": "completed" });
  assert.deepEqual(entries({ rule: "invalid", completeInstances: ["2026-11-25"] }),
    { "2026-11-24": "completed", "2026-11-26": "current" });
});

test("a finite recurrence cannot create cards beyond its end", () => {
  assert.deepEqual(entries({
    rule: "DTSTART:20261127;FREQ=DAILY;COUNT=2",
  }), { "2026-11-26": "current", "2026-11-27": "projection" });
});
