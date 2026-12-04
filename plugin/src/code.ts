/**
 * Figma plugin sandbox.
 *
 * This half owns the Plugin API. It has no network access of its own — the UI
 * iframe holds the WebSocket and relays commands here over `postMessage`.
 *
 * Every command is a pure function of its params plus the current document, and
 * reports page-absolute coordinates in both directions so the agent never has
 * to reason about parent-relative offsets.
 */

/// <reference types="@figma/plugin-typings" />

import { fromRgb, toRgb } from "../../src/palette";

declare const __PLUGIN_VERSION__: string;

const PLUGIN_VERSION = typeof __PLUGIN_VERSION__ === "string" ? __PLUGIN_VERSION__ : "dev";

/** Width of the auto-placement flow before it wraps to a new row. */
const FLOW_WIDTH = 1800;
/** Gap between auto-placed items. */
const FLOW_GAP = 60;
/** Distance kept from existing content when auto-placing. */
const FLOW_MARGIN = 200;

figma.showUI(__html__, { width: 360, height: 560, themeColors: true });

/* -------------------------------------------------------------------------- */
/* Fonts                                                                       */
/* -------------------------------------------------------------------------- */

let fontsReady: Promise<void> | null = null;

/**
 * Loads the fonts FigJam uses by default. Text cannot be written until the font
 * behind it is loaded, so every text-producing handler awaits this first.
 */
function ensureFonts(): Promise<void> {
  if (!fontsReady) {
    fontsReady = (async () => {
      const wanted: FontName[] = [
        { family: "Inter", style: "Regular" },
        { family: "Inter", style: "Medium" },
        { family: "Inter", style: "Bold" },
        // Code blocks do not use Inter; FigJam sets them in Source Code Pro.
        { family: "Source Code Pro", style: "Medium" },
      ];
      const results = await Promise.all(
        wanted.map((font) =>
          figma.loadFontAsync(font).then(
            () => true,
            () => false,
          ),
        ),
      );

      if (results.some(Boolean)) return;

      // No Inter on this machine: fall back to whatever the editor does have.
      const available = await figma.listAvailableFontsAsync();
      const first = available[0];
      if (first) await figma.loadFontAsync(first.fontName);
    })();
  }
  return fontsReady;
}

/**
 * Figma's "unloaded font" error names the font it wanted, e.g.
 *   Cannot write to node with unloaded font "Source Code Pro Medium". Please
 *   call figma.loadFontAsync({ family: "Source Code Pro", style: "Medium" })…
 * Pulling the font back out of that message lets us recover from any node type
 * whose default font we did not think to preload.
 */
function parseMissingFont(error: unknown): FontName | null {
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/family:\s*"([^"]+)",\s*style:\s*"([^"]+)"/);
  return match && match[1] && match[2] ? { family: match[1], style: match[2] } : null;
}

/**
 * Writes text, loading the required font and retrying once if Figma says the
 * font is not loaded.
 *
 * The callback must be a bare assignment with no other side effects — it runs
 * twice in the recovery path.
 */
async function withFontRetry(write: () => void): Promise<void> {
  try {
    write();
    return;
  } catch (error) {
    const font = parseMissingFont(error);
    if (!font) throw error;
    await figma.loadFontAsync(font);
    write();
  }
}

/** Loads every font already used by an existing text node, so it can be edited. */
async function loadFontsFor(node: SceneNode): Promise<void> {
  await ensureFonts();

  const target: TextNode | TextSublayerNode | null =
    node.type === "TEXT" ? node : ((node as { text?: TextSublayerNode }).text ?? null);
  if (!target) return;

  const fonts: FontName[] = [];
  const length = target.characters.length;

  if (length > 0 && typeof target.getRangeAllFontNames === "function") {
    fonts.push(...target.getRangeAllFontNames(0, length));
  } else if (target.fontName !== figma.mixed) {
    fonts.push(target.fontName);
  }

  await Promise.all(
    fonts.map((font) => figma.loadFontAsync(font).catch(() => undefined)),
  );
}

/* -------------------------------------------------------------------------- */
/* Geometry helpers                                                            */
/* -------------------------------------------------------------------------- */

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Page-absolute bounds of a node, or `null` for nodes without geometry. */
function boundsOf(node: SceneNode): Rect | null {
  const box = node.absoluteBoundingBox;
  return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
}

/** Union of every top-level node's bounds on the current page. */
function pageContentBounds(): Rect | null {
  let result: Rect | null = null;

  for (const child of figma.currentPage.children) {
    const box = boundsOf(child);
    if (!box) continue;
    if (!result) {
      result = { ...box };
      continue;
    }
    const right = Math.max(result.x + result.width, box.x + box.width);
    const bottom = Math.max(result.y + result.height, box.y + box.height);
    result.x = Math.min(result.x, box.x);
    result.y = Math.min(result.y, box.y);
    result.width = right - result.x;
    result.height = bottom - result.y;
  }

  return result;
}

/**
 * Moves a node so its top-left sits at page-absolute (x, y).
 *
 * Containers differ in whether child coordinates are relative or absolute, so
 * we set the position and then correct by whatever the real bounding box says.
 */
function setAbsolutePosition(node: SceneNode, x: number, y: number): void {
  node.x = x;
  node.y = y;

  const box = node.absoluteBoundingBox;
  if (!box) return;
  if (Math.abs(box.x - x) > 0.5) node.x += x - box.x;
  if (Math.abs(box.y - y) > 0.5) node.y += y - box.y;
}

/** Appends `node` to a parent (default: the page) and positions it absolutely. */
function place(node: SceneNode, parentId: string | undefined, x: number, y: number): void {
  const parent = resolveParent(parentId);
  parent.appendChild(node);
  setAbsolutePosition(node, x, y);
}

function resolveParent(parentId: string | undefined): BaseNode & ChildrenMixin {
  if (!parentId || parentId === "PAGE") return figma.currentPage;

  const node = figma.getNodeById(parentId);
  if (!node) throw new Error(`Parent ${parentId} does not exist.`);
  if (!("appendChild" in node)) {
    throw new Error(`Parent ${parentId} is a ${node.type} and cannot contain nodes.`);
  }
  return node as BaseNode & ChildrenMixin;
}

/* -------------------------------------------------------------------------- */
/* Auto-placement                                                              */
/* -------------------------------------------------------------------------- */

interface Flow {
  originX: number;
  originY: number;
  x: number;
  y: number;
  rowHeight: number;
  /** Width to wrap at, so a section's content stays inside its frame. */
  width: number;
}

/**
 * One placement cursor per destination, keyed by parent id (`"PAGE"` for the
 * page root).
 *
 * A single global cursor was wrong: content given `parentId` of a section was
 * appended to that section but positioned by the page cursor, so it landed
 * outside the section's frame and looked unparented.
 */
const flows = new Map<string, Flow>();

/** Padding kept between a section's frame and the content placed inside it. */
const SECTION_INSET = 48;
/** Extra top inset so content clears the section's title bar. */
const SECTION_TITLE_INSET = 40;

/** Starts the page cursor clear of anything already on the board. */
function initPageFlow(): Flow {
  const content = pageContentBounds();
  const origin = content
    ? { x: content.x + content.width + FLOW_MARGIN, y: content.y }
    : {
        x: Math.round(figma.viewport.center.x - 400),
        y: Math.round(figma.viewport.center.y - 300),
      };

  return {
    originX: origin.x,
    originY: origin.y,
    x: origin.x,
    y: origin.y,
    rowHeight: 0,
    width: FLOW_WIDTH,
  };
}

/** Starts a cursor just inside a container's frame. */
function initChildFlow(parentId: string): Flow {
  const parent = figma.getNodeById(parentId);
  const box = parent && "absoluteBoundingBox" in parent ? boundsOf(parent as SceneNode) : null;

  // A container we cannot measure falls back to the page cursor's behaviour.
  if (!box) return initPageFlow();

  const originX = box.x + SECTION_INSET;
  const originY = box.y + SECTION_INSET + SECTION_TITLE_INSET;

  return {
    originX,
    originY,
    x: originX,
    y: originY,
    rowHeight: 0,
    width: Math.max(200, box.width - SECTION_INSET * 2),
  };
}

function flowFor(parentId: string | undefined): Flow {
  const key = !parentId || parentId === "PAGE" ? "PAGE" : parentId;
  let existing = flows.get(key);
  if (!existing) {
    existing = key === "PAGE" ? initPageFlow() : initChildFlow(key);
    flows.set(key, existing);
  }
  return existing;
}

/**
 * Reserves a free rectangle in the destination's cursor and advances it, so
 * successive create calls in one session never land on top of each other.
 */
function reserve(
  parentId: string | undefined,
  width: number,
  height: number,
): { x: number; y: number } {
  const flow = flowFor(parentId);

  if (flow.x > flow.originX && flow.x + width > flow.originX + flow.width) {
    flow.x = flow.originX;
    flow.y += flow.rowHeight + FLOW_GAP;
    flow.rowHeight = 0;
  }

  const spot = { x: flow.x, y: flow.y };
  flow.x += width + FLOW_GAP;
  flow.rowHeight = Math.max(flow.rowHeight, height);
  return spot;
}

/** Uses the caller's coordinates when given, otherwise reserves a free spot. */
function resolveSpot(
  parentId: string | undefined,
  x: number | undefined,
  y: number | undefined,
  width: number,
  height: number,
): { x: number; y: number } {
  if (typeof x === "number" && typeof y === "number") return { x, y };
  const spot = reserve(parentId, width, height);
  return { x: typeof x === "number" ? x : spot.x, y: typeof y === "number" ? y : spot.y };
}

/**
 * Runs the rest of a node's construction, removing the node if anything throws.
 *
 * Without this a failed step — an unloadable font, a bad colour — leaves a
 * half-built orphan on the board that nobody asked for and nobody cleans up.
 */
async function building<T extends SceneNode>(
  node: T,
  build: (node: T) => Promise<void> | void,
): Promise<T> {
  try {
    await build(node);
    return node;
  } catch (error) {
    try {
      node.remove();
    } catch {
      // Already gone, or not removable — the original error is what matters.
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Colour + text helpers                                                       */
/* -------------------------------------------------------------------------- */

function solidPaint(color: string): SolidPaint {
  const rgb = toRgb(color);
  if (!rgb) throw new Error(`"${color}" is not a palette name or hex colour.`);
  return { type: "SOLID", color: rgb };
}

/** First solid fill of a node as `#rrggbb`, when it has one. */
function fillOf(node: SceneNode): string | undefined {
  const fills = (node as { fills?: readonly Paint[] | typeof figma.mixed }).fills;
  if (!fills || fills === figma.mixed || fills.length === 0) return undefined;
  const first = fills[0];
  return first && first.type === "SOLID" ? fromRgb(first.color) : undefined;
}

/**
 * Narrows an unknown Plugin API property to a string.
 *
 * Not every node in a FigJam document carries the properties its type suggests
 * — table cells, for one, have no `name` — and reading one blindly yields
 * `undefined` at exactly the moment you call a string method on it.
 */
function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function textOf(node: SceneNode): string | undefined {
  if (node.type === "TEXT") return asString(node.characters);
  if (node.type === "CODE_BLOCK") return asString(node.code);
  const sublayer = (node as { text?: { characters?: unknown } }).text;
  return sublayer ? asString(sublayer.characters) : undefined;
}

/** Writes text into whichever text carrier the node has. Returns false if none. */
async function writeText(node: SceneNode, value: string): Promise<boolean> {
  if (node.type === "CODE_BLOCK") {
    await withFontRetry(() => {
      node.code = value;
    });
    return true;
  }

  await loadFontsFor(node);

  if (node.type === "TEXT") {
    await withFontRetry(() => {
      node.characters = value;
    });
    return true;
  }

  const sublayer = (node as { text?: TextSublayerNode }).text;
  if (sublayer) {
    await withFontRetry(() => {
      sublayer.characters = value;
    });
    return true;
  }

  return false;
}

/* -------------------------------------------------------------------------- */
/* Serialisation                                                               */
/* -------------------------------------------------------------------------- */

interface NodeSummary {
  id: string;
  name: string;
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  parentId?: string;
  text?: string;
  fill?: string;
  shapeType?: string;
  fontSize?: number;
  from?: string;
  to?: string;
  strokeWeight?: number;
  language?: string;
  rows?: number;
  columns?: number;
  children?: NodeSummary[];
}

function serialize(node: SceneNode, depth: number): NodeSummary {
  const summary: NodeSummary = {
    id: asString(node.id) ?? "",
    name: asString(node.name) ?? node.type,
    type: node.type,
  };

  const box = boundsOf(node);
  if (box) {
    summary.x = round(box.x);
    summary.y = round(box.y);
    summary.width = round(box.width);
    summary.height = round(box.height);
  }

  if (node.parent) summary.parentId = node.parent.id;

  const text = textOf(node);
  if (text !== undefined) summary.text = text;

  const fill = fillOf(node);
  if (fill) summary.fill = fill;

  if (node.type === "SHAPE_WITH_TEXT") summary.shapeType = node.shapeType;

  {
    // Text size, wherever the node keeps it. Mixed runs report as a symbol.
    const sized = node as unknown as { text?: { fontSize: unknown }; fontSize?: unknown };
    const raw = sized.text ? sized.text.fontSize : sized.fontSize;
    if (typeof raw === "number") summary.fontSize = raw;
  }
  if (node.type === "CODE_BLOCK") summary.language = node.codeLanguage;

  if (node.type === "TABLE") {
    summary.rows = node.numRows;
    summary.columns = node.numColumns;
  }

  if (node.type === "CONNECTOR") {
    const start = node.connectorStart;
    const end = node.connectorEnd;
    if ("endpointNodeId" in start) summary.from = start.endpointNodeId;
    if ("endpointNodeId" in end) summary.to = end.endpointNodeId;
    if (typeof node.strokeWeight === "number") summary.strokeWeight = node.strokeWeight;
  }

  if (depth > 0 && "children" in node) {
    summary.children = node.children.map((child) => serialize(child, depth - 1));
  }

  return summary;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/* -------------------------------------------------------------------------- */
/* Node lookup                                                                 */
/* -------------------------------------------------------------------------- */

async function getNode(id: string): Promise<BaseNode | null> {
  const api = figma as unknown as {
    getNodeByIdAsync?: (id: string) => Promise<BaseNode | null>;
  };
  if (typeof api.getNodeByIdAsync === "function") return api.getNodeByIdAsync(id);
  return figma.getNodeById(id);
}

/** Resolves ids to scene nodes, reporting the ones that no longer exist. */
async function getSceneNodes(
  ids: string[],
): Promise<{ nodes: SceneNode[]; missing: string[] }> {
  const nodes: SceneNode[] = [];
  const missing: string[] = [];

  for (const id of ids) {
    const node = await getNode(id);
    if (node && "type" in node && node.type !== "PAGE" && node.type !== "DOCUMENT") {
      nodes.push(node as SceneNode);
    } else {
      missing.push(id);
    }
  }

  return { nodes, missing };
}

/* -------------------------------------------------------------------------- */
/* Base64                                                                      */
/* -------------------------------------------------------------------------- */

const B64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Uses Figma's native encoder when present, with a portable fallback. */
function encodeBase64(bytes: Uint8Array): string {
  const api = figma as unknown as { base64Encode?: (data: Uint8Array) => string };
  if (typeof api.base64Encode === "function") return api.base64Encode(bytes);

  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;

    out += B64_ALPHABET[(triple >> 18) & 63];
    out += B64_ALPHABET[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? B64_ALPHABET[(triple >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64_ALPHABET[triple & 63] : "=";
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Reads a Plugin API property that throws when the plugin lacks the permission
 * to see it, rather than merely returning undefined.
 */
function optional<T>(read: () => T | undefined): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function describeContext() {
  // Deliberately absent: figma.currentUser. Reading it requires
  // `"permissions": ["currentuser"]` in the manifest, and Figma throws a hard
  // plugin error without it. Nothing here needs to know who the user is, so we
  // do not ask for access to their identity.
  const fileKey = optional(() => (figma as unknown as { fileKey?: string }).fileKey);

  return {
    ...(fileKey ? { fileKey } : {}),
    fileName: figma.root.name,
    editorType: figma.editorType,
    pageId: figma.currentPage.id,
    pageName: figma.currentPage.name,
  };
}

/* -------------------------------------------------------------------------- */
/* Command handlers                                                            */
/* -------------------------------------------------------------------------- */

type Params = Record<string, any>;
type Handler = (params: Params) => Promise<unknown> | unknown;

const handlers: Record<string, Handler> = {
  /* ----------------------------- read ----------------------------------- */

  get_board_info() {
    const all = figma.currentPage.findAll(() => true);
    const counts: Record<string, number> = {};
    for (const node of all) counts[node.type] = (counts[node.type] ?? 0) + 1;

    const content = pageContentBounds();

    return {
      ...describeContext(),
      pluginVersion: PLUGIN_VERSION,
      nodeCount: all.length,
      nodeCountsByType: counts,
      ...(content
        ? {
            contentBounds: {
              x: round(content.x),
              y: round(content.y),
              width: round(content.width),
              height: round(content.height),
            },
          }
        : {}),
      viewport: {
        x: round(figma.viewport.center.x),
        y: round(figma.viewport.center.y),
        zoom: round(figma.viewport.zoom),
      },
      selection: figma.currentPage.selection.map((node) => node.id),
    };
  },

  async list_nodes(params) {
    const depth: number = params.depth ?? 1;
    const limit: number = params.limit ?? 200;
    const types: string[] | undefined = params.types;

    const container = params.parentId
      ? await getNode(params.parentId)
      : figma.currentPage;
    if (!container || !("children" in container)) {
      throw new Error(`${params.parentId} is not a container.`);
    }

    let children = [...(container as ChildrenMixin).children];
    if (types && types.length > 0) {
      const wanted = new Set(types.map((t) => t.toUpperCase()));
      children = children.filter((child) => wanted.has(child.type));
    }

    const total = children.length;
    const slice = children.slice(0, limit);

    return {
      nodes: slice.map((child) => serialize(child, depth)),
      total,
      truncated: total > slice.length,
    };
  },

  async get_node(params) {
    const depth: number = params.depth ?? 0;
    const { nodes, missing } = await getSceneNodes(params.nodeIds ?? []);
    return { nodes: nodes.map((node) => serialize(node, depth)), missing };
  },

  get_selection() {
    return {
      nodes: figma.currentPage.selection.map((node) => serialize(node, 0)),
    };
  },

  find_nodes(params) {
    const query = String(params.query ?? "").toLowerCase();
    const limit: number = params.limit ?? 100;
    const wanted = params.types
      ? new Set((params.types as string[]).map((t) => t.toUpperCase()))
      : null;

    // A predicate that throws takes down the whole traversal, so one unusual
    // node would break search for the entire board. Skip it instead.
    const matches = figma.currentPage.findAll((node) => {
      try {
        if (wanted && !wanted.has(node.type)) return false;
        // Nodes we cannot hand back an id for are useless to the caller.
        if (!asString(node.id)) return false;

        const name = asString(node.name);
        if (name && name.toLowerCase().indexOf(query) !== -1) return true;

        const text = textOf(node);
        return text !== undefined && text.toLowerCase().indexOf(query) !== -1;
      } catch {
        return false;
      }
    });

    const slice = matches.slice(0, limit);
    return {
      nodes: slice.map((node) => serialize(node, 0)),
      total: matches.length,
      truncated: matches.length > slice.length,
    };
  },

  async export_image(params) {
    const requestedScale: number = params.scale ?? 1;
    const maxDimension: number = params.maxDimension ?? 2048;

    const targets: Array<{ id: string; node: SceneNode | PageNode }> = [];
    if (params.nodeIds && params.nodeIds.length > 0) {
      const { nodes, missing } = await getSceneNodes(params.nodeIds);
      if (nodes.length === 0) {
        throw new Error(`None of those nodes exist: ${missing.join(", ")}`);
      }
      for (const node of nodes) targets.push({ id: node.id, node });
    } else {
      if (figma.currentPage.children.length === 0) {
        throw new Error("The page is empty, there is nothing to render.");
      }
      targets.push({ id: figma.currentPage.id, node: figma.currentPage });
    }

    const images = [];
    for (const target of targets) {
      const exportable = target.node as unknown as {
        exportAsync?: (settings: ExportSettings) => Promise<Uint8Array>;
        absoluteBoundingBox?: Rect | null;
      };
      if (typeof exportable.exportAsync !== "function") {
        throw new Error(
          `${target.node.type} cannot be exported. Pass explicit nodeIds instead.`,
        );
      }

      const box =
        target.node.type === "PAGE"
          ? pageContentBounds()
          : boundsOf(target.node as SceneNode);
      const longest = box ? Math.max(box.width, box.height) : maxDimension;
      const scale = Math.min(requestedScale, Math.max(0.05, maxDimension / longest));

      const bytes = await exportable.exportAsync({
        format: "PNG",
        constraint: { type: "SCALE", value: scale },
      });

      images.push({
        nodeId: target.id,
        base64: encodeBase64(bytes),
        width: box ? Math.round(box.width * scale) : 0,
        height: box ? Math.round(box.height * scale) : 0,
        scale: round(scale),
      });
    }

    return { images };
  },

  /* ---------------------------- create ---------------------------------- */

  async create_stickies(params) {
    await ensureFonts();
    const created: NodeSummary[] = [];

    for (const item of params.items as Params[]) {
      const sticky = await building(figma.createSticky(), async (node) => {
        if (item.wide) node.isWideWidth = true;
        node.authorVisible = false;
        node.fills = [solidPaint(item.color ?? "yellow")];

        const spot = resolveSpot(item.parentId, item.x, item.y, node.width, node.height);
        place(node, item.parentId, spot.x, spot.y);

        await withFontRetry(() => {
          node.text.characters = item.text ?? "";
        });
      });
      created.push(serialize(sticky, 0));
    }

    return { created };
  },

  async create_shapes(params) {
    await ensureFonts();
    const created: NodeSummary[] = [];

    for (const item of params.items as Params[]) {
      const shape = await building(figma.createShapeWithText(), async (node) => {
        node.shapeType = (item.shapeType ?? "ROUNDED_RECTANGLE") as ShapeWithTextNode["shapeType"];
        if (item.color) node.fills = [solidPaint(item.color)];

        const width: number = item.width ?? 200;
        const height: number = item.height ?? 120;
        node.resize(width, height);

        const spot = resolveSpot(item.parentId, item.x, item.y, width, height);
        place(node, item.parentId, spot.x, spot.y);

        await withFontRetry(() => {
          node.text.characters = item.text ?? "";
        });
        // Figma defaults shape text to white, which vanishes on the light fills
        // these shapes usually get. Default to near-black instead.
        node.text.fills = [solidPaint(item.textColor ?? "#1E1E1E")];
        if (typeof item.fontSize === "number") {
          await withFontRetry(() => {
            node.text.fontSize = item.fontSize;
          });
        }
      });
      created.push(serialize(shape, 0));
    }

    return { created };
  },

  async create_texts(params) {
    await ensureFonts();
    const created: NodeSummary[] = [];

    for (const item of params.items as Params[]) {
      const text = await building(figma.createText(), async (node) => {
        node.fontSize = item.fontSize ?? 24;
        await withFontRetry(() => {
          node.characters = item.text ?? "";
        });
        if (item.color) node.fills = [solidPaint(item.color)];

        if (typeof item.width === "number") {
          node.textAutoResize = "HEIGHT";
          node.resize(item.width, node.height);
        }

        const spot = resolveSpot(item.parentId, item.x, item.y, node.width, node.height);
        place(node, item.parentId, spot.x, spot.y);
      });
      created.push(serialize(text, 0));
    }

    return { created };
  },

  async create_code_blocks(params) {
    await ensureFonts();
    const created: NodeSummary[] = [];

    for (const item of params.items as Params[]) {
      const block = await building(figma.createCodeBlock(), async (node) => {
        await withFontRetry(() => {
          node.code = item.code ?? "";
        });
        // Figma rejects languages it does not know; plain text beats failing
        // the whole call over syntax highlighting.
        try {
          node.codeLanguage = (item.language ?? "PLAINTEXT") as CodeBlockNode["codeLanguage"];
        } catch {
          node.codeLanguage = "PLAINTEXT";
        }

        const spot = resolveSpot(item.parentId, item.x, item.y, node.width, node.height);
        place(node, item.parentId, spot.x, spot.y);
      });
      created.push(serialize(block, 0));
    }

    return { created };
  },

  create_sections(params) {
    const created: NodeSummary[] = [];

    for (const item of params.items as Params[]) {
      const section = figma.createSection();
      section.name = item.name ?? "Section";

      const width: number = item.width ?? 600;
      const height: number = item.height ?? 600;
      section.resizeWithoutConstraints(width, height);
      if (item.color) section.fills = [solidPaint(item.color)];

      const spot = resolveSpot(undefined, item.x, item.y, width, height);
      place(section, undefined, spot.x, spot.y);
      created.push(serialize(section, 0));
    }

    return { created };
  },

  async create_tables(params) {
    await ensureFonts();
    const created: NodeSummary[] = [];

    for (const item of params.items as Params[]) {
      const cells: string[][] = item.cells ?? [[""]];
      const rows = Math.max(1, cells.length);
      const columns = Math.max(1, ...cells.map((row) => row.length));

      const table = figma.createTable(rows, columns);

      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < columns; c += 1) {
          const value = cells[r] && cells[r][c];
          if (value) {
            await withFontRetry(() => {
              table.cellAt(r, c).text.characters = value;
            });
          }
        }
      }

      const spot = resolveSpot(item.parentId, item.x, item.y, table.width, table.height);
      place(table, item.parentId, spot.x, spot.y);
      created.push(serialize(table, 0));
    }

    return { created };
  },

  async create_connectors(params) {
    await ensureFonts();
    const created: NodeSummary[] = [];
    const failed: string[] = [];

    for (const item of params.items as Params[]) {
      const from = await getNode(item.from);
      const to = await getNode(item.to);
      if (!from || !to) {
        failed.push(`${item.from} -> ${item.to}`);
        continue;
      }

      const connector = await buildConnector({
        from: from.id,
        to: to.id,
        label: item.label,
        lineType: item.lineType,
        startCap: item.startCap,
        endCap: item.endCap,
        color: item.color,
        strokeWeight: item.strokeWeight,
      });
      created.push(serialize(connector, 0));
    }

    return { created, failed };
  },

  /* --------------------------- composite -------------------------------- */

  async create_diagram(params) {
    await ensureFonts();

    const style: string = params.style ?? "shapes";
    const bounds: Rect = params.bounds;
    const padding: number = params.sectionPadding ?? 64;
    const titleSpace: number = params.sectionTitleSpace ?? 40;
    const wrap = typeof params.sectionName === "string" && params.sectionName.length > 0;

    // Translate the pre-computed layout to its final home on the board.
    const outerWidth = bounds.width + (wrap ? padding * 2 : 0);
    const outerHeight = bounds.height + (wrap ? padding * 2 + titleSpace : 0);
    const spot = resolveSpot(undefined, params.x, params.y, outerWidth, outerHeight);

    let sectionId: string | undefined;
    let parentId: string | undefined;
    let offsetX = spot.x;
    let offsetY = spot.y;

    if (wrap) {
      const section = figma.createSection();
      section.name = params.sectionName;
      section.resizeWithoutConstraints(outerWidth, outerHeight);
      place(section, undefined, spot.x, spot.y);
      sectionId = section.id;
      parentId = section.id;
      offsetX = spot.x + padding;
      offsetY = spot.y + padding + titleSpace;
    }

    const idByKey: Record<string, string> = {};
    const created: NodeSummary[] = [];

    for (const node of params.nodes as Params[]) {
      const x = offsetX + node.x;
      const y = offsetY + node.y;

      let scene: SceneNode;
      if (style === "stickies") {
        const sticky = figma.createSticky();
        sticky.authorVisible = false;
        sticky.fills = [solidPaint(node.color ?? "yellow")];
        place(sticky, parentId, x, y);
        await withFontRetry(() => {
          sticky.text.characters = node.text ?? "";
        });
        scene = sticky;
      } else {
        const shape = figma.createShapeWithText();
        shape.shapeType = (node.shapeType ?? "ROUNDED_RECTANGLE") as ShapeWithTextNode["shapeType"];
        if (node.color) shape.fills = [solidPaint(node.color)];
        shape.resize(node.width, node.height);
        place(shape, parentId, x, y);
        await withFontRetry(() => {
          shape.text.characters = node.text ?? "";
        });
        shape.text.fills = [solidPaint(node.textColor ?? "#1E1E1E")];
        scene = shape;
      }

      idByKey[node.key] = scene.id;
      created.push(serialize(scene, 0));
    }

    let connectors = 0;
    for (const edge of (params.edges ?? []) as Params[]) {
      const from = idByKey[edge.from];
      const to = idByKey[edge.to];
      if (!from || !to) continue;

      await buildConnector({
        from,
        to,
        label: edge.label,
        lineType: edge.lineType,
        endCap: edge.endCap,
        color: edge.color,
        strokeWeight: edge.strokeWeight,
      });
      connectors += 1;
    }

    return {
      created,
      connectors,
      ...(sectionId ? { sectionId } : {}),
      origin: { x: round(spot.x), y: round(spot.y) },
    };
  },

  /* ---------------------------- modify ---------------------------------- */

  async update_nodes(params) {
    const updated: NodeSummary[] = [];
    const missing: string[] = [];

    for (const item of params.items as Params[]) {
      const node = await getNode(item.nodeId);
      if (!node || !("type" in node)) {
        missing.push(item.nodeId);
        continue;
      }
      const scene = node as SceneNode;

      if (typeof item.text === "string") {
        const ok = await writeText(scene, item.text);
        if (!ok) throw new Error(`${scene.type} ${scene.id} has no text to set.`);
      }
      if (typeof item.color === "string") {
        // A connector draws itself with its stroke; it has no meaningful fill.
        if (scene.type === "CONNECTOR") scene.strokes = [solidPaint(item.color)];
        else (scene as GeometryMixin).fills = [solidPaint(item.color)];
      }
      if (typeof item.textColor === "string") {
        const holder = scene as unknown as { text?: { fills: Paint[] } };
        if (!holder.text) throw new Error(`${scene.type} ${scene.id} has no text to colour.`);
        holder.text.fills = [solidPaint(item.textColor)];
      }
      if (typeof item.fontSize === "number") {
        const holder = scene as unknown as { text?: { fontSize: number }; fontSize?: number };
        if (holder.text) await withFontRetry(() => { holder.text!.fontSize = item.fontSize; });
        else if ("fontSize" in scene) await withFontRetry(() => { holder.fontSize = item.fontSize; });
        else throw new Error(`${scene.type} ${scene.id} has no text to size.`);
      }
      if (typeof item.strokeWeight === "number") {
        const strokable = scene as unknown as { strokeWeight?: number };
        if (!("strokeWeight" in scene)) {
          throw new Error(`${scene.type} ${scene.id} has no stroke to weight.`);
        }
        strokable.strokeWeight = item.strokeWeight;
      }
      if (typeof item.name === "string") scene.name = item.name;
      if (typeof item.locked === "boolean") scene.locked = item.locked;

      updated.push(serialize(scene, 0));
    }

    return { updated, missing };
  },

  async arrange_nodes(params) {
    const updated: NodeSummary[] = [];
    const missing: string[] = [];

    for (const item of params.items as Params[]) {
      const node = await getNode(item.nodeId);
      if (!node || !("type" in node)) {
        missing.push(item.nodeId);
        continue;
      }
      const scene = node as SceneNode;

      if (typeof item.parentId === "string") {
        const box = boundsOf(scene);
        resolveParent(item.parentId).appendChild(scene);
        if (box) setAbsolutePosition(scene, box.x, box.y);
      }

      if (typeof item.width === "number" || typeof item.height === "number") {
        const resizable = scene as unknown as {
          resize?: (w: number, h: number) => void;
          resizeWithoutConstraints?: (w: number, h: number) => void;
          width: number;
          height: number;
        };
        const width = item.width ?? resizable.width;
        const height = item.height ?? resizable.height;

        if (typeof resizable.resizeWithoutConstraints === "function") {
          resizable.resizeWithoutConstraints(width, height);
        } else if (typeof resizable.resize === "function") {
          resizable.resize(width, height);
        } else {
          throw new Error(`${scene.type} ${scene.id} cannot be resized.`);
        }
      }

      if (typeof item.x === "number" || typeof item.y === "number") {
        const box = boundsOf(scene);
        setAbsolutePosition(scene, item.x ?? box?.x ?? scene.x, item.y ?? box?.y ?? scene.y);
      }

      updated.push(serialize(scene, 0));
    }

    return { updated, missing };
  },

  async delete_nodes(params) {
    const { nodes, missing } = await getSceneNodes(params.nodeIds ?? []);
    const deleted: string[] = [];

    for (const node of nodes) {
      deleted.push(node.id);
      node.remove();
    }

    return { deleted, missing };
  },

  async focus_view(params) {
    let nodes: SceneNode[];

    if (params.nodeIds && params.nodeIds.length > 0) {
      nodes = (await getSceneNodes(params.nodeIds)).nodes;
    } else {
      nodes = [...figma.currentPage.children];
    }

    if (nodes.length === 0) throw new Error("Nothing to focus on.");

    figma.viewport.scrollAndZoomIntoView(nodes);
    if (params.select) figma.currentPage.selection = nodes;

    return { focused: nodes.length };
  },
};

/** Creates a connector between two existing nodes. */
async function buildConnector(options: {
  from: string;
  to: string;
  label?: string;
  lineType?: string;
  startCap?: string;
  endCap?: string;
  color?: string;
  strokeWeight?: number;
}): Promise<ConnectorNode> {
  const connector = figma.createConnector();

  connector.connectorStart = { endpointNodeId: options.from, magnet: "AUTO" };
  connector.connectorEnd = { endpointNodeId: options.to, magnet: "AUTO" };
  connector.connectorLineType = (options.lineType ?? "ELBOWED") as ConnectorNode["connectorLineType"];
  connector.connectorStartStrokeCap = (options.startCap ?? "NONE") as ConnectorStrokeCap;
  connector.connectorEndStrokeCap = (options.endCap ?? "ARROW_LINES") as ConnectorStrokeCap;

  if (options.color) connector.strokes = [solidPaint(options.color)];
  if (typeof options.strokeWeight === "number") connector.strokeWeight = options.strokeWeight;
  if (options.label) {
    const label = options.label;
    await withFontRetry(() => {
      connector.text.characters = label;
    });
  }

  return connector;
}

/* -------------------------------------------------------------------------- */
/* UI bridge                                                                   */
/* -------------------------------------------------------------------------- */

/** Key under which the optional bridge token is remembered between sessions. */
const SETTINGS_KEY = "figma-unlimited-mcp.settings";

figma.ui.onmessage = async (message: Params) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "get-settings") {
    const stored = await figma.clientStorage.getAsync(SETTINGS_KEY);
    figma.ui.postMessage({ type: "settings", settings: stored ?? { token: "" } });
    return;
  }

  if (message.type === "set-settings") {
    await figma.clientStorage.setAsync(SETTINGS_KEY, message.settings ?? { token: "" });
    figma.ui.postMessage({ type: "settings-saved" });
    return;
  }

  if (message.type === "get-context") {
    figma.ui.postMessage({
      type: "context",
      context: describeContext(),
      pluginVersion: PLUGIN_VERSION,
    });
    return;
  }

  if (message.type !== "invoke") return;

  const { id, command, params } = message as { id: string; command: string; params: Params };

  try {
    const handler = handlers[command];
    if (!handler) throw new Error(`Unknown command "${command}".`);

    const result = await handler(params ?? {});
    // `command` is echoed back purely so the panel can label the log row.
    figma.ui.postMessage({ type: "result", id, command, ok: true, result });
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    figma.ui.postMessage({ type: "result", id, command, ok: false, error: text });
  }
};

// The user can switch pages while we are attached; keep the server in step.
figma.on("currentpagechange", () => {
  flows.clear();
  figma.ui.postMessage({ type: "context", context: describeContext(), pluginVersion: PLUGIN_VERSION });
});

figma.ui.postMessage({ type: "ready", context: describeContext(), pluginVersion: PLUGIN_VERSION });
