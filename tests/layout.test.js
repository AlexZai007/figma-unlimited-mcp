import assert from "node:assert/strict";
import { test } from "node:test";

import { layeredLayout } from "../dist/layout.js";

const box = (key, width = 100, height = 50) => ({ key, width, height });

test("places a single node at the origin", () => {
  const result = layeredLayout([box("a")], [], { originX: 10, originY: 20 });

  assert.equal(result.nodes.length, 1);
  assert.deepEqual(
    { x: result.nodes[0].x, y: result.nodes[0].y },
    { x: 10, y: 20 },
  );
  assert.deepEqual(result.bounds, { x: 10, y: 20, width: 100, height: 50 });
});

test("puts a chain into consecutive layers", () => {
  const result = layeredLayout(
    [box("a"), box("b"), box("c")],
    [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ],
    { direction: "right", gapMain: 40 },
  );

  const byKey = Object.fromEntries(result.nodes.map((n) => [n.key, n]));
  assert.deepEqual(
    [byKey.a.layer, byKey.b.layer, byKey.c.layer],
    [0, 1, 2],
    "each node sits one layer after its predecessor",
  );
  assert.equal(byKey.b.x, 140, "layer 1 starts after width 100 plus gap 40");
  assert.equal(byKey.c.x, 280);
  assert.equal(result.bounds.width, 280 + 100);
});

test("uses the deepest predecessor, not the first", () => {
  // a -> b -> c and a -> c: c must land after b, not next to it.
  const result = layeredLayout(
    [box("a"), box("b"), box("c")],
    [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "a", to: "c" },
    ],
    {},
  );

  const byKey = Object.fromEntries(result.nodes.map((n) => [n.key, n]));
  assert.equal(byKey.c.layer, 2);
});

test("spreads siblings across the cross axis without overlapping", () => {
  const result = layeredLayout(
    [box("root"), box("x"), box("y")],
    [
      { from: "root", to: "x" },
      { from: "root", to: "y" },
    ],
    { direction: "right", gapCross: 20 },
  );

  const byKey = Object.fromEntries(result.nodes.map((n) => [n.key, n]));
  assert.equal(byKey.x.layer, 1);
  assert.equal(byKey.y.layer, 1);
  assert.equal(byKey.y.y - byKey.x.y, 70, "height 50 plus cross gap 20");
});

test("centres a shorter layer against a taller one", () => {
  const result = layeredLayout(
    [box("root"), box("x"), box("y")],
    [
      { from: "root", to: "x" },
      { from: "root", to: "y" },
    ],
    { direction: "right", gapCross: 20 },
  );

  const byKey = Object.fromEntries(result.nodes.map((n) => [n.key, n]));
  const childrenCentre = (byKey.x.y + byKey.y.y + 50) / 2;
  const rootCentre = byKey.root.y + 25;
  assert.ok(
    Math.abs(childrenCentre - rootCentre) < 0.001,
    "the single root is centred against its two children",
  );
});

test("terminates on a cycle instead of looping forever", () => {
  const result = layeredLayout(
    [box("a"), box("b")],
    [
      { from: "a", to: "b" },
      { from: "b", to: "a" },
    ],
    {},
  );

  assert.equal(result.nodes.length, 2, "every node is still placed");
  for (const node of result.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
  }
});

test("ignores edges that point at unknown nodes and self-loops", () => {
  const result = layeredLayout(
    [box("a"), box("b")],
    [
      { from: "a", to: "ghost" },
      { from: "a", to: "a" },
      { from: "a", to: "b" },
    ],
    {},
  );

  const byKey = Object.fromEntries(result.nodes.map((n) => [n.key, n]));
  assert.equal(byKey.b.layer, 1);
});

test("flows downward when asked", () => {
  const result = layeredLayout(
    [box("a"), box("b")],
    [{ from: "a", to: "b" }],
    { direction: "down", gapMain: 30 },
  );

  const byKey = Object.fromEntries(result.nodes.map((n) => [n.key, n]));
  assert.equal(byKey.a.y, 0);
  assert.equal(byKey.b.y, 80, "height 50 plus gap 30");
  assert.equal(byKey.a.x, byKey.b.x, "single-node layers stay aligned");
});

test("mirrors the main axis for the left direction", () => {
  const rightward = layeredLayout([box("a"), box("b")], [{ from: "a", to: "b" }], {
    direction: "right",
  });
  const leftward = layeredLayout([box("a"), box("b")], [{ from: "a", to: "b" }], {
    direction: "left",
  });

  const r = Object.fromEntries(rightward.nodes.map((n) => [n.key, n]));
  const l = Object.fromEntries(leftward.nodes.map((n) => [n.key, n]));

  assert.ok(r.a.x < r.b.x, "rightward: source is left of target");
  assert.ok(l.a.x > l.b.x, "leftward: source is right of target");
});

test("handles an empty graph", () => {
  const result = layeredLayout([], [], { originX: 5, originY: 6 });
  assert.deepEqual(result.nodes, []);
  assert.deepEqual(result.bounds, { x: 5, y: 6, width: 0, height: 0 });
});

/* ------------------------------------------------- crossing reduction --- */

/** Counts pairs of edges that cross between two adjacent layers. */
function crossings(result, edges) {
  const pos = new Map();
  for (const n of result.nodes) pos.set(n.key, { layer: n.layer, at: 0 });

  const byLayer = new Map();
  for (const n of result.nodes) {
    if (!byLayer.has(n.layer)) byLayer.set(n.layer, []);
    byLayer.get(n.layer).push(n);
  }
  for (const [, members] of byLayer) {
    members.sort((a, b) => a.y - b.y || a.x - b.x);
    members.forEach((n, at) => (pos.get(n.key).at = at));
  }

  const spans = edges
    .map((e) => ({ a: pos.get(e.from), b: pos.get(e.to) }))
    .filter((s) => s.a && s.b && s.b.layer === s.a.layer + 1);

  let total = 0;
  for (let i = 0; i < spans.length; i += 1) {
    for (let j = i + 1; j < spans.length; j += 1) {
      const p = spans[i];
      const q = spans[j];
      if (p.a.layer !== q.a.layer) continue;
      if ((p.a.at - q.a.at) * (p.b.at - q.b.at) < 0) total += 1;
    }
  }
  return total;
}

test("reorders layers to remove crossings", () => {
  // Deliberately adversarial input order: every edge crosses if the layers
  // keep the order they were given in.
  const nodes = [box("a1"), box("a2"), box("a3"), box("b1"), box("b2"), box("b3")];
  const edges = [
    { from: "a1", to: "b3" },
    { from: "a2", to: "b2" },
    { from: "a3", to: "b1" },
  ];

  const result = layeredLayout(nodes, edges, {});
  assert.equal(crossings(result, edges), 0, "barycentre ordering untangles them");
});

test("keeps a fan-out untangled", () => {
  const nodes = [box("root"), box("x"), box("y"), box("z"), box("end")];
  const edges = [
    { from: "root", to: "x" },
    { from: "root", to: "y" },
    { from: "root", to: "z" },
    { from: "x", to: "end" },
    { from: "y", to: "end" },
    { from: "z", to: "end" },
  ];
  const result = layeredLayout(nodes, edges, {});
  assert.equal(crossings(result, edges), 0);
});

test("ordering is deterministic", () => {
  const nodes = [box("a"), box("b"), box("c"), box("d")];
  const edges = [
    { from: "a", to: "d" },
    { from: "b", to: "c" },
  ];
  const first = layeredLayout(nodes, edges, {});
  const second = layeredLayout(nodes, edges, {});
  assert.deepEqual(
    first.nodes.map((n) => [n.key, n.x, n.y]),
    second.nodes.map((n) => [n.key, n.x, n.y]),
    "same input gives byte-identical placement",
  );
});

test("nodes with no edges keep their relative order", () => {
  const nodes = [box("solo1"), box("solo2"), box("solo3")];
  const result = layeredLayout(nodes, [], {});
  assert.deepEqual(
    result.nodes.map((n) => n.key),
    ["solo1", "solo2", "solo3"],
    "unconnected nodes do not drift between sweeps",
  );
});
