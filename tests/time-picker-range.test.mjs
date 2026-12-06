import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: 'export { readTimeRange, updateTimeRange, formatTimeRange, normalizeTimeValue } from "./src/ui/modals/time_picker/TimePickerComponent.ts";',
    resolveDir: process.cwd(),
  },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "Mock Obsidian component", setup(api) {
    api.onResolve({ filter: /^obsidian$/ }, ({ path }) => ({ path, namespace: "mock" }));
    api.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: "export class Component {}" }));
  } }],
});
const { readTimeRange, updateTimeRange, formatTimeRange, normalizeTimeValue } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

test("auto-fills one hour past the selected start, including across midnight", () => {
  assert.equal(formatTimeRange(readTimeRange()), "");
  let range = updateTimeRange(readTimeRange(), "start", "23:45");
  assert.equal(formatTimeRange(range), "23:45 - 00:45");
  range = updateTimeRange(range, "start", "23:10");
  assert.equal(formatTimeRange(range), "23:10 - 00:10");
});

test("preserves an explicit end time for both new and existing ranges", () => {
  const existing = readTimeRange("9:15 AM - 12:40 PM");
  assert.equal(formatTimeRange(updateTimeRange(existing, "start", "10:00")), "10:00 - 12:40");
  const manualEnd = updateTimeRange(updateTimeRange(readTimeRange(), "start", "12:00"), "end", "14:30");
  assert.equal(formatTimeRange(updateTimeRange(manualEnd, "start", "13:00")), "13:00 - 14:30");
  assert.equal(normalizeTimeValue("9:15 AM"), "09:15");
});
