/**
 * End-to-end proof that this package really is a working MCP server.
 *
 * Spawns the real binary, speaks real MCP JSON-RPC over stdio, and attaches a
 * fake "plugin" over the real WebSocket bridge. Nothing is mocked except Figma
 * itself — which is the one thing a test cannot run.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { WebSocket } from "ws";

import { PROTOCOL_VERSION } from "../dist/protocol.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = resolve(ROOT, "dist", "index.js");

/* ------------------------------------------------------------------ helpers */

/** Asks the OS for a port nobody is using. */
function freePort() {
  return new Promise((res, rej) => {
    const probe = createServer();
    probe.once("error", rej);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => res(port));
    });
  });
}

/** Minimal MCP client speaking newline-delimited JSON-RPC over stdio. */
class StdioClient {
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
        if (line) this.#dispatch(JSON.parse(line));
      }
    });
  }

  #dispatch(message) {
    const pending = this.#pending.get(message.id);
    if (!pending) return;
    this.#pending.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  }

  request(method, params) {
    const id = this.#nextId++;
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise((resolve_, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 10_000);
      this.#pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve_(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  notify(method, params) {
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }
}

/** A stand-in for the Figma plugin: connects, says hello, answers commands. */
function fakePlugin(port, handlers) {
  const calls = [];
  const socket = new WebSocket(`ws://127.0.0.1:${port}/bridge`);

  const ready = new Promise((resolve_, reject) => {
    socket.on("error", reject);
    socket.on("open", () => {
      socket.send(
        JSON.stringify({
          kind: "hello",
          protocolVersion: PROTOCOL_VERSION,
          pluginVersion: "test",
          context: {
            fileName: "Test Board",
            editorType: "figjam",
            pageId: "0:1",
            pageName: "Page 1",
          },
        }),
      );
    });

    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());

      if (message.kind === "welcome") return resolve_();
      if (message.kind === "reject") return reject(new Error(message.reason));
      if (message.kind === "ping") return socket.send(JSON.stringify({ kind: "pong" }));

      if (message.kind === "command") {
        calls.push(message);
        const handler = handlers[message.command];
        if (!handler) {
          socket.send(
            JSON.stringify({
              kind: "result",
              id: message.id,
              ok: false,
              error: `fake plugin has no handler for ${message.command}`,
            }),
          );
          return;
        }
        const result = typeof handler === "function" ? handler(message.params) : handler;
        socket.send(JSON.stringify({ kind: "result", id: message.id, ok: true, result }));
      }
    });
  });

  return { socket, calls, ready };
}

/** Parses the first text block of a tool result. */
function jsonOf(result) {
  const block = result.content.find((c) => c.type === "text");
  return JSON.parse(block.text);
}

/* -------------------------------------------------------------------- suite */

describe("figma-unlimited-mcp end to end", () => {
  let child;
  let client;
  let port;

  before(async () => {
    port = await freePort();
    child = spawn(process.execPath, [ENTRY, "--port", String(port)], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, FIGMA_MCP_LOG_LEVEL: "error" },
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString().trim();
      if (text) process.stderr.write(`[server] ${text}\n`);
    });

    client = new StdioClient(child);

    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "e2e", version: "1.0.0" },
    });
    assert.equal(init.serverInfo.name, "figma-unlimited-mcp");
    client.notify("notifications/initialized", {});
  });

  after(() => {
    child?.kill("SIGTERM");
  });

  test("advertises every tool over MCP", async () => {
    const { tools } = await client.request("tools/list", {});
    const names = tools.map((tool) => tool.name).sort();

    assert.deepEqual(names, [
      "arrange_nodes",
      "create_code_blocks",
      "create_connectors",
      "create_demo_board",
      "create_diagram",
      "create_sections",
      "create_shapes",
      "create_stickies",
      "create_tables",
      "create_texts",
      "delete_nodes",
      "export_image",
      "find_nodes",
      "focus_view",
      "get_board_info",
      "get_node",
      "get_selection",
      "list_nodes",
      "update_nodes",
    ]);

    for (const tool of tools) {
      assert.ok(tool.description?.length > 20, `${tool.name} has a real description`);
      assert.equal(tool.inputSchema.type, "object", `${tool.name} has a JSON schema`);
    }
  });

  test("reports a clear error when no plugin is attached", async () => {
    const result = await client.request("tools/call", {
      name: "get_board_info",
      arguments: {},
    });

    assert.equal(result.isError, true);
    const text = result.content[0].text;
    assert.match(text, /No Figma plugin is connected/);
    assert.match(text, /Figma Unlimited MCP/, "the message tells the user what to open");
  });

  test("round-trips a read call through the bridge", async () => {
    const plugin = fakePlugin(port, {
      get_board_info: {
        fileName: "Test Board",
        editorType: "figjam",
        pageId: "0:1",
        pageName: "Page 1",
        pluginVersion: "test",
        nodeCount: 3,
        nodeCountsByType: { STICKY: 3 },
        viewport: { x: 0, y: 0, zoom: 1 },
        selection: [],
      },
    });
    await plugin.ready;

    const result = await client.request("tools/call", {
      name: "get_board_info",
      arguments: {},
    });

    const info = jsonOf(result);
    assert.equal(info.fileName, "Test Board");
    assert.equal(info.nodeCount, 3);
    assert.equal(plugin.calls.length, 1);
    assert.equal(plugin.calls[0].command, "get_board_info");

    plugin.socket.close();
  });

  test("lays out a diagram before handing it to the plugin", async () => {
    const plugin = fakePlugin(port, {
      create_diagram: (params) => ({
        created: params.nodes.map((node, index) => ({
          id: `1:${index}`,
          name: node.text,
          type: "SHAPE_WITH_TEXT",
        })),
        connectors: params.edges.length,
        origin: { x: 0, y: 0 },
      }),
    });
    await plugin.ready;

    const result = await client.request("tools/call", {
      name: "create_diagram",
      arguments: {
        nodes: [
          { key: "start", text: "Start" },
          { key: "work", text: "Do the thing" },
          { key: "done", text: "Done" },
          { key: "ghost", text: "Unconnected" },
        ],
        edges: [
          { from: "start", to: "work" },
          { from: "work", to: "done" },
          { from: "start", to: "nowhere" },
        ],
        direction: "right",
      },
    });

    const payload = plugin.calls[0].params;
    const byKey = Object.fromEntries(payload.nodes.map((n) => [n.key, n]));

    assert.ok(byKey.work.x > byKey.start.x, "the second step sits after the first");
    assert.ok(byKey.done.x > byKey.work.x, "the third step sits after the second");
    assert.equal(payload.edges.length, 2, "the edge to an unknown key is dropped");

    const response = jsonOf(result);
    assert.deepEqual(response.skippedEdges, ["start -> nowhere"]);
    assert.equal(response.connectors, 2);

    plugin.socket.close();
  });

  test("rejects duplicate diagram keys before touching Figma", async () => {
    const plugin = fakePlugin(port, { create_diagram: () => ({ created: [], connectors: 0 }) });
    await plugin.ready;

    const result = await client.request("tools/call", {
      name: "create_diagram",
      arguments: {
        nodes: [
          { key: "a", text: "one" },
          { key: "a", text: "two" },
        ],
        edges: [],
      },
    });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Duplicate node keys: a/);
    assert.equal(plugin.calls.length, 0, "nothing was sent to the plugin");

    plugin.socket.close();
  });

  test("validates colours before they reach the plugin", async () => {
    const plugin = fakePlugin(port, { create_stickies: () => ({ created: [] }) });
    await plugin.ready;

    // The SDK validates arguments against the tool schema and reports the
    // failure as a tool error rather than a transport error.
    const result = await client.request("tools/call", {
      name: "create_stickies",
      arguments: { items: [{ text: "hi", color: "chartreuse" }] },
    });

    assert.equal(result.isError, true, "an unknown colour name is refused");
    assert.match(result.content[0].text, /colour|color/i);
    assert.equal(plugin.calls.length, 0, "nothing reached the plugin");

    plugin.socket.close();
  });

  test("surfaces a plugin-side failure as a tool error", async () => {
    const plugin = fakePlugin(port, {});
    await plugin.ready;

    const result = await client.request("tools/call", {
      name: "get_selection",
      arguments: {},
    });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /no handler for get_selection/);

    plugin.socket.close();
  });
});
