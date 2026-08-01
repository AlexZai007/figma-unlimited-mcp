#!/usr/bin/env node
/**
 * figma-unlimited-mcp — entry point.
 *
 * Starts two things in one process:
 *   1. an MCP server on stdio, which the AI client talks to;
 *   2. a loopback WebSocket bridge, which the Figma plugin connects to.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { Bridge } from "./bridge.js";
import { log } from "./logger.js";
import { DEFAULT_HOST, DEFAULT_HOSTS, DEFAULT_PORT } from "./protocol.js";
import { resolvePluginManifest, runInstall } from "./install.js";
import { registerAllTools } from "./tools/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(HERE, "..");

interface CliOptions {
  hosts: readonly string[];
  port: number;
  token?: string;
}

function readVersion(): string {
  try {
    const raw = readFileSync(resolve(PACKAGE_ROOT, "package.json"), "utf8");
    return (JSON.parse(raw) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

const VERSION = readVersion();

const HELP = `figma-unlimited-mcp v${VERSION}

  An MCP server that reads and edits FigJam boards through a local Figma
  plugin, so it never touches Figma's REST or Dev Mode call quotas.

Usage
  figma-unlimited-mcp            Run the MCP server (your client does this for you).
  figma-unlimited-mcp install    Set everything up, then tell you the one manual step.

Options
  --port <number>    Bridge port (default ${DEFAULT_PORT}). Must match the plugin manifest.
  --host <address>   Bind one address instead of the loopback defaults
                     (${DEFAULT_HOSTS.join(" and ")}).
  --token <secret>   Require the plugin to present this shared secret.
  --plugin-path      Print the path to the plugin manifest and exit.
  --print            With "install": show the steps without changing anything.
  --version          Print the version and exit.
  --help             Show this message.

Environment
  FIGMA_MCP_PORT       Same as --port.
  FIGMA_MCP_HOST       Same as --host.
  FIGMA_MCP_TOKEN      Same as --token.
  FIGMA_MCP_LOG_LEVEL  debug | info | warn | error (default info).

The server speaks MCP over stdio, so run it from an MCP client rather than by
hand. Health check while it runs: curl http://127.0.0.1:${DEFAULT_PORT}/health
`;

function parseArgs(argv: string[]): CliOptions {
  if (argv[0] === "install") {
    runInstall({
      version: VERSION,
      packageRoot: PACKAGE_ROOT,
      printOnly: argv.includes("--print"),
    });
    process.exit(0);
  }

  const options: CliOptions = {
    hosts: process.env.FIGMA_MCP_HOST ? [process.env.FIGMA_MCP_HOST] : DEFAULT_HOSTS,
    port: Number(process.env.FIGMA_MCP_PORT ?? DEFAULT_PORT),
    ...(process.env.FIGMA_MCP_TOKEN ? { token: process.env.FIGMA_MCP_TOKEN } : {}),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--help":
      case "-h":
        process.stdout.write(HELP);
        process.exit(0);
        break;
      case "--version":
      case "-v":
        process.stdout.write(`${VERSION}\n`);
        process.exit(0);
        break;
      case "--plugin-path":
        // Same path `install` reports, so the two never disagree.
        process.stdout.write(`${resolvePluginManifest(PACKAGE_ROOT).path}\n`);
        process.exit(0);
        break;
      case "--port": {
        const value = Number(argv[++i]);
        if (!Number.isInteger(value) || value < 1 || value > 65_535) {
          fail(`--port expects a number between 1 and 65535, got "${argv[i]}".`);
        }
        options.port = value;
        break;
      }
      case "--host": {
        const value = argv[++i];
        if (!value) fail("--host expects an address.");
        options.hosts = [value];
        break;
      }
      case "--token": {
        const value = argv[++i];
        if (!value) fail("--token expects a secret.");
        options.token = value;
        break;
      }
      default:
        fail(`Unknown option "${arg}". Run with --help.`);
    }
  }

  return options;
}

function fail(message: string): never {
  process.stderr.write(`figma-unlimited-mcp: ${message}\n`);
  process.exit(2);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));

  const bridge = new Bridge({
    hosts: options.hosts,
    port: options.port,
    serverVersion: VERSION,
    ...(options.token ? { token: options.token } : {}),
  });

  try {
    await bridge.start();
  } catch (error) {
    // Do not exit: an MCP client reports a dead server as "connection closed",
    // which tells the user nothing. Stay up and hand them the real reason the
    // first time they call a tool.
    const reason = error instanceof Error ? error.message : String(error);
    log.error(reason);
    bridge.disable(reason);
  }

  const server = new McpServer(
    { name: "figma-unlimited-mcp", version: VERSION },
    {
      instructions:
        "Reads and edits the FigJam board that the user has open in the Figma " +
        "desktop app, via a local plugin. Nothing works until that plugin is " +
        "running: if a tool reports no connection, tell the user to open their " +
        "board and run Plugins -> Development -> Figma Unlimited MCP.\n\n" +
        "Suggested loop: call get_board_info to orient yourself, build content " +
        "(create_diagram for anything with more than a couple of connected " +
        "nodes), then export_image to see what you actually produced, fix any " +
        "overlap, and finish with focus_view so the user is looking at it.",
    },
  );

  registerAllTools(server, bridge);

  const shutdown = async (signal: string) => {
    log.info(`Received ${signal}, shutting down.`);
    await bridge.stop().catch(() => undefined);
    await server.close().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await server.connect(new StdioServerTransport());
  log.info(`MCP server ready (v${VERSION}). Waiting for the Figma plugin.`);
}

main().catch((error) => {
  log.error(`Fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});
