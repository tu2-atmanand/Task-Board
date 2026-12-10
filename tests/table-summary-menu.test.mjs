import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/ui/task_board_views/TableView/TableHeaderMenu.ts"],
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "obsidian-menu", setup(api) {
    api.onResolve({ filter: /^obsidian$/ }, ({ path }) => ({ path, namespace: "mock" }));
    api.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: `
      class MenuItem {
        setTitle(title) { this.title = title; return this; }
        setIcon() { return this; }
        setChecked() { return this; }
        setDisabled() { return this; }
        onClick(action) { this.action = action; return this; }
        setSubmenu() { this.submenu = new Menu(); return this.submenu; }
      }
      export class Menu {
        items = [];
        addItem(fn) { const item = new MenuItem(); fn(item); this.items.push(item); return this; }
        addSeparator() { return this; }
      }
    ` }));
  }}],
});
const { buildTableHeaderMenu } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

function menuFor(column, config) {
  let patch;
  const menu = buildTableHeaderMenu({
    column, config, hidden: [], pinned: false, canHide: true,
    update: (next) => { patch = next; },
    setPinned() {}, add() {}, hide() {},
  });
  return { menu, click: (title) => {
    const item = menu.items.find((candidate) => candidate.title === title);
    assert.ok(item, title);
    assert.equal(item.submenu, undefined);
    item.action();
    return patch;
  } };
}

test("summaries toggle directly while preserving other selected columns and legacy settings", () => {
  const column = { key: "duration", label: "Duration", numeric: true };
  const current = { summaries: { priority: "count" }, showTotals: true };
  const shown = menuFor(column, current).click("Summarize column");
  assert.deepEqual(shown, { summaries: { priority: "count", duration: "sum" }, showTotals: true });
  const hidden = menuFor(column, shown).click("Hide column summary");
  assert.deepEqual(hidden, { summaries: { priority: "count" }, showTotals: true });
  const last = menuFor({ ...column, key: "priority" }, hidden).click("Hide column summary");
  assert.deepEqual(last, { summaries: {}, showTotals: false });
  const legacy = menuFor(column, { summaries: { duration: "average" }, showTotals: false }).click("Summarize column");
  assert.deepEqual(legacy, { summaries: { duration: "average" }, showTotals: true });
  const text = menuFor({ key: "title", label: "Title", numeric: false }, {}).click("Summarize column");
  assert.equal(text.summaries.title, "count");
});
