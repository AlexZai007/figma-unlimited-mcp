/**
 * The composite tool: build a whole laid-out, connected diagram in one call.
 *
 * Layout is computed here in Node (see `../layout.ts`, which is unit tested)
 * and the plugin receives fully resolved coordinates. That keeps the Figma-side
 * code dumb and makes layout regressions testable without a running Figma.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Bridge } from "../bridge.js";
import { layeredLayout, type LayoutEdge, type LayoutNode } from "../layout.js";
import {
  SHAPE_TYPES,
  STROKE_CAPS,
  colorSchema,
  guard,
  jsonResult,
} from "../schemas.js";
import type { NodeSummary } from "../protocol.js";

/** Fallback node sizes, per rendering style. */
const DEFAULT_SIZE = {
  shape: { width: 200, height: 100 },
  sticky: { width: 240, height: 240 },
};

/**
 * Shapes whose usable area is much smaller than their bounding box: a label
 * sits in the middle, where a diamond or ellipse has already narrowed. They
 * need extra room for the same text or FigJam truncates it.
 */
const ROOMY_SHAPES = new Set([
  "DIAMOND",
  "ELLIPSE",
  "TRIANGLE_UP",
  "TRIANGLE_DOWN",
  "HEXAGON",
  "OCTAGON",
  "PENTAGON",
  "STAR",
  "SPEECH_BUBBLE",
  "SHIELD",
]);

/** Rough advance width of one character at FigJam's default shape font size. */
const CHAR_WIDTH = 8.6;
const LINE_HEIGHT = 26;
const PADDING_X = 44;
const PADDING_Y = 44;

const MIN_WIDTH = 160;
const MAX_WIDTH = 340;
const MIN_HEIGHT = 90;

/**
 * Sizes a node so its label actually fits.
 *
 * FigJam clips shape text rather than growing the shape, so a fixed default
 * silently truncates anything longer than a couple of words — "Under quota?"
 * became "Under qu…". Measuring the longest line is crude but it is the
 * difference between a readable diagram and a broken one.
 */
function sizeForText(text: string, shapeType: string): { width: number; height: number } {
  const lines = text.split("\n");
  const longest = Math.max(1, ...lines.map((line) => line.length));
  const roomy = ROOMY_SHAPES.has(shapeType) ? 1.4 : 1;

  const width = Math.min(
    MAX_WIDTH,
    Math.max(MIN_WIDTH, Math.round((longest * CHAR_WIDTH + PADDING_X) * roomy)),
  );

  // Long labels wrap inside the shape, so height follows the wrapped line count.
  const perLine = Math.max(1, Math.floor((width / roomy - PADDING_X) / CHAR_WIDTH));
  const wrapped = lines.reduce(
    (total, line) => total + Math.max(1, Math.ceil(line.length / perLine)),
    0,
  );
  const height = Math.max(MIN_HEIGHT, Math.round((wrapped * LINE_HEIGHT + PADDING_Y) * roomy));

  return { width, height };
}

/** Breathing room between the diagram content and its wrapping section. */
const SECTION_PADDING = 64;
/** Extra top padding so content clears the section's title bar. */
const SECTION_TITLE_SPACE = 40;

export function registerDiagramTools(server: McpServer, bridge: Bridge): void {
  server.registerTool(
    "create_diagram",
    {
      title: "Create a laid-out, connected diagram",
      description:
        "Build a complete flowchart or graph in one call: nodes are placed with " +
        "a layered layout, then wired together with connectors. This is the " +
        "preferred tool for any multi-node diagram — it avoids the overlapping " +
        "shapes you get from placing nodes by hand.\n\n" +
        "Refer to nodes by your own `key` strings; edges use those same keys.",
      inputSchema: {
        nodes: z
          .array(
            z.object({
              key: z
                .string()
                .min(1)
                .describe("Your identifier for this node, referenced by edges. Must be unique."),
              text: z.string().default("").describe("Label."),
              shapeType: z
                .enum(SHAPE_TYPES)
                .optional()
                .describe('Shape geometry. Ignored when style is "stickies".'),
              color: colorSchema.optional(),
              textColor: colorSchema
                .optional()
                .describe("Label colour. Defaults to near-black, which reads on any light fill."),
              width: z.number().min(1).optional(),
              height: z.number().min(1).optional(),
            }),
          )
          .min(1)
          .max(200),
        edges: z
          .array(
            z.object({
              from: z.string().min(1).describe("Source node key."),
              to: z.string().min(1).describe("Target node key."),
              label: z.string().optional(),
              lineType: z.enum(["ELBOWED", "STRAIGHT"]).default("ELBOWED"),
              endCap: z.enum(STROKE_CAPS).default("ARROW_LINES"),
              color: colorSchema.optional(),
              strokeWeight: z
                .number()
                .min(0)
                .max(100)
                .optional()
                .describe("Line thickness in pixels. Figma's default is 2."),
            }),
          )
          .default([])
          .describe("Directed edges between node keys. Unknown keys are reported, not fatal."),
        style: z
          .enum(["shapes", "stickies"])
          .default("shapes")
          .describe("Render nodes as FigJam shapes (diagrams) or sticky notes (brainstorms)."),
        direction: z
          .enum(["right", "down", "left", "up"])
          .default("right")
          .describe("Flow direction of the layout."),
        gapMain: z
          .number()
          .min(0)
          .default(190)
          .describe("Spacing between layers, along the flow axis."),
        gapCross: z
          .number()
          .min(0)
          .default(64)
          .describe("Spacing between siblings, across the flow axis."),
        x: z.number().optional().describe("Top-left x. Defaults to free space near the viewport."),
        y: z.number().optional().describe("Top-left y. Defaults to free space near the viewport."),
        sectionName: z
          .string()
          .optional()
          .describe("When set, wrap the diagram in a named section."),
      },
    },
    async (args) =>
      guard(async () => jsonResult(await buildDiagram(bridge, args as DiagramArgs))),
  );
}

/**
 * Validates, lays out and builds a diagram.
 *
 * Exported because `create_demo_board` composes several diagrams and must go
 * through exactly the same path — a demo that exercised different code than the
 * real tool would prove nothing.
 */
export async function buildDiagram(
  bridge: Bridge,
  args: DiagramArgs,
): Promise<Record<string, unknown>> {
        const {
          nodes,
          edges,
          style,
          direction,
          gapMain,
          gapCross,
          x,
          y,
          sectionName,
        } = args as DiagramArgs;

        const duplicates = findDuplicateKeys(nodes.map((n) => n.key));
        if (duplicates.length > 0) {
          throw new Error(
            `Duplicate node keys: ${duplicates.join(", ")}. Each key must be unique.`,
          );
        }

        const known = new Set(nodes.map((n) => n.key));
        const danglingEdges = edges.filter(
          (e) => !known.has(e.from) || !known.has(e.to),
        );
        const usableEdges = edges.filter((e) => known.has(e.from) && known.has(e.to));

        const stickies = style === "stickies";
        const sizeOf = (node: DiagramArgs["nodes"][number]) => {
          if (stickies) return DEFAULT_SIZE.sticky;
          const measured = sizeForText(node.text ?? "", node.shapeType ?? "ROUNDED_RECTANGLE");
          return {
            width: node.width ?? measured.width,
            height: node.height ?? measured.height,
          };
        };

        const layoutNodes: LayoutNode[] = nodes.map((node) => ({
          key: node.key,
          ...sizeOf(node),
        }));
        const layoutEdges: LayoutEdge[] = usableEdges.map((e) => ({
          from: e.from,
          to: e.to,
        }));

        // Lay out at the origin; the plugin translates to a free spot when the
        // caller did not pin an explicit x/y.
        const layout = layeredLayout(layoutNodes, layoutEdges, {
          direction,
          gapMain,
          gapCross,
          originX: 0,
          originY: 0,
        });

        const placedByKey = new Map(layout.nodes.map((n) => [n.key, n]));
        const payloadNodes = nodes.map((node) => {
          const placed = placedByKey.get(node.key);
          const size = sizeOf(node);
          return {
            key: node.key,
            text: node.text ?? "",
            shapeType: node.shapeType ?? "ROUNDED_RECTANGLE",
            color: node.color,
            x: placed?.x ?? 0,
            y: placed?.y ?? 0,
            width: size.width,
            height: size.height,
          };
        });

        const result = await bridge.invoke<{
          created: NodeSummary[];
          connectors: number;
          sectionId?: string;
          origin: { x: number; y: number };
        }>("create_diagram", {
          nodes: payloadNodes,
          edges: usableEdges,
          style,
          x,
          y,
          sectionName,
          bounds: layout.bounds,
          sectionPadding: SECTION_PADDING,
          sectionTitleSpace: SECTION_TITLE_SPACE,
        });

  return {
          ...result,
          layoutBounds: layout.bounds,
          skippedEdges: danglingEdges.map((e) => `${e.from} -> ${e.to}`),
  };
}

interface DiagramArgs {
  nodes: Array<{
    key: string;
    text?: string;
    shapeType?: string;
    color?: string;
    textColor?: string;
    width?: number;
    height?: number;
  }>;
  edges: Array<{
    from: string;
    to: string;
    label?: string;
    lineType?: string;
    endCap?: string;
    color?: string;
    strokeWeight?: number;
  }>;
  style: "shapes" | "stickies";
  direction: "right" | "down" | "left" | "up";
  gapMain: number;
  gapCross: number;
  x?: number;
  y?: number;
  sectionName?: string;
}

function findDuplicateKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return [...duplicates];
}
