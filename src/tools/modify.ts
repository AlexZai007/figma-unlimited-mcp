/**
 * Mutation and navigation tools: edit, move, delete, and steer the user's view.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Bridge } from "../bridge.js";
import {
  colorSchema,
  guard,
  jsonResult,
  nodeIdSchema,
  textResult,
} from "../schemas.js";
import type { NodeSummary } from "../protocol.js";

export function registerModifyTools(server: McpServer, bridge: Bridge): void {
  server.registerTool(
    "update_nodes",
    {
      title: "Update existing nodes",
      description:
        "Change text, colour, stroke weight, name or lock state on nodes that " +
        "already exist. Only the fields you pass are touched; everything else " +
        "is left alone.",
      inputSchema: {
        items: z
          .array(
            z.object({
              nodeId: nodeIdSchema,
              text: z.string().optional().describe("Replacement text, for nodes that carry text."),
              color: colorSchema
                .optional()
                .describe("New fill colour — or stroke colour, on a connector."),
              textColor: colorSchema
                .optional()
                .describe(
                  "Colour of the text inside a shape or sticky. Figma's own default is " +
                    "white, which disappears on light fills.",
                ),
              fontSize: z
                .number()
                .min(4)
                .max(400)
                .optional()
                .describe(
                  "Text size in pixels, for shapes, stickies and text nodes. Figma's " +
                    "default of 14 is unreadably small on a large board.",
                ),
              strokeWeight: z
                .number()
                .min(0)
                .max(100)
                .optional()
                .describe(
                  "Line thickness in pixels, for connectors and other stroked nodes. " +
                    "FigJam connectors default to 2; 6-10 reads clearly on a zoomed-out board.",
                ),
              name: z.string().optional().describe("Layer name in the Figma panel."),
              locked: z.boolean().optional(),
            }),
          )
          .min(1)
          .max(200),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{
          updated: NodeSummary[];
          missing: string[];
        }>("update_nodes", args as Record<string, unknown>);
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "arrange_nodes",
    {
      title: "Move, resize or reparent nodes",
      description:
        "Set absolute position, size, or parent container for existing nodes. " +
        "Use it to tidy a board after generating content, or to move nodes into " +
        "a section.",
      inputSchema: {
        items: z
          .array(
            z.object({
              nodeId: nodeIdSchema,
              x: z.number().optional(),
              y: z.number().optional(),
              width: z.number().min(1).optional(),
              height: z.number().min(1).optional(),
              parentId: z
                .string()
                .optional()
                .describe('Section id to move into, or "PAGE" to move back to the page root.'),
            }),
          )
          .min(1)
          .max(300),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{
          updated: NodeSummary[];
          missing: string[];
        }>("arrange_nodes", args as Record<string, unknown>);
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "delete_nodes",
    {
      title: "Delete nodes",
      description:
        "Permanently remove nodes from the board. This is destructive and the " +
        "user cannot undo it from your side — confirm with them before deleting " +
        "anything you did not create yourself in this session.",
      inputSchema: {
        nodeIds: z.array(nodeIdSchema).min(1).max(500),
      },
      annotations: { destructiveHint: true },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{ deleted: string[]; missing: string[] }>(
          "delete_nodes",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "focus_view",
    {
      title: "Scroll the user's view",
      description:
        "Scroll and zoom the user's Figma viewport onto specific nodes, and " +
        "optionally select them. Call this after building something so the user " +
        "is looking at it when you report back.",
      inputSchema: {
        nodeIds: z
          .array(nodeIdSchema)
          .optional()
          .describe("Nodes to bring into view. Omit to fit the whole page."),
        select: z
          .boolean()
          .default(false)
          .describe("Also set these nodes as the user's selection."),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<{ focused: number }>(
          "focus_view",
          args as Record<string, unknown>,
        );
        return textResult(`Viewport moved to ${result.focused} node(s).`);
      }),
  );
}
