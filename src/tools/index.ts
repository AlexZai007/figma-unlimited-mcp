import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { Bridge } from "../bridge.js";
import { registerCreateTools } from "./create.js";
import { registerDemoTools } from "./demo.js";
import { registerDiagramTools } from "./diagram.js";
import { registerModifyTools } from "./modify.js";
import { registerReadTools } from "./read.js";

/** Registers every tool this server exposes. */
export function registerAllTools(server: McpServer, bridge: Bridge): void {
  registerReadTools(server, bridge);
  registerCreateTools(server, bridge);
  registerDiagramTools(server, bridge);
  registerModifyTools(server, bridge);
  registerDemoTools(server, bridge);
}
