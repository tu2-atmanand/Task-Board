import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { loadJsonCacheDataFromDisk } from "./src/utils/JsonFileOperations.ts";
    export { verifySubtasksAndBlockedByTasksAreComplete } from "./src/core/algorithms/ScanningFilterer.ts";
  ` },
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "Host mocks", setup(builder) {
    builder.onResolve({ filter: /^(obsidian|.*BugReporter\.js)$/ }, ({ path }) => ({ path, namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: `
      export const Notice = class {};
      export const TFile = class {};
      export const Platform = {};
      export const moment = {};
      export const parseYaml = JSON.parse, stringifyYaml = JSON.stringify;
      export const normalizePath = (path) => path;
      export const bugReporterManagerInsatance = { addToLogs() {}, showNotice() {} };
    ` }));
  } }],
});
const { loadJsonCacheDataFromDisk, verifySubtasksAndBlockedByTasksAreComplete } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

test("cache reload accepts the previous and short-lived renamed keys without dropping IDs", async () => {
  const original = { Pending: { "example.md": [
    { id: "1", dependsOn: ["468", "267"] },
    { id: "2", blockedByTasks: ["343"] },
    { id: "3", dependsOn: ["468"], blockedByTasks: ["old"] },
  ] }, Completed: {} };
  const plugin = { settings: { data: { tasksCacheFilePath: "", taskProperties: [] } }, app: { vault: {
    configDir: ".obsidian", adapter: { read: async () => JSON.stringify(original) },
  } } };
  const cache = await loadJsonCacheDataFromDisk(plugin);
  assert.deepEqual(cache.Pending["example.md"].map((task) => task.dependsOn), [["468", "267"], ["343"], ["468"]]);
  assert.ok(cache.Pending["example.md"].every((task) => !("blockedByTasks" in task)));
});

test("completion checks the tasks listed in dependsOn", async () => {
  const tasks = { "468": { status: "x" }, "267": { status: " " } };
  const plugin = {
    settings: { data: { boundTaskCompletionToChildTasks: true } },
    vaultScanner: { getTaskFromID: async (id) => tasks[id] },
  };
  assert.equal(await verifySubtasksAndBlockedByTasksAreComplete(plugin, { dependsOn: ["468", "267"] }), false);
  tasks["267"].status = "x";
  assert.equal(await verifySubtasksAndBlockedByTasksAreComplete(plugin, { dependsOn: ["468", "267"] }), true);
});
