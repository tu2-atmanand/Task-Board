import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/ui/task_board_views/TableView/TableColumns.ts"],
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "Mock unused Obsidian API", setup(api) {
    api.onResolve({ filter: /^obsidian$/ }, ({ path }) => ({ path, namespace: "mock" }));
    api.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
      contents: "export const Notice = undefined, normalizePath = undefined, requestUrl = undefined, getLanguage = undefined;",
    }));
  } }],
});
const { getTableColumns, getVisibleTableColumns, setTableColumnVisible } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

const properties = [{ key: "points", name: "Story points", type: "numeric", default: false }];
const columns = getTableColumns(properties).map(({ key }) => key);
const visible = (view) => getVisibleTableColumns(view, properties, columns);
const setVisible = (view, key, show) => ({ ...view, ...setTableColumnVisible(view, properties, key, show) });

test("column visibility changes preserve older overrides and let related properties be toggled independently", () => {
  const legacy = {
    propertiesVisibleInUI: ["title", "tags", "subTasks", "checkbox"],
    tableView: { columnVisibility: { title: false, points: true }, columnWidths: { points: 120 } },
  };
  const updated = setVisible(legacy, "frontmatterTags", false);
  assert.deepEqual(visible(updated), ["body", "tags", "points"]);
  assert.ok(updated.propertiesVisibleInUI.includes("checkbox"));
  assert.equal(updated.tableView.columnVisibility, undefined);
  assert.deepEqual(updated.tableView.columnWidths, { points: 120 });
  assert.deepEqual(visible(setVisible(updated, "frontmatterTags", true)), ["body", "tags", "frontmatterTags", "points"]);
});

test("the last visible column cannot be hidden", () => {
  const view = { propertiesVisibleInUI: ["points"], tableView: {} };
  assert.deepEqual(visible(setVisible(view, "points", false)), ["points"]);
});
