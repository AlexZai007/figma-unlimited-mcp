/**
 * Builds the demo board.
 *
 * This runs inside the server, against the already-connected plugin, so it
 * works the same whether it was triggered by the `create_demo_board` tool or by
 * `npm run demo`. Crucially it needs no second server, which is what lets an
 * agent run the demo in a session that already owns the bridge.
 */

import type { Bridge } from "../bridge.js";
import { buildDiagram } from "../tools/diagram.js";
import type { NodeSummary } from "../protocol.js";
import {
  ARCHITECTURE,
  CATALOG,
  CONFIG,
  INCIDENT,
  LEGEND,
  LIFECYCLE,
  REVIEW,
  TAG,
} from "./content.js";

/** Vertical breathing room between the big panels. */
const GAP = 220;
/** x of the third column, which stacks the catalog over the config panel. */
const COLUMN_THREE_X = 3000;
/** Height reserved for that stacked column when placing the row below it. */
const COLUMN_THREE_HEIGHT = 1800;

export interface DemoStage {
  step: number;
  label: string;
  nodes: number;
  ms: number;
}

export interface DemoResult {
  stages: DemoStage[];
  nodes: number;
  ms: number;
}

/** Removes everything a previous demo run left on the board. */
export async function cleanDemo(bridge: Bridge): Promise<number> {
  const found = await bridge.invoke<{ nodes: NodeSummary[] }>("find_nodes", {
    query: TAG,
    limit: 200,
  });

  const ids = found.nodes
    .filter((node) => node.name.includes(TAG) || (node.text ?? "").includes(TAG))
    .map((node) => node.id);
  if (ids.length === 0) return 0;

  const removed = await bridge.invoke<{ deleted: string[] }>("delete_nodes", {
    nodeIds: ids,
  });
  return removed.deleted.length;
}

/**
 * Builds the whole board, reporting each stage as it lands.
 *
 * @param onStage called after every stage, for live progress in a terminal.
 */
export async function buildDemo(
  bridge: Bridge,
  onStage?: (stage: DemoStage) => void,
): Promise<DemoResult> {
  const stages: DemoStage[] = [];
  const startedAt = Date.now();

  const stage = async (label: string, run: () => Promise<number>) => {
    const began = Date.now();
    const nodes = await run();
    const entry: DemoStage = {
      step: stages.length + 1,
      label,
      nodes,
      ms: Date.now() - began,
    };
    stages.push(entry);
    onStage?.(entry);
  };

  await stage("clearing previous run", async () => {
    await cleanDemo(bridge);
    return 0;
  });

  await stage("title", async () => {
    const result = await bridge.invoke<{ created: NodeSummary[] }>("create_texts", {
      items: [
        { text: `${TAG} REAL-TIME ANALYTICS PLATFORM`, fontSize: 110, x: 0, y: -420 },
        {
          text: "Architecture review · generated live through the Model Context Protocol",
          fontSize: 34,
          color: "gray",
          x: 0,
          y: -250,
        },
      ],
    });
    return result.created.length;
  });

  let architecture!: DiagramReply;
  let lifecycle!: DiagramReply;
  let incident!: DiagramReply;

  await stage("system architecture", async () => {
    architecture = (await buildDiagram(bridge, {
      ...ARCHITECTURE,
      direction: "right",
      gapMain: 190,
      gapCross: 64,
      x: 0,
      y: 0,
      sectionName: `${TAG} 01 · SYSTEM ARCHITECTURE`,
    } as never)) as unknown as DiagramReply;
    return architecture.created.length + architecture.connectors;
  });

  const rowTwoY = architecture.layoutBounds.height + GAP * 2;

  await stage("request lifecycle", async () => {
    lifecycle = (await buildDiagram(bridge, {
      ...LIFECYCLE,
      direction: "down",
      gapMain: 110,
      gapCross: 70,
      x: 0,
      y: rowTwoY,
      sectionName: `${TAG} 02 · REQUEST LIFECYCLE`,
    } as never)) as unknown as DiagramReply;
    return lifecycle.created.length + lifecycle.connectors;
  });

  await stage("incident response", async () => {
    incident = (await buildDiagram(bridge, {
      ...INCIDENT,
      direction: "down",
      gapMain: 110,
      gapCross: 70,
      x: 1500,
      y: rowTwoY,
      sectionName: `${TAG} 03 · INCIDENT RESPONSE`,
    } as never)) as unknown as DiagramReply;
    return incident.created.length + incident.connectors;
  });

  await stage("service catalog", async () => {
    const section = await createSection(bridge, {
      name: `${TAG} 04 · SERVICE CATALOG`,
      width: 1100,
      height: 820,
      x: COLUMN_THREE_X,
      y: rowTwoY,
    });
    const table = await bridge.invoke<{ created: NodeSummary[] }>("create_tables", {
      items: [{ cells: CATALOG, parentId: section }],
    });
    const cells = CATALOG.length * (CATALOG[0]?.length ?? 0);
    return 1 + table.created.length + cells;
  });

  await stage("config snippets", async () => {
    const section = await createSection(bridge, {
      name: `${TAG} 05 · CONFIG`,
      width: 1100,
      height: 900,
      x: COLUMN_THREE_X,
      y: rowTwoY + 900,
    });
    const blocks = await bridge.invoke<{ created: NodeSummary[] }>("create_code_blocks", {
      items: CONFIG.map((snippet) => ({ ...snippet, parentId: section })),
    });
    return 1 + blocks.created.length;
  });

  const rowThreeY =
    rowTwoY +
    Math.max(
      lifecycle.layoutBounds.height,
      incident.layoutBounds.height,
      COLUMN_THREE_HEIGHT,
    ) +
    GAP;

  await stage("review notes", async () => {
    const section = await createSection(bridge, {
      name: `${TAG} 06 · REVIEW — ${REVIEW.length} findings`,
      width: 2500,
      height: 1150,
      x: 0,
      y: rowThreeY,
    });
    const stickies = await bridge.invoke<{ created: NodeSummary[] }>("create_stickies", {
      items: REVIEW.map((note) => ({ ...note, parentId: section })),
    });
    return 1 + stickies.created.length;
  });

  await stage("legend", async () => {
    const section = await createSection(bridge, {
      name: `${TAG} LEGEND`,
      width: 1100,
      height: 420,
      x: COLUMN_THREE_X,
      y: rowThreeY,
    });
    const shapes = await bridge.invoke<{ created: NodeSummary[] }>("create_shapes", {
      items: LEGEND.map((shape) => ({ ...shape, parentId: section })),
    });
    return 1 + shapes.created.length;
  });

  await stage("feedback loops", async () => {
    // Backward edges a layered layout cannot express: the DAG flows one way,
    // these loop back. This is the part create_diagram alone cannot do.
    const idFor = (key: string) =>
      architecture.created[ARCHITECTURE.nodes.findIndex((n) => n.key === key)]?.id ?? "";

    const result = await bridge.invoke<{ created: NodeSummary[] }>("create_connectors", {
      items: [
        { from: idFor("dlq"), to: idFor("ingest"), label: "replay", color: "orange" },
        { from: idFor("blob"), to: idFor("query"), label: "backfill", color: "teal" },
      ],
    });
    return result.created.length;
  });

  await stage("framing the shot", async () => {
    await bridge.invoke("focus_view", {});
    return 0;
  });

  return {
    stages,
    nodes: stages.reduce((total, entry) => total + entry.nodes, 0),
    ms: Date.now() - startedAt,
  };
}

interface DiagramReply {
  created: NodeSummary[];
  connectors: number;
  layoutBounds: { x: number; y: number; width: number; height: number };
}

async function createSection(
  bridge: Bridge,
  item: { name: string; width: number; height: number; x: number; y: number },
): Promise<string> {
  const result = await bridge.invoke<{ created: NodeSummary[] }>("create_sections", {
    items: [item],
  });
  const section = result.created[0];
  if (!section) throw new Error(`Could not create section "${item.name}".`);
  return section.id;
}
