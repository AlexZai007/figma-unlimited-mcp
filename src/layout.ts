/**
 * Deterministic layered layout used by the `create_diagram` tool.
 *
 * Pure functions, no Figma or Node dependencies, so the behaviour is unit
 * tested directly (see `tests/layout.test.js`).
 */

export type Direction = "right" | "down" | "left" | "up";

export interface LayoutNode {
  /** Caller-supplied key, unique within one diagram. */
  key: string;
  width: number;
  height: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutOptions {
  direction?: Direction;
  /** Gap between layers, along the flow axis. */
  gapMain?: number;
  /** Gap between siblings, across the flow axis. */
  gapCross?: number;
  /** Top-left origin of the whole diagram. */
  originX?: number;
  originY?: number;
}

export interface PlacedNode extends LayoutNode {
  x: number;
  y: number;
  layer: number;
}

export interface LayoutResult {
  nodes: PlacedNode[];
  bounds: { x: number; y: number; width: number; height: number };
}

const DEFAULTS = {
  direction: "right" as Direction,
  gapMain: 140,
  gapCross: 48,
  originX: 0,
  originY: 0,
};

/**
 * Assigns each node to a layer using longest-path layering, then spreads the
 * members of each layer across the perpendicular axis.
 *
 * Cycles are tolerated: relaxation stops after `nodes.length` rounds, which
 * leaves back-edges pointing at an earlier layer instead of looping forever.
 */
export function layeredLayout(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  options: LayoutOptions = {},
): LayoutResult {
  const opts = { ...DEFAULTS, ...options };

  if (nodes.length === 0) {
    return {
      nodes: [],
      bounds: { x: opts.originX, y: opts.originY, width: 0, height: 0 },
    };
  }

  const known = new Set(nodes.map((n) => n.key));
  const valid = edges.filter(
    (e) => known.has(e.from) && known.has(e.to) && e.from !== e.to,
  );

  const layer = assignLayers(nodes, valid);

  // Group by layer, seeded with the caller's ordering.
  const byLayer = new Map<number, LayoutNode[]>();
  for (const node of nodes) {
    const index = layer.get(node.key) ?? 0;
    const bucket = byLayer.get(index);
    if (bucket) bucket.push(node);
    else byLayer.set(index, [node]);
  }

  // Then reorder within each layer to pull connected nodes level with each
  // other. Without this, edges cross the whole diagram and connectors route
  // through unrelated shapes.
  orderWithinLayers(byLayer, valid);

  const horizontal = opts.direction === "right" || opts.direction === "left";
  const layerIndices = [...byLayer.keys()].sort((a, b) => a - b);

  // Extent of each layer along the main axis, and the widest cross extent.
  const mainSizeOf = (n: LayoutNode) => (horizontal ? n.width : n.height);
  const crossSizeOf = (n: LayoutNode) => (horizontal ? n.height : n.width);

  const layerMainSize = new Map<number, number>();
  const layerCrossSize = new Map<number, number>();
  for (const index of layerIndices) {
    const members = byLayer.get(index) ?? [];
    layerMainSize.set(index, Math.max(...members.map(mainSizeOf)));
    layerCrossSize.set(
      index,
      members.reduce((sum, n) => sum + crossSizeOf(n), 0) +
        opts.gapCross * Math.max(0, members.length - 1),
    );
  }

  const totalCross = Math.max(...layerIndices.map((i) => layerCrossSize.get(i) ?? 0));
  const totalMain =
    layerIndices.reduce((sum, i) => sum + (layerMainSize.get(i) ?? 0), 0) +
    opts.gapMain * Math.max(0, layerIndices.length - 1);

  // Walk layers along the main axis, centring each one across the cross axis.
  const placed: PlacedNode[] = [];
  let mainCursor = 0;

  for (const index of layerIndices) {
    const members = byLayer.get(index) ?? [];
    const crossExtent = layerCrossSize.get(index) ?? 0;
    let crossCursor = (totalCross - crossExtent) / 2;

    for (const node of members) {
      const main = mainCursor + ((layerMainSize.get(index) ?? 0) - mainSizeOf(node)) / 2;
      const cross = crossCursor;

      placed.push({
        ...node,
        layer: index,
        ...project(main, cross, totalMain, totalCross, node, opts),
      });

      crossCursor += crossSizeOf(node) + opts.gapCross;
    }

    mainCursor += (layerMainSize.get(index) ?? 0) + opts.gapMain;
  }

  const width = horizontal ? totalMain : totalCross;
  const height = horizontal ? totalCross : totalMain;

  return {
    nodes: placed,
    bounds: { x: opts.originX, y: opts.originY, width, height },
  };
}

/**
 * Maps main/cross axis coordinates onto absolute x/y, honouring the flow
 * direction (`left` and `up` mirror the main axis).
 */
function project(
  main: number,
  cross: number,
  totalMain: number,
  _totalCross: number,
  node: LayoutNode,
  opts: typeof DEFAULTS,
): { x: number; y: number } {
  const mainSize = opts.direction === "right" || opts.direction === "left"
    ? node.width
    : node.height;
  const mirrored = totalMain - main - mainSize;

  switch (opts.direction) {
    case "right":
      return { x: opts.originX + main, y: opts.originY + cross };
    case "left":
      return { x: opts.originX + mirrored, y: opts.originY + cross };
    case "down":
      return { x: opts.originX + cross, y: opts.originY + main };
    case "up":
      return { x: opts.originX + cross, y: opts.originY + mirrored };
  }
}

/** How many forward/backward sweeps of barycentre ordering to run. */
const ORDERING_SWEEPS = 4;

/**
 * Reduces edge crossings by the barycentre heuristic: repeatedly move each node
 * to the average position of its neighbours in the adjacent layer, sweeping
 * forward then backward.
 *
 * This is the classic middle step of a Sugiyama layout. It is not optimal —
 * minimising crossings exactly is NP-hard — but a few sweeps turn a tangle into
 * something readable, and it is deterministic, which keeps the output stable
 * between runs.
 */
function orderWithinLayers(
  byLayer: Map<number, LayoutNode[]>,
  edges: LayoutEdge[],
): void {
  const indices = [...byLayer.keys()].sort((a, b) => a - b);
  if (indices.length < 2) return;

  const successors = new Map<string, string[]>();
  const predecessors = new Map<string, string[]>();
  for (const edge of edges) {
    const out = successors.get(edge.from);
    if (out) out.push(edge.to);
    else successors.set(edge.from, [edge.to]);

    const into = predecessors.get(edge.to);
    if (into) into.push(edge.from);
    else predecessors.set(edge.to, [edge.from]);
  }

  /** Position of every node within its own layer, rebuilt after each pass. */
  const positions = new Map<string, number>();
  const reindex = () => {
    for (const index of indices) {
      const members = byLayer.get(index) ?? [];
      members.forEach((node, at) => positions.set(node.key, at));
    }
  };
  reindex();

  const sortLayer = (index: number, neighbours: Map<string, string[]>) => {
    const members = byLayer.get(index);
    if (!members || members.length < 2) return;

    // A node with no neighbours in the reference layer keeps its current slot,
    // so unconnected nodes do not drift to the top on every sweep.
    const scored = members.map((node, at) => {
      const related = (neighbours.get(node.key) ?? [])
        .map((key) => positions.get(key))
        .filter((p): p is number => p !== undefined);
      const barycentre =
        related.length > 0 ? related.reduce((a, b) => a + b, 0) / related.length : at;
      return { node, barycentre, at };
    });

    scored.sort((a, b) => a.barycentre - b.barycentre || a.at - b.at);
    byLayer.set(
      index,
      scored.map((entry) => entry.node),
    );
  };

  for (let sweep = 0; sweep < ORDERING_SWEEPS; sweep += 1) {
    for (let i = 1; i < indices.length; i += 1) {
      sortLayer(indices[i]!, predecessors);
    }
    reindex();
    for (let i = indices.length - 2; i >= 0; i -= 1) {
      sortLayer(indices[i]!, successors);
    }
    reindex();
  }
}

/**
 * Longest-path layering. A node sits one layer after its deepest predecessor;
 * nodes with no predecessors start at layer 0.
 */
function assignLayers(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
): Map<string, number> {
  const layer = new Map<string, number>();
  for (const node of nodes) layer.set(node.key, 0);

  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    const list = incoming.get(edge.to);
    if (list) list.push(edge.from);
    else incoming.set(edge.to, [edge.from]);
  }

  // Bellman-Ford style relaxation, capped so cyclic graphs still terminate.
  for (let round = 0; round < nodes.length; round += 1) {
    let changed = false;
    for (const node of nodes) {
      const preds = incoming.get(node.key);
      if (!preds || preds.length === 0) continue;
      const deepest = Math.max(...preds.map((p) => layer.get(p) ?? 0));
      if (deepest + 1 > (layer.get(node.key) ?? 0)) {
        layer.set(node.key, deepest + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  return layer;
}
