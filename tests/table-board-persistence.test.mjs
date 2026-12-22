import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/core/managers/TaskBoardFileManager.ts"],
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{
    name: "mock Obsidian dependencies",
    setup(build) {
      build.onResolve({ filter: /^(obsidian|.*\/(BugReporter|TaskItemUtils)\.js)$/ }, ({ path }) => ({ path, namespace: "mock" }));
      build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
        contents: "export class TFile {} export class Notice {} export const normalizePath = String; export const generateRandomStringId = String; export const bugReporterManagerInsatance = { addToLogs() {} };",
      }));
    },
  }],
});
const { default: TaskBoardFileManager } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

test("rapid saves write the latest table configuration in order and keep other views intact", async () => {
  const { promise: firstWrite, resolve: completeFirstWrite } = Promise.withResolvers();
  const { promise: writeStarted, resolve: markStarted } = Promise.withResolvers();
  const written = [];
  const manager = new TaskBoardFileManager({ app: { vault: { adapter: {
    async write(path, content) {
      assert.equal(path, "Planning.taskboard");
      const parsed = JSON.parse(content);
      if (parsed.views[0].tableView.compact) {
        markStarted();
        await firstWrite;
      }
      written.push(parsed);
    },
  } } } });
  const board = { id: "planning", lastViewIndex: 0, views: [
    { viewId: "table", tableView: { compact: true } }, { viewId: "kanban", viewType: "kanban" },
  ] };
  const first = manager.saveBoard(board, "Planning.taskboard");
  await writeStarted;
  const latest = { ...board, lastViewIndex: 1, views: [{ ...board.views[0], tableView: { compact: false, groupBy: ["status"] } }, board.views[1]] };
  const second = manager.saveBoard(latest, "Planning.taskboard");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(written, []);
  completeFirstWrite();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(written, [board, latest]);
  assert.deepEqual(await manager.loadBoardUsingID(board.id), latest);
});

test("saving an appearance updates the board file and ribbon registry without reordering boards", async () => {
  const registry = {
    other: { boardId: "other", filePath: "Other.taskboard" },
    planning: { boardId: "planning", filePath: "Planning.taskboard", boardName: "Planning", boardDescription: "" },
  };
  const written = [];
  let settingsWrites = 0;
  const plugin = {
    app: { vault: { adapter: { write: async (_, json) => written.push(JSON.parse(json)) } } },
    settings: { data: { taskBoardFilesRegistry: registry } },
    saveSettings: async () => { settingsWrites++; },
  };
  const manager = new TaskBoardFileManager(plugin);
  await manager.initializeFileRegistry();
  const board = { id: "planning", name: "Planning", icon: "calendar", iconColor: "#8c42d2", views: [] };
  assert.equal(await manager.saveBoard(board), true);
  assert.deepEqual(written[0], board);
  assert.equal(registry.planning.icon, "calendar");
  assert.equal(registry.planning.iconColor, "#8c42d2");
  assert.deepEqual(Object.keys(registry), ["other", "planning"]);
  assert.equal(settingsWrites, 1);
  assert.equal(await manager.saveBoard(board), true);
  assert.equal(settingsWrites, 1);
  assert.equal(await manager.saveBoard({ ...board, icon: undefined, iconColor: undefined }), true);
  assert.equal(registry.planning.icon, undefined);
  assert.equal(registry.planning.iconColor, undefined);
  assert.equal(settingsWrites, 2);
});
