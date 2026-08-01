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
          .default(140)
          .describe("Spacing between layers, along the flow axis."),
        gapCross: z
          .number()
          .min(0)
          .default(48)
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
      guard(async () => {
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

        const defaults = style === "stickies" ? DEFAULT_SIZE.sticky : DEFAULT_SIZE.shape;
        const layoutNodes: LayoutNode[] = nodes.map((node) => ({
          key: node.key,
          width: node.width ?? defaults.width,
          height: node.height ?? defaults.height,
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
          return {
            key: node.key,
            text: node.text ?? "",
            shapeType: node.shapeType ?? "ROUNDED_RECTANGLE",
            color: node.color,
            x: placed?.x ?? 0,
            y: placed?.y ?? 0,
            width: node.width ?? defaults.width,
            height: node.height ?? defaults.height,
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

        return jsonResult({
          ...result,
          layoutBounds: layout.bounds,
          skippedEdges: danglingEdges.map((e) => `${e.from} -> ${e.to}`),
        });
      }),
  );
}

interface DiagramArgs {
  nodes: Array<{
    key: string;
    text?: string;
    shapeType?: string;
    color?: string;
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
