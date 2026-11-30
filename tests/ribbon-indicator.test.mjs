import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({ entryPoints: ["src/services/reminders/RibbonIndicator.ts"], bundle: true, platform: "node", format: "esm", write: false });
const { renderRibbonActivity } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

test("renders and clears the badge, highlight and accessible label", () => {
  const classes = new Set(), badge = { textContent: "", hidden: true }, attributes = {};
  const icon = {
    classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
    querySelector: () => badge,
    setAttribute: (name, value) => { attributes[name] = value; },
  };
  renderRibbonActivity(icon, 2, true, "2 active tasks");
  assert.equal(badge.textContent, "2");
  assert.equal(badge.hidden, false);
  assert.equal(classes.has("task-board-ribbon-class"), true);
  assert.equal(attributes["aria-label"], "2 active tasks");
  renderRibbonActivity(icon, 101, false, "101 active tasks");
  assert.equal(badge.textContent, "99+");
  assert.equal(classes.size, 0);
  renderRibbonActivity(icon, 0, false, "Open task board");
  assert.equal(badge.hidden, true);
  assert.equal(attributes["aria-label"], "Open task board");
  renderRibbonActivity(null, 1, true, "1 active task");
});
