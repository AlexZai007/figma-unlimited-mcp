/**
 * Wire protocol between the MCP server (Node) and the Figma plugin (browser
 * sandbox), spoken over a localhost WebSocket.
 *
 * This module is imported by BOTH sides, so it must stay dependency-free and
 * contain nothing but types and constants.
 */

/** Default port for the local bridge. Must match `plugin/manifest.json`. */
export const DEFAULT_PORT = 3055;

/**
 * Loopback addresses the bridge binds to by default.
 *
 * Figma's manifest validator rejects IP literals in `networkAccess`, so the
 * plugin must connect to `ws://localhost:<port>`. Chromium resolves `localhost`
 * to either family, so we listen on both and let it pick. Binding `::1` is
 * best-effort: plenty of machines have IPv6 switched off.
 */
export const DEFAULT_HOSTS = ["127.0.0.1", "::1"] as const;

/** Primary loopback address, used in help text and health-check URLs. */
export const DEFAULT_HOST = DEFAULT_HOSTS[0];

/** Protocol version. Bumped on breaking changes; mismatches are reported. */
export const PROTOCOL_VERSION = 1;

/** How long a single command may run inside Figma before we give up (ms). */
export const DEFAULT_COMMAND_TIMEOUT_MS = 30_000;

/** Heartbeat interval used to detect a plugin window that went away (ms). */
export const HEARTBEAT_INTERVAL_MS = 15_000;

/** Describes the Figma document a connected plugin is attached to. */
export interface BoardContext {
  /** Figma file key, when the plugin is allowed to read it. */
  fileKey?: string;
  /** Document name as shown in the Figma tab. */
  fileName: string;
  /** `figjam`, `figma`, `slides`, ... */
  editorType: string;
  /** Id of the page the plugin is currently operating on. */
  pageId: string;
  /** Name of that page. */
  pageName: string;
}

/* -------------------------------------------------------------------------- */
/* Plugin -> Server                                                            */
/* -------------------------------------------------------------------------- */

/** Sent once, immediately after the WebSocket opens. */
export interface HelloMessage {
  kind: "hello";
  protocolVersion: number;
  /** Plugin build version, for diagnostics. */
  pluginVersion: string;
  /** Optional shared secret, when the server was started with a token. */
  token?: string;
  context: BoardContext;
}

/** Reply to a `CommandMessage`. */
export interface ResultMessage {
  kind: "result";
  id: string;
  ok: boolean;
  /** Present when `ok` is true. */
  result?: unknown;
  /** Present when `ok` is false. */
  error?: string;
}

/** Unsolicited context refresh, e.g. the user switched pages. */
export interface ContextMessage {
  kind: "context";
  context: BoardContext;
}

/** Keepalive reply. */
export interface PongMessage {
  kind: "pong";
}

export type PluginMessage =
  | HelloMessage
  | ResultMessage
  | ContextMessage
  | PongMessage;

/* -------------------------------------------------------------------------- */
/* Server -> Plugin                                                            */
/* -------------------------------------------------------------------------- */

/** A command for the plugin to execute against the Figma Plugin API. */
export interface CommandMessage {
  kind: "command";
  id: string;
  command: string;
  params: Record<string, unknown>;
}

/** Accepts or rejects a freshly opened connection. */
export interface WelcomeMessage {
  kind: "welcome";
  serverVersion: string;
  protocolVersion: number;
}

/** Sent right before the server closes a connection it will not serve. */
export interface RejectMessage {
  kind: "reject";
  reason: string;
}

/** Keepalive probe. */
export interface PingMessage {
  kind: "ping";
}

export type ServerMessage =
  | CommandMessage
  | WelcomeMessage
  | RejectMessage
  | PingMessage;

/* -------------------------------------------------------------------------- */
/* Shared shapes                                                               */
/* -------------------------------------------------------------------------- */

/** Flattened description of a Figma node, as returned by read commands. */
export interface NodeSummary {
  id: string;
  name: string;
  type: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  parentId?: string;
  /** Text content, for any node that carries text. */
  text?: string;
  /** Fill colour as `#rrggbb`, when the node has a single solid fill. */
  fill?: string;
  /** `SHAPE_WITH_TEXT` only. */
  shapeType?: string;
  /** Text size in pixels, when the node carries text at a single size. */
  fontSize?: number;
  /** `CONNECTOR` only — id of the node the connector starts at. */
  from?: string;
  /** `CONNECTOR` only — id of the node the connector ends at. */
  to?: string;
  /** `CONNECTOR` only — line thickness in pixels. */
  strokeWeight?: number;
  /** `CODE_BLOCK` only. */
  language?: string;
  /** `TABLE` only. */
  rows?: number;
  /** `TABLE` only. */
  columns?: number;
  /** Populated when the caller asked for a nested listing. */
  children?: NodeSummary[];
}

/** Everything the plugin knows about the current document, on demand. */
export interface BoardInfo extends BoardContext {
  pluginVersion: string;
  /** Total node count on the current page. */
  nodeCount: number;
  /** Node counts keyed by node type. */
  nodeCountsByType: Record<string, number>;
  /** Bounding box of all content on the page, if any. */
  contentBounds?: { x: number; y: number; width: number; height: number };
  /** Current viewport of the user, useful for placing new content in view. */
  viewport: { x: number; y: number; zoom: number };
  /** Ids of the nodes the user currently has selected. */
  selection: string[];
}
