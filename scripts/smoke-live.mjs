#!/usr/bin/env node
/**
 * Live smoke test against a real Figma board.
 *
 * The automated suite mocks Figma, because Figma cannot run in CI. This script
 * covers the other half: it spawns the real server, speaks real MCP over stdio,
 * waits for the real plugin to attach, and exercises every command against a
 * real document.
 *
 *   node scripts/smoke-live.mjs            # read-only
 *   node scripts/smoke-live.mjs --write    # also creates content
 *   node scripts/smoke-live.mjs --clean    # delete what earlier runs left behind
 *
 * With --write, everything is created inside sections whose names start with
 * "Smoke test", and any such sections from a previous run are removed first, so
 * repeated runs do not pile up. Use a scratch board, not one you care about.
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = resolve(ROOT, "dist", "index.js");

const CLEAN = process.argv.includes("--clean");
const WRITE = process.argv.includes("--write");
const SECTION_NAME = "Smoke test — figma-unlimited-mcp";
/** Every section this script creates starts with this, so cleanup can find them. */
const SECTION_PREFIX = "Smoke test";

/* ------------------------------------------------------------------ client */

class McpClient {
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

  request(method, params, timeoutMs = 60_000) {
    const id = this.#nextId++;
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`${method} timed out`)), timeoutMs);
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
    return result;
  }
}

const json = (result) => JSON.parse(result.content.find((c) => c.type === "text").text);

/* -------------------------------------------------------------------- run */

let passed = 0;
let failed = 0;

async function step(label, fn) {
  process.stdout.write(`  ${label} … `);
  try {
    const detail = await fn();
    passed += 1;
    process.stdout.write(`ok${detail ? ` — ${detail}` : ""}\n`);
  } catch (error) {
    failed += 1;
    process.stdout.write(`FAILED\n      ${error.message}\n`);
  }
}

const child = spawn(process.execPath, [ENTRY], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, FIGMA_MCP_LOG_LEVEL: "warn" },
});
child.stderr.on("data", (c) => process.stderr.write(`[server] ${c}`));

/* Killing this script must kill the server it spawned; see demo.mjs. */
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

const client = new McpClient(child);

try {
  await client.request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke-live", version: "1.0.0" },
  });
  client.notify("notifications/initialized", {});

  // Wait for the human to run the plugin.
  process.stdout.write("Waiting for the Figma plugin to connect (Ctrl+C to give up)…\n");
  let board = null;
  for (let attempt = 0; attempt < 600 && !board; attempt += 1) {
    try {
      board = json(await client.call("get_board_info"));
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (!board) throw new Error("The plugin never connected.");

  console.log(`\nConnected: "${board.fileName}" / ${board.pageName} (${board.editorType})`);
  console.log(`${board.nodeCount} nodes on the page`);
  const byType = Object.entries(board.nodeCountsByType ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(([type, count]) => `${type}:${count}`)
    .join(" ");
  if (byType) console.log(byType);
  console.log("");

  if (board.editorType !== "figjam") {
    console.log("⚠️  This is not a FigJam board. Creation will fail.\n");
  }

  /** Removes sections left by an earlier run, so results stay comparable. */
  async function cleanup() {
    const found = json(
      await client.call("find_nodes", { query: SECTION_PREFIX, types: ["SECTION"], limit: 50 }),
    );
    const ids = found.nodes.filter((n) => n.name.startsWith(SECTION_PREFIX)).map((n) => n.id);
    if (ids.length === 0) return 0;
    const result = json(await client.call("delete_nodes", { nodeIds: ids }));
    return result.deleted.length;
  }

  if (CLEAN) {
    const removed = await cleanup();
    console.log(`Removed ${removed} leftover smoke section(s).`);
    if (!WRITE) {
      child.kill("SIGTERM");
      process.exit(0);
    }
  }

  console.log("Reading:");
  await step("list_nodes", async () => {
    const r = json(await client.call("list_nodes", { limit: 5 }));
    return `${r.total} top-level node(s)`;
  });
  await step("find_nodes", async () => {
    const r = json(await client.call("find_nodes", { query: "a", limit: 5 }));
    return `${r.total} match(es)`;
  });
  await step("get_selection", async () => {
    const r = json(await client.call("get_selection"));
    return `${r.nodes.length} selected`;
  });
  await step("export_image", async () => {
    if (board.nodeCount === 0) return "skipped, empty page";
    const r = await client.call("export_image", { scale: 0.3, maxDimension: 600 });
    const image = r.content.find((c) => c.type === "image");
    if (!image) throw new Error("no image came back");
    return `${Math.round(image.data.length / 1024)} KB of PNG`;
  });

  if (!WRITE) {
    console.log("\nRead-only run. Pass --write to exercise the creation tools.");
  } else {
    console.log("\nWriting:");
    const created = [];

    await step("cleanup of earlier runs", async () => {
      const removed = await cleanup();
      return `${removed} old section(s) removed`;
    });

    await step("create_sections", async () => {
      const r = json(
        await client.call("create_sections", {
          items: [{ name: SECTION_NAME, width: 1400, height: 1100 }],
        }),
      );
      created.push(r.created[0].id);
      return r.created[0].id;
    });
    const sectionId = created[0];

    await step("create_stickies", async () => {
      const r = json(
        await client.call("create_stickies", {
          items: [
            { text: "yellow sticky", color: "yellow", parentId: sectionId },
            { text: "green sticky", color: "green", parentId: sectionId },
            { text: "wide one", color: "blue", wide: true, parentId: sectionId },
          ],
        }),
      );
      return `${r.created.length} stickies`;
    });

    await step("create_shapes", async () => {
      const r = json(
        await client.call("create_shapes", {
          items: [
            { text: "square", shapeType: "SQUARE", parentId: sectionId },
            { text: "diamond", shapeType: "DIAMOND", color: "violet", parentId: sectionId },
            { text: "db", shapeType: "ENG_DATABASE", parentId: sectionId },
          ],
        }),
      );
      return `${r.created.length} shapes`;
    });

    await step("create_texts", async () => {
      const r = json(
        await client.call("create_texts", {
          items: [{ text: "Heading text", fontSize: 32, parentId: sectionId }],
        }),
      );
      return r.created[0].id;
    });

    await step("create_tables", async () => {
      const r = json(
        await client.call("create_tables", {
          items: [
            {
              cells: [
                ["Tool", "Status"],
                ["create_tables", "works"],
              ],
              parentId: sectionId,
            },
          ],
        }),
      );
      return r.created[0].id;
    });

    await step("create_code_blocks", async () => {
      const r = json(
        await client.call("create_code_blocks", {
          items: [
            { code: 'const ok = true;\nconsole.log("hi");', language: "TYPESCRIPT", parentId: sectionId },
          ],
        }),
      );
      return r.created[0].id;
    });

    let diagramIds = [];
    await step("create_diagram", async () => {
      const r = json(
        await client.call("create_diagram", {
          nodes: [
            { key: "start", text: "Start", shapeType: "ELLIPSE" },
            { key: "check", text: "Valid?", shapeType: "DIAMOND", color: "yellow" },
            { key: "ok", text: "Accept", color: "green" },
            { key: "no", text: "Reject", color: "red" },
            { key: "end", text: "Done", shapeType: "ELLIPSE" },
          ],
          edges: [
            { from: "start", to: "check" },
            { from: "check", to: "ok", label: "yes" },
            { from: "check", to: "no", label: "no" },
            { from: "ok", to: "end" },
            { from: "no", to: "end" },
          ],
          direction: "right",
          sectionName: "Smoke test — diagram",
        }),
      );
      diagramIds = r.created.map((n) => n.id);
      return `${r.created.length} nodes, ${r.connectors} connectors`;
    });

    await step("create_connectors", async () => {
      if (diagramIds.length < 2) throw new Error("no diagram nodes to connect");
      const r = json(
        await client.call("create_connectors", {
          items: [
            {
              from: diagramIds[0],
              to: diagramIds[diagramIds.length - 1],
              label: "shortcut",
              lineType: "STRAIGHT",
              color: "violet",
            },
          ],
        }),
      );
      if (r.failed?.length) throw new Error(`failed: ${r.failed.join(", ")}`);
      return "1 connector";
    });

    await step("update_nodes", async () => {
      const r = json(
        await client.call("update_nodes", {
          items: [{ nodeId: diagramIds[0], text: "Start!", color: "teal" }],
        }),
      );
      if (r.missing.length) throw new Error(`missing: ${r.missing.join(", ")}`);
      return "recoloured and retitled";
    });

    await step("arrange_nodes", async () => {
      const before = json(await client.call("get_node", { nodeIds: [diagramIds[0]] })).nodes[0];
      await client.call("arrange_nodes", {
        items: [{ nodeId: diagramIds[0], x: before.x, y: before.y - 200 }],
      });
      const after = json(await client.call("get_node", { nodeIds: [diagramIds[0]] })).nodes[0];
      const moved = Math.abs(after.y - (before.y - 200));
      if (moved > 1) throw new Error(`asked for y=${before.y - 200}, got ${after.y}`);
      return "absolute positioning is exact";
    });

    await step("export_image of the diagram", async () => {
      const r = await client.call("export_image", { nodeIds: diagramIds.slice(0, 2), scale: 1 });
      const images = r.content.filter((c) => c.type === "image");
      return `${images.length} image(s)`;
    });

    await step("focus_view", async () => {
      await client.call("focus_view", { nodeIds: diagramIds, select: true });
      return "viewport moved";
    });

    console.log(
      `\nLeft on the board: sections "${SECTION_NAME}" and "Smoke test — diagram".\n` +
        "Delete them by hand, or with delete_nodes.",
    );
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
} catch (error) {
  console.error(`\nAborted: ${error.message}`);
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
}
