import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { drawWall, type Scene } from "../../site/src/home/wall-draw.ts";
import { groupsFor, stepThrough } from "../../site/src/home/wall-groups.ts";
import { layoutWall, nearest, staggerDelays } from "../../site/src/home/wall-layout.ts";
import { createPainter, type PainterDeps } from "../../site/src/home/wall-painter.ts";
import type { RenderCheck } from "../../site/src/lib/render-check.ts";

const data = JSON.parse(
  readFileSync(new URL("../../site/public/data/render-check.json", import.meta.url), "utf8"),
) as RenderCheck;

const colors = { ink: "ink", stamp: "stamp", paper: "paper" };

function fakeBrush() {
  const filled: string[] = [];
  return {
    filled,
    fillStyle: "" as unknown,
    globalAlpha: 1,
    fillRect() {
      filled.push(String(this.fillStyle));
    },
    setTransform() {},
    clearRect() {},
  };
}

test("groups every email once for each sort", () => {
  for (const sort of ["email", "customer", "result"] as const) {
    const members = groupsFor(data, sort).flatMap((group) => group.members);
    assert.equal(new Set(members).size, data.emails.length);
  }
  const [wrong] = groupsFor(data, "result");
  assert.equal(wrong?.members.length, data.totals.broken);
  assert.equal(wrong?.label, `Came out wrong: ${data.totals.broken}`);
  assert.equal(groupsFor(data, "customer")[0]?.label, "No name");
});

test("steps through emails in wall order and goes round", () => {
  const groups = [{ label: "a", members: [2, 0] }, { label: "b", members: [1] }];
  assert.equal(stepThrough(groups, 0, 1), 1);
  assert.equal(stepThrough(groups, 2, -1), 1);
  assert.equal(stepThrough(groups, 9, 1), 9);
});

test("lays every envelope out inside the width at each size", () => {
  for (const width of [288, 736, 1216]) {
    for (const sort of ["email", "customer", "result"] as const) {
      const layout = layoutWall(groupsFor(data, sort), sort, width);
      assert.equal(layout.points.length, data.emails.length);
      assert.ok(layout.points.every((p) => p.x >= 0 && p.x + layout.cell.width <= width + 0.001));
      assert.ok(layout.points.every((p) => p.y + layout.cell.height <= layout.height + 0.001));
    }
  }
});

test("picks the nearest envelope and staggers by distance", () => {
  const layout = layoutWall([{ label: "a", members: [0, 1] }], "result", 400);
  const [, second] = layout.points;
  assert.ok(second);
  assert.equal(nearest(layout, second.x + 8, second.y + 5), 1);
  assert.equal(nearest(layout, 390, 390), -1);
  const delays = staggerDelays([{ x: 0, y: 0 }, { x: 0, y: 0 }], [{ x: 10, y: 0 }, { x: 5, y: 0 }]);
  assert.deepEqual(delays, [0.25, 0.125]);
  assert.deepEqual(staggerDelays([{ x: 1, y: 1 }], []), [0]);
});

test("draws the broken in stamp and a name line only for named customers", () => {
  const brush = fakeBrush();
  const scene: Scene = {
    nodes: [{ x: 0, y: 0 }, { x: 20, y: 0 }],
    envelopes: [{ broken: true, named: false }, { broken: false, named: true }],
    cell: { width: 20, height: 15 },
    colors,
    lifted: -1,
  };
  drawWall(brush, scene);
  assert.deepEqual(brush.filled, ["stamp", "paper", "ink", "paper", "ink"]);
  brush.filled.length = 0;
  drawWall(brush, { ...scene, lifted: 0 });
  assert.deepEqual(brush.filled, ["ink", "paper", "ink", "stamp", "paper"]);
});

test("the painter draws only on screen and loops only while moving", () => {
  const brush = fakeBrush();
  const frames: (() => void)[] = [];
  let finished = false;
  let stopped = 0;
  let cancelled = 0;
  const deps: PainterDeps = {
    canvas: { width: 0, height: 0, clientWidth: 100, style: { height: "" }, getContext: () => brush },
    colors,
    envelopes: [{ broken: true, named: false }],
    ratio: () => 2,
    frame: (draw) => frames.push(draw),
    cancel: () => (cancelled += 1),
    move: () => ({ done: () => finished, stop: () => (stopped += 1) }),
  };
  const painter = createPainter(deps);
  const tall = layoutWall([{ label: "a", members: [0] }], "result", 100);
  painter.setLayout(tall, true);
  assert.equal(frames.length, 0);
  painter.setVisible(true);
  frames.shift()?.();
  assert.equal(deps.canvas.width, 200);
  assert.equal(frames.length, 0);

  painter.setLayout({ ...tall, height: 10 }, true);
  frames.shift()?.();
  assert.equal(deps.canvas.style.height, `${tall.height}px`);
  assert.equal(frames.length, 1);
  finished = true;
  frames.shift()?.();
  assert.equal(deps.canvas.style.height, "10px");
  assert.equal(frames.length, 0);

  painter.setLifted(0);
  painter.setLifted(0);
  assert.equal(frames.length, 1);
  painter.destroy();
  assert.equal(cancelled, 1);
  assert.equal(stopped, 1);
});
