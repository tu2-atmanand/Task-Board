import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/ui/task_board_views/TableView/TableGanttModel.ts"],
  bundle: true, platform: "node", format: "esm", write: false,
});
const { initialDayWindow, extendDayWindow, ganttDependencyPath, ganttDragRange, zoomDayWidth } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

test("incremental navigation extends in either direction and bounds the number of columns", () => {
  const initial = initialDayWindow(100);
  assert.deepEqual(initial, { start: 70, count: 60 });
  const left = extendDayWindow(initial, "left");
  assert.deepEqual(left, { start: 40, count: 90 });
  const right = extendDayWindow(left, "right");
  assert.deepEqual(right, { start: 40, count: 120 });
  assert.deepEqual(extendDayWindow(right, "right"), { start: 70, count: 120 });
  assert.deepEqual(extendDayWindow(right, "left"), { start: 10, count: 120 });
});

test("reverse dragging creates an ordered range and moving retains its length", () => {
  assert.deepEqual(ganttDragRange("draw", 15, 12, [15, 15]), [12, 15]);
  assert.deepEqual(ganttDragRange("move", 14, 11, [12, 15]), [9, 12]);
  assert.deepEqual(ganttDragRange("start", 12, 20, [12, 15]), [15, 15]);
  assert.deepEqual(ganttDragRange("end", 15, 10, [12, 15]), [12, 12]);
});

test("cursor zoom grows and shrinks day columns within the supported bounds", () => {
  assert.ok(zoomDayWidth(30, -50) > 30);
  assert.ok(zoomDayWidth(30, 50) < 30);
  assert.equal(zoomDayWidth(89, -100), 90);
  assert.equal(zoomDayWidth(15, 100), 14);
});

test("stepped dependencies approach a backward target from its left, including on the same row", () => {
  const route = ganttDependencyPath({ x: 100, y: 40 }, { x: 60, y: 40 });
  assert.match(route, /^M 100 40 H (\d+) V (\d+) H (\d+) V 40 H 60$/);
  const [, exit, lane, approach] = route.match(/^M 100 40 H (\d+) V (\d+) H (\d+)/);
  assert.ok(Number(exit) > 100 && Number(lane) !== 40 && Number(approach) < 60);
});
