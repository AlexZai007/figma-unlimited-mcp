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

  // Group by layer, preserving the caller's original ordering inside a layer so
  // the result is stable and predictable.
  const byLayer = new Map<number, LayoutNode[]>();
  for (const node of nodes) {
    const index = layer.get(node.key) ?? 0;
    const bucket = byLayer.get(index);
    if (bucket) bucket.push(node);
    else byLayer.set(index, [node]);
  }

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
