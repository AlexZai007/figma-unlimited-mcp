/**
 * Read tools.
 *
 * Everything here goes through the plugin, so none of it touches Figma's REST
 * or Dev Mode MCP quotas — this is the half that is metered at 6 calls/month on
 * a Starter plan when you use the official server.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Bridge } from "../bridge.js";
import { guard, jsonResult, nodeIdSchema, type McpTextResult } from "../schemas.js";
import type { BoardInfo, NodeSummary } from "../protocol.js";

export function registerReadTools(server: McpServer, bridge: Bridge): void {
  server.registerTool(
    "get_board_info",
    {
      title: "Get board info",
      description:
        "Describe the connected FigJam board: file name, current page, node " +
        "counts by type, content bounds, the user's viewport and selection. " +
        "Call this first — it confirms the plugin is connected and tells you " +
        "where there is free space to place new content.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      guard(async () => {
        const info = await bridge.invoke<BoardInfo>("get_board_info");
        return jsonResult(info);
      }),
  );

  server.registerTool(
    "list_nodes",
    {
      title: "List nodes",
      description:
        "List nodes on the current page, or inside a specific container. " +
        "Returns id, type, name, text, position and size for each. Use this to " +
        "understand an existing board before editing it.",
      inputSchema: {
        parentId: z
          .string()
          .optional()
          .describe("Container to list. Defaults to the current page."),
        depth: z
          .number()
          .int()
          .min(0)
          .max(5)
          .default(1)
          .describe("How many levels of children to include. 0 = direct children only."),
        types: z
          .array(z.string())
          .optional()
          .describe('Filter by node type, e.g. ["STICKY", "SHAPE_WITH_TEXT"].'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .default(200)
          .describe("Maximum number of nodes to return."),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{
          nodes: NodeSummary[];
          total: number;
          truncated: boolean;
        }>("list_nodes", args as Record<string, unknown>);
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "get_node",
    {
      title: "Get nodes by id",
      description:
        "Fetch full details for specific nodes, including text, fills, " +
        "geometry and connector endpoints.",
      inputSchema: {
        nodeIds: z.array(nodeIdSchema).min(1).max(200).describe("Ids to fetch."),
        depth: z
          .number()
          .int()
          .min(0)
          .max(5)
          .default(0)
          .describe("How many levels of children to include for each node."),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{
          nodes: NodeSummary[];
          missing: string[];
        }>("get_node", args as Record<string, unknown>);
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "get_selection",
    {
      title: "Get selection",
      description:
        "Return the nodes the user currently has selected in Figma. Use this " +
        'when the user says "this", "these", or "the selected ones".',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      guard(async () => {
        const result = await bridge.invoke<{ nodes: NodeSummary[] }>("get_selection");
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "find_nodes",
    {
      title: "Find nodes by text",
      description:
        "Search the current page for nodes whose text or name contains a " +
        "substring (case-insensitive). Cheaper than listing a large board.",
      inputSchema: {
        query: z.string().min(1).describe("Substring to look for."),
        types: z.array(z.string()).optional().describe("Restrict to these node types."),
        limit: z.number().int().min(1).max(500).default(100),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{
          nodes: NodeSummary[];
          total: number;
          truncated: boolean;
        }>("find_nodes", args as Record<string, unknown>);
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "export_image",
    {
      title: "Export a PNG of the board",
      description:
        "Render the page, a selection, or specific nodes to a PNG and return " +
        "it as an image. This is how you visually check your own work — look " +
        "at the result and fix layout problems before telling the user you are done.",
      inputSchema: {
        nodeIds: z
          .array(nodeIdSchema)
          .optional()
          .describe("Nodes to render. Omit to render everything on the page."),
        scale: z
          .number()
          .min(0.1)
          .max(4)
          .default(1)
          .describe("Render scale. Lower it for very large boards."),
        maxDimension: z
          .number()
          .int()
          .min(64)
          .max(4096)
          .default(2048)
          .describe("Longest edge in pixels. The scale is reduced to fit."),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      guard(async () => {
        const { images } = await bridge.invoke<{ images: RenderedImage[] }>(
          "export_image",
          args as Record<string, unknown>,
        );

        const content: McpTextResult["content"] = [
          {
            type: "text",
            text:
              `Rendered ${images.length} image(s): ` +
              images
                .map((img) => `${img.nodeId} at ${img.width}x${img.height}px (scale ${img.scale})`)
                .join("; "),
          },
        ];

        for (const image of images) {
          content.push({ type: "image", data: image.base64, mimeType: "image/png" });
        }

        return { content };
      }),
  );
}

interface RenderedImage {
  nodeId: string;
  base64: string;
  width: number;
  height: number;
  scale: number;
}
