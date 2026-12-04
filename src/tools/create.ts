/**
 * Creation tools.
 *
 * Every tool takes an array of items so a whole cluster of content is built in
 * one round trip to the plugin instead of one call per node.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Bridge } from "../bridge.js";
import {
  SHAPE_TYPES,
  STROKE_CAPS,
  codeLanguageSchema,
  colorSchema,
  guard,
  jsonResult,
  nodeIdSchema,
  parentSchema,
  positionSchema,
} from "../schemas.js";
import type { NodeSummary } from "../protocol.js";

/** Shape of every `create_*` reply. */
interface CreateResult {
  created: NodeSummary[];
}

export function registerCreateTools(server: McpServer, bridge: Bridge): void {
  server.registerTool(
    "create_stickies",
    {
      title: "Create sticky notes",
      description:
        "Add one or more sticky notes. Stickies are the native FigJam unit for " +
        "ideas, votes and retro items — prefer them over text nodes for anything " +
        "a human might want to drag around.",
      inputSchema: {
        items: z
          .array(
            z.object({
              text: z.string().describe("Sticky content."),
              color: colorSchema.optional().describe('Defaults to "yellow".'),
              wide: z
                .boolean()
                .default(false)
                .describe("Use the 2x-wide sticky variant."),
              parentId: parentSchema,
              ...positionSchema,
            }),
          )
          .min(1)
          .max(200),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_stickies",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "create_shapes",
    {
      title: "Create shapes with text",
      description:
        "Add FigJam shapes that carry a text label — the building block for " +
        "flowcharts and architecture diagrams. For a whole diagram at once, " +
        "prefer create_diagram, which also lays the shapes out and connects them.",
      inputSchema: {
        items: z
          .array(
            z.object({
              text: z.string().default("").describe("Label inside the shape."),
              shapeType: z
                .enum(SHAPE_TYPES)
                .default("ROUNDED_RECTANGLE")
                .describe("Shape geometry."),
              color: colorSchema.optional(),
              textColor: colorSchema
                .optional()
                .describe("Label colour. Defaults to near-black, which reads on any light fill."),
              fontSize: z
                .number()
                .min(4)
                .max(400)
                .optional()
                .describe("Label size in pixels. Figma's default of 14 is tiny on a large board."),
              width: z.number().min(1).default(200),
              height: z.number().min(1).default(120),
              parentId: parentSchema,
              ...positionSchema,
            }),
          )
          .min(1)
          .max(200),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_shapes",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "create_texts",
    {
      title: "Create text nodes",
      description:
        "Add free-floating text. Good for board titles, column headers and " +
        "annotations; use stickies for content the user will rearrange.",
      inputSchema: {
        items: z
          .array(
            z.object({
              text: z.string(),
              fontSize: z.number().min(4).max(400).default(24),
              color: colorSchema.optional().describe("Text colour. Defaults to black."),
              width: z
                .number()
                .min(1)
                .optional()
                .describe("Fixed width; the text wraps and grows vertically."),
              parentId: parentSchema,
              ...positionSchema,
            }),
          )
          .min(1)
          .max(200),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_texts",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "create_code_blocks",
    {
      title: "Create code blocks",
      description:
        "Add syntax-highlighted code blocks. Useful for putting a snippet, " +
        "schema or config next to the diagram that explains it.",
      inputSchema: {
        items: z
          .array(
            z.object({
              code: z.string().describe("Source text."),
              language: codeLanguageSchema.default("PLAINTEXT"),
              parentId: parentSchema,
              ...positionSchema,
            }),
          )
          .min(1)
          .max(100),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_code_blocks",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "create_sections",
    {
      title: "Create sections",
      description:
        "Add named sections — the FigJam equivalent of a labelled swimlane or " +
        "column. Pass a section id as parentId on other create tools to place " +
        "content inside it.",
      inputSchema: {
        items: z
          .array(
            z.object({
              name: z.string().describe("Section title, shown above the frame."),
              width: z.number().min(1).default(600),
              height: z.number().min(1).default(600),
              color: colorSchema.optional().describe("Section background."),
              ...positionSchema,
            }),
          )
          .min(1)
          .max(50),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_sections",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "create_tables",
    {
      title: "Create tables",
      description:
        "Add a FigJam table and fill its cells. Pass `cells` as an array of " +
        "rows, each row an array of strings; the first row reads as the header.",
      inputSchema: {
        items: z
          .array(
            z.object({
              cells: z
                .array(z.array(z.string()))
                .min(1)
                .describe("Row-major cell text. Rows may be ragged; missing cells stay empty."),
              parentId: parentSchema,
              ...positionSchema,
            }),
          )
          .min(1)
          .max(20),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_tables",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );

  server.registerTool(
    "create_connectors",
    {
      title: "Connect nodes with arrows",
      description:
        "Draw connectors between existing nodes. Both endpoints must be ids of " +
        "nodes that already exist — create the shapes first, then connect them.",
      inputSchema: {
        items: z
          .array(
            z.object({
              from: nodeIdSchema.describe("Id of the node the arrow starts at."),
              to: nodeIdSchema.describe("Id of the node the arrow points to."),
              label: z.string().optional().describe("Text shown on the connector."),
              lineType: z
                .enum(["ELBOWED", "STRAIGHT"])
                .default("ELBOWED")
                .describe("ELBOWED routes with right angles; STRAIGHT is direct."),
              startCap: z.enum(STROKE_CAPS).default("NONE"),
              endCap: z.enum(STROKE_CAPS).default("ARROW_LINES"),
              color: colorSchema.optional().describe("Stroke colour."),
              strokeWeight: z
                .number()
                .min(0)
                .max(100)
                .optional()
                .describe("Line thickness in pixels. Figma's default is 2."),
            }),
          )
          .min(1)
          .max(300),
      },
    },
    async (args) =>
      guard(async () => {
        const result = await bridge.invoke<CreateResult>(
          "create_connectors",
          args as Record<string, unknown>,
        );
        return jsonResult(result);
      }),
  );
}
