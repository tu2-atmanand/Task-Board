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
