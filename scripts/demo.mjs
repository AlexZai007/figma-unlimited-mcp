#!/usr/bin/env node
/**
 * Runs the demo from a terminal.
 *
 *   npm run demo             # build it
 *   npm run demo -- --clean  # remove everything it made
 *
 * This is a thin wrapper: it spawns a server, waits for the plugin, and calls
 * the `create_demo_board` tool. All the work lives in the server, so an agent
 * that already owns the bridge can do the same thing by calling that one tool —
 * no second server, no fight over the port.
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = resolve(ROOT, "dist", "index.js");
const CLEAN = process.argv.includes("--clean");

/* ----------------------------------------------------------------- client */

class Mcp {
  #child;
  #buffer = "";
  #pending = new Map();
  #nextId = 1;

  constructor(child) {
    this.#child = child;
    child.stdout.on("data", (chunk) => {
      this.#buffer += chunk.toString();
      let index;
      while ((index = this.#buffer.indexOf("\n")) >= 0) {
        const line = this.#buffer.slice(0, index).trim();
        this.#buffer = this.#buffer.slice(index + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        const pending = this.#pending.get(message.id);
        if (!pending) continue;
        this.#pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      }
    });
  }

  request(method, params) {
    const id = this.#nextId++;
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`${method} timed out`)), 120_000);
      this.#pending.set(id, {
        resolve: (v) => (clearTimeout(timer), res(v)),
        reject: (e) => (clearTimeout(timer), rej(e)),
      });
    });
  }

  notify(method, params) {
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async call(name, args = {}) {
    const result = await this.request("tools/call", { name, arguments: args });
    if (result.isError) throw new Error(result.content[0].text);
    const text = result.content.find((c) => c.type === "text");
    if (!text) return {};
    try {
      return JSON.parse(text.text);
    } catch {
      return { message: text.text };
    }
  }
}

/* ------------------------------------------------------------------ chrome */

const dim = (s) => `\x1b[2m${s}\x1b[0m`;
const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;

/* -------------------------------------------------------------------- run */

const child = spawn(process.execPath, [ENTRY], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, FIGMA_MCP_LOG_LEVEL: "error" },
});
child.stderr.on("data", (c) => process.stderr.write(`[server] ${c}`));

/*
  Killing this script must kill the server it spawned. Without this, a Ctrl+C
  mid-run orphans the bridge, it keeps holding the port, and every later run
  dies with EADDRINUSE — a miserable thing to discover mid-recording.
*/
const stopServer = () => {
  try {
    child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
};
process.on("exit", stopServer);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    stopServer();
    process.exit(130);
  });
}

const mcp = new Mcp(child);

try {
  await mcp.request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "demo", version: "1.0.0" },
  });
  mcp.notify("notifications/initialized", {});

  console.log(`\n${bold("figma-unlimited-mcp")} ${dim("· demo")}\n`);
  process.stdout.write(dim("  waiting for the Figma plugin… "));

  let board = null;
  let lastError = "";
  for (let attempt = 0; attempt < 90 && !board; attempt += 1) {
    try {
      board = await mcp.call("get_board_info");
    } catch (error) {
      // Say what is actually wrong rather than spinning silently: "no plugin
      // connected" and "connected but not answering" need different fixes.
      if (error.message !== lastError) {
        lastError = error.message;
        process.stdout.write(`\n  ${dim(lastError.split(".")[0])}\n  ${dim("still waiting… ")}`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (!board) throw new Error(`gave up waiting for the plugin. Last error: ${lastError}`);
  console.log(`${green("connected")} ${dim(`· ${board.fileName} / ${board.pageName}`)}\n`);

  if (CLEAN) {
    const result = await mcp.call("create_demo_board", { mode: "clean" });
    console.log(`  ${result.message}\n`);
  } else {
    const result = await mcp.call("create_demo_board", { mode: "build" });

    for (const stage of result.stages) {
      console.log(
        `  ${dim(String(stage.step).padStart(2, "0"))}  ${stage.label.padEnd(34)}` +
          `${green("ok")}  ${dim(`${String(stage.nodes).padStart(3)} nodes`)}  ${dim(`${stage.ms}ms`)}`,
      );
    }

    console.log(
      `\n  ${bold(`${result.nodes} nodes`)} in ${bold(`${(result.ms / 1000).toFixed(1)}s`)} ` +
        dim(`· ${result.stages.length} steps · none of it counted against a Figma quota`),
    );
    console.log(dim(`  undo it with:  npm run demo -- --clean\n`));
  }
} catch (error) {
  console.error(`\n  failed: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  stopServer();
}
