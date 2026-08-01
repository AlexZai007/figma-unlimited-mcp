/**
 * The demo tool.
 *
 * "Show me what this can do" is the first thing anyone asks of a new MCP
 * server, and answering it should not require cloning the repository or
 * freeing up a port. This builds a full architecture review board — roughly two
 * hundred nodes across six panels — from a single tool call.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Bridge } from "../bridge.js";
import { buildDemo, cleanDemo } from "../demo/build.js";
import { guard, jsonResult } from "../schemas.js";

export function registerDemoTools(server: McpServer, bridge: Bridge): void {
  server.registerTool(
    "create_demo_board",
    {
      title: "Build the demo board",
      description:
        "Build a complete architecture review board in one call: a system " +
        "architecture diagram, a request lifecycle, an incident runbook, a " +
        "service catalog table, config snippets, review stickies and a legend — " +
        "about 200 nodes, in well under a second.\n\n" +
        "Use it to show what this server can do, or to check that a fresh " +
        'install actually works. Pass mode "clean" to remove it again; ' +
        "everything it creates is tagged, so nothing else on the board is touched.",
      inputSchema: {
        mode: z
          .enum(["build", "clean"])
          .default("build")
          .describe('"build" creates the board, "clean" removes a previous run.'),
      },
    },
    async (args) =>
      guard(async () => {
        const { mode } = args as { mode: "build" | "clean" };

        if (mode === "clean") {
          const removed = await cleanDemo(bridge);
          return jsonResult({
            removed,
            message: `Removed ${removed} demo node(s).`,
          });
        }

        const result = await buildDemo(bridge);
        return jsonResult({
          ...result,
          message:
            `Built ${result.nodes} nodes in ${(result.ms / 1000).toFixed(1)}s ` +
            `across ${result.stages.length} steps. None of it counted against a Figma quota.`,
        });
      }),
  );
}
