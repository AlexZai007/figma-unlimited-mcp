#!/usr/bin/env node
/**
 * The demo: build a whole architecture review board in one command.
 *
 *   npm run demo             # build it
 *   npm run demo -- --clean  # remove everything it made
 *   npm run demo -- --slow   # pause between steps, for screen recording
 *
 * Around 200 nodes across six panels, in a handful of seconds. Open a blank
 * FigJam board, run the plugin, then run this and watch.
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = resolve(ROOT, "dist", "index.js");

const CLEAN = process.argv.includes("--clean");
const SLOW = process.argv.includes("--slow");
const SLOW_MS = 700;

/** Every section is prefixed with this so --clean can find them all. */
const TAG = "◆";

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

    // Most tools answer with JSON, but a few (focus_view) answer with a plain
    // sentence. Hand back whatever came, parsed when it parses.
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

let nodesMade = 0;
let step = 0;

async function stage(label, fn) {
  step += 1;
  const started = Date.now();
  process.stdout.write(`  ${dim(String(step).padStart(2, "0"))}  ${label.padEnd(34)}`);
  const made = (await fn()) ?? 0;
  nodesMade += made;
  const ms = Date.now() - started;
  process.stdout.write(`${green("ok")}  ${dim(`${String(made).padStart(3)} nodes`)}  ${dim(`${ms}ms`)}\n`);
  if (SLOW) await new Promise((r) => setTimeout(r, SLOW_MS));
}

/* ------------------------------------------------------------------- data */

const ARCHITECTURE = {
  nodes: [
    { key: "web", text: "Web app", shapeType: "ELLIPSE", color: "blue" },
    { key: "ios", text: "iOS", shapeType: "ELLIPSE", color: "blue" },
    { key: "android", text: "Android", shapeType: "ELLIPSE", color: "blue" },
    { key: "cli", text: "CLI / SDK", shapeType: "ELLIPSE", color: "blue" },

    { key: "cdn", text: "CDN\nedge cache", color: "teal" },
    { key: "waf", text: "WAF", shapeType: "SHIELD", color: "teal" },
    { key: "lb", text: "Load balancer", color: "teal" },

    { key: "gw", text: "API gateway", shapeType: "HEXAGON", color: "violet" },
    { key: "authn", text: "AuthN\nOIDC", color: "violet" },
    { key: "authz", text: "AuthZ\npolicy engine", color: "violet" },
    { key: "quota", text: "Rate limiter", color: "violet" },

    { key: "ingest", text: "Ingest API" },
    { key: "query", text: "Query API" },
    { key: "billing", text: "Billing" },
    { key: "notify", text: "Notifier" },
    { key: "search", text: "Search" },

    { key: "bus", text: "Kafka\nevents", shapeType: "ENG_QUEUE", color: "orange" },
    { key: "stream", text: "Stream\nprocessor", shapeType: "PREDEFINED_PROCESS", color: "orange" },
    { key: "dlq", text: "Dead letter", shapeType: "ENG_QUEUE", color: "red" },

    { key: "olap", text: "ClickHouse", shapeType: "ENG_DATABASE", color: "green" },
    { key: "oltp", text: "Postgres", shapeType: "ENG_DATABASE", color: "green" },
    { key: "cache", text: "Redis", shapeType: "ENG_DATABASE", color: "green" },
    { key: "blob", text: "S3\ncold storage", shapeType: "ENG_FILE", color: "green" },

    { key: "dash", text: "Dashboards", shapeType: "DOCUMENT_MULTIPLE" },
    { key: "alerts", text: "Alerting", shapeType: "SPEECH_BUBBLE", color: "red" },
    { key: "export", text: "Exports", shapeType: "DOCUMENT_SINGLE" },
  ],
  edges: [
    { from: "web", to: "cdn" },
    { from: "ios", to: "cdn" },
    { from: "android", to: "cdn" },
    { from: "cli", to: "waf" },
    { from: "cdn", to: "waf" },
    { from: "waf", to: "lb" },
    { from: "lb", to: "gw" },
    { from: "gw", to: "authn", label: "token" },
    { from: "authn", to: "authz" },
    { from: "authz", to: "quota" },
    { from: "quota", to: "ingest" },
    { from: "quota", to: "query" },
    { from: "quota", to: "billing" },
    { from: "quota", to: "search" },
    { from: "ingest", to: "bus", label: "produce" },
    { from: "bus", to: "stream", label: "consume" },
    { from: "bus", to: "dlq", label: "retry ×3", color: "red" },
    { from: "stream", to: "olap", label: "batch insert" },
    { from: "stream", to: "notify" },
    { from: "query", to: "cache", label: "hot" },
    { from: "query", to: "olap", label: "cold" },
    { from: "search", to: "olap" },
    { from: "billing", to: "oltp" },
    { from: "notify", to: "oltp" },
    { from: "olap", to: "blob", label: "tier after 90d" },
    { from: "olap", to: "dash" },
    { from: "olap", to: "export" },
    { from: "stream", to: "alerts", label: "threshold", color: "red" },
    { from: "cache", to: "dash" },
    { from: "oltp", to: "export" },
  ],
};

const LIFECYCLE = {
  nodes: [
    { key: "in", text: "Request", shapeType: "ELLIPSE", color: "blue" },
    { key: "tls", text: "TLS terminate" },
    { key: "valid", text: "Schema valid?", shapeType: "DIAMOND", color: "yellow" },
    { key: "reject", text: "400 Bad Request", color: "red" },
    { key: "auth", text: "Verify token" },
    { key: "expired", text: "Expired?", shapeType: "DIAMOND", color: "yellow" },
    { key: "refresh", text: "401 + refresh", color: "orange" },
    { key: "limit", text: "Under quota?", shapeType: "DIAMOND", color: "yellow" },
    { key: "throttle", text: "429 Throttled", color: "red" },
    { key: "route", text: "Route to service" },
    { key: "hit", text: "Cache hit?", shapeType: "DIAMOND", color: "yellow" },
    { key: "cached", text: "Serve cached", color: "green" },
    { key: "engine", text: "Query engine" },
    { key: "fanout", text: "Shard fan-out" },
    { key: "merge", text: "Merge + rank" },
    { key: "out", text: "200 OK", shapeType: "ELLIPSE", color: "green" },
  ],
  edges: [
    { from: "in", to: "tls" },
    { from: "tls", to: "valid" },
    { from: "valid", to: "reject", label: "no", color: "red" },
    { from: "valid", to: "auth", label: "yes" },
    { from: "auth", to: "expired" },
    { from: "expired", to: "refresh", label: "yes", color: "orange" },
    { from: "expired", to: "limit", label: "no" },
    { from: "limit", to: "throttle", label: "no", color: "red" },
    { from: "limit", to: "route", label: "yes" },
    { from: "route", to: "hit" },
    { from: "hit", to: "cached", label: "yes" },
    { from: "hit", to: "engine", label: "no" },
    { from: "engine", to: "fanout" },
    { from: "fanout", to: "merge" },
    { from: "merge", to: "out" },
    { from: "cached", to: "out" },
  ],
};

const INCIDENT = {
  nodes: [
    { key: "fire", text: "Alert fires", shapeType: "SPEECH_BUBBLE", color: "red" },
    { key: "page", text: "Page on-call" },
    { key: "ack", text: "Acked in 5m?", shapeType: "DIAMOND", color: "yellow" },
    { key: "escalate", text: "Escalate to lead", color: "orange" },
    { key: "triage", text: "Triage" },
    { key: "sev", text: "Sev 1?", shapeType: "DIAMOND", color: "yellow" },
    { key: "war", text: "Open war room", color: "red" },
    { key: "mitigate", text: "Mitigate" },
    { key: "rollback", text: "Rollback?", shapeType: "DIAMOND", color: "yellow" },
    { key: "deploy", text: "Ship revert", color: "violet" },
    { key: "verify", text: "Verify metrics" },
    { key: "post", text: "Postmortem", shapeType: "DOCUMENT_SINGLE", color: "green" },
  ],
  edges: [
    { from: "fire", to: "page" },
    { from: "page", to: "ack" },
    { from: "ack", to: "escalate", label: "no", color: "orange" },
    { from: "ack", to: "triage", label: "yes" },
    { from: "escalate", to: "triage" },
    { from: "triage", to: "sev" },
    { from: "sev", to: "war", label: "yes", color: "red" },
    { from: "sev", to: "mitigate", label: "no" },
    { from: "war", to: "mitigate" },
    { from: "mitigate", to: "rollback" },
    { from: "rollback", to: "deploy", label: "yes" },
    { from: "rollback", to: "verify", label: "no" },
    { from: "deploy", to: "verify" },
    { from: "verify", to: "post" },
  ],
};

const CATALOG = [
  ["Service", "Owner", "SLO", "p99"],
  ["api-gateway", "platform", "99.95%", "42 ms"],
  ["ingest", "data", "99.90%", "88 ms"],
  ["query", "data", "99.90%", "310 ms"],
  ["search", "discovery", "99.50%", "190 ms"],
  ["billing", "revenue", "99.99%", "65 ms"],
  ["notifier", "growth", "99.00%", "1.2 s"],
  ["stream-processor", "data", "99.90%", "—"],
  ["authn", "security", "99.99%", "28 ms"],
  ["authz", "security", "99.99%", "9 ms"],
  ["exports", "data", "99.00%", "4.8 s"],
];

const CONFIG = [
  {
    language: "JSON",
    code: [
      '{',
      '  "ingest": {',
      '    "batch_size": 5000,',
      '    "flush_interval_ms": 250,',
      '    "compression": "zstd",',
      '    "dlq": { "after_attempts": 3, "topic": "events.dlq" }',
      '  }',
      '}',
    ].join("\n"),
  },
  {
    language: "SQL",
    code: [
      "CREATE MATERIALIZED VIEW events_5m",
      "ENGINE = AggregatingMergeTree",
      "ORDER BY (tenant_id, bucket)",
      "AS SELECT",
      "  tenant_id,",
      "  toStartOfFiveMinute(ts) AS bucket,",
      "  countState()          AS hits",
      "FROM events GROUP BY tenant_id, bucket;",
    ].join("\n"),
  },
  {
    language: "TYPESCRIPT",
    code: [
      "export const limits = {",
      "  free:  { rps:  10, burst:  50 },",
      "  pro:   { rps: 200, burst: 1_000 },",
      "  scale: { rps: 2_000, burst: 10_000 },",
      "} satisfies Record<Plan, Limit>;",
    ].join("\n"),
  },
];

const REVIEW = [
  { text: "Kafka has no cross-region replica.\nOne AZ outage loses in-flight events.", color: "red" },
  { text: "DLQ is never drained.\nWho owns it?", color: "red" },
  { text: "Query API talks to ClickHouse\ndirectly — no circuit breaker.", color: "red" },
  { text: "Rate limiter state is in Redis\nwithout persistence.", color: "orange" },
  { text: "S3 tiering at 90d is a guess.\nMeasure actual access first.", color: "orange" },
  { text: "authz p99 of 9 ms is suspiciously\ngood. Is it cached?", color: "orange" },
  { text: "Exports at 4.8 s p99 will time out\nbehind the 5 s gateway limit.", color: "orange" },
  { text: "No backpressure from stream\nprocessor to ingest.", color: "yellow" },
  { text: "Billing writes to Postgres\nsynchronously in the request path.", color: "yellow" },
  { text: "Search and query both scan the\nsame table. Merge them?", color: "yellow" },
  { text: "CDN cache keys include the auth\nheader — near-zero hit rate.", color: "yellow" },
  { text: "Postmortems are written but\nnever revisited.", color: "yellow" },
  { text: "Nice: schema validation before\nauth. Cheap rejects first.", color: "green" },
  { text: "Nice: separate AuthN and AuthZ.\nEasy to swap the policy engine.", color: "green" },
  { text: "Nice: materialised views keep\nthe query path flat.", color: "green" },
  { text: "Nice: 5 m ack window with\nautomatic escalation.", color: "green" },
  { text: "Next: load test the shard\nfan-out at 10× traffic.", color: "blue" },
  { text: "Next: add a synthetic probe\nper region.", color: "blue" },
];

const LEGEND = [
  { text: "Client", shapeType: "ELLIPSE", color: "blue", width: 150, height: 90 },
  { text: "Edge", shapeType: "SHIELD", color: "teal", width: 150, height: 90 },
  { text: "Gateway", shapeType: "HEXAGON", color: "violet", width: 150, height: 90 },
  { text: "Service", color: "white", width: 150, height: 90 },
  { text: "Queue", shapeType: "ENG_QUEUE", color: "orange", width: 150, height: 90 },
  { text: "Store", shapeType: "ENG_DATABASE", color: "green", width: 150, height: 90 },
  { text: "Decision", shapeType: "DIAMOND", color: "yellow", width: 150, height: 90 },
  { text: "Risk", shapeType: "SPEECH_BUBBLE", color: "red", width: 150, height: 90 },
];

/* -------------------------------------------------------------------- run */

const child = spawn(process.execPath, [ENTRY], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, FIGMA_MCP_LOG_LEVEL: "error" },
});
child.stderr.on("data", (c) => process.stderr.write(`[server] ${c}`));

/*
  Killing this script must kill the server it spawned. Without this, a Ctrl+C
  mid-run orphans the bridge, it keeps holding port 3055, and every later run
  dies with EADDRINUSE — which is a miserable thing to discover halfway through
  a screen recording.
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
let buildStartedAt = 0;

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
      // connected" and "plugin connected but not answering" need different fixes.
      if (error.message !== lastError) {
        lastError = error.message;
        process.stdout.write(`\n  ${dim(lastError.split(".")[0])}\n  ${dim("still waiting… ")}`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (!board) throw new Error(`gave up waiting for the plugin. Last error: ${lastError}`);
  console.log(`${green("connected")} ${dim(`· ${board.fileName} / ${board.pageName}`)}\n`);
  buildStartedAt = Date.now();

  /* ------------------------------------------------------------- cleanup */

  const wipe = async () => {
    const found = await mcp.call("find_nodes", { query: TAG, limit: 200 });
    const ids = found.nodes
      .filter((n) => n.name.includes(TAG) || (n.text ?? "").includes(TAG))
      .map((n) => n.id);
    if (ids.length === 0) return 0;
    const gone = await mcp.call("delete_nodes", { nodeIds: ids });
    return gone.deleted.length;
  };

  if (CLEAN) {
    const removed = await wipe();
    console.log(`  removed ${removed} top-level node(s).\n`);
    child.kill("SIGTERM");
    process.exit(0);
  }

  await stage("clearing previous run", async () => {
    await wipe();
    return 0;
  });

  /* -------------------------------------------------------------- build */

  const GAP = 220;
  let architecture;
  let lifecycle;
  let incident;

  await stage("title", async () => {
    const result = await mcp.call("create_texts", {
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

  await stage("system architecture", async () => {
    architecture = await mcp.call("create_diagram", {
      ...ARCHITECTURE,
      direction: "right",
      gapMain: 190,
      gapCross: 60,
      x: 0,
      y: 0,
      sectionName: `${TAG} 01 · SYSTEM ARCHITECTURE`,
    });
    return architecture.created.length + architecture.connectors;
  });

  const rowTwoY = architecture.layoutBounds.height + GAP * 2;
  // The third column stacks two panels; the row must clear the taller side.

  await stage("request lifecycle", async () => {
    lifecycle = await mcp.call("create_diagram", {
      ...LIFECYCLE,
      direction: "down",
      gapMain: 110,
      gapCross: 70,
      x: 0,
      y: rowTwoY,
      sectionName: `${TAG} 02 · REQUEST LIFECYCLE`,
    });
    return lifecycle.created.length + lifecycle.connectors;
  });

  await stage("incident response", async () => {
    incident = await mcp.call("create_diagram", {
      ...INCIDENT,
      direction: "down",
      gapMain: 110,
      gapCross: 70,
      x: 1500,
      y: rowTwoY,
      sectionName: `${TAG} 03 · INCIDENT RESPONSE`,
    });
    return incident.created.length + incident.connectors;
  });

  const colThreeX = 3000;
  let catalogSection;
  let configSection;

  await stage("service catalog", async () => {
    const sections = await mcp.call("create_sections", {
      items: [
        {
          name: `${TAG} 04 · SERVICE CATALOG`,
          width: 1100,
          height: 820,
          x: colThreeX,
          y: rowTwoY,
        },
      ],
    });
    catalogSection = sections.created[0].id;
    const table = await mcp.call("create_tables", {
      items: [{ cells: CATALOG, parentId: catalogSection }],
    });
    return sections.created.length + table.created.length + CATALOG.length * CATALOG[0].length;
  });

  await stage("config snippets", async () => {
    const sections = await mcp.call("create_sections", {
      items: [
        {
          name: `${TAG} 05 · CONFIG`,
          width: 1100,
          height: 900,
          x: colThreeX,
          y: rowTwoY + 900,
        },
      ],
    });
    configSection = sections.created[0].id;
    const blocks = await mcp.call("create_code_blocks", {
      items: CONFIG.map((c) => ({ ...c, parentId: configSection })),
    });
    return sections.created.length + blocks.created.length;
  });

  const rowThreeY =
    rowTwoY +
    Math.max(
      lifecycle.layoutBounds.height,
      incident.layoutBounds.height,
      1800, // the catalog and config panels stacked in column three
    ) +
    GAP;

  await stage("review notes", async () => {
    const sections = await mcp.call("create_sections", {
      items: [
        {
          name: `${TAG} 06 · REVIEW — ${REVIEW.length} findings`,
          width: 2500,
          height: 1150,
          x: 0,
          y: rowThreeY,
        },
      ],
    });
    const parentId = sections.created[0].id;
    const stickies = await mcp.call("create_stickies", {
      items: REVIEW.map((s) => ({ ...s, parentId })),
    });
    return sections.created.length + stickies.created.length;
  });

  await stage("legend", async () => {
    const sections = await mcp.call("create_sections", {
      items: [
        {
          name: `${TAG} LEGEND`,
          width: 1100,
          height: 420,
          x: colThreeX,
          y: rowThreeY,
        },
      ],
    });
    const parentId = sections.created[0].id;
    const shapes = await mcp.call("create_shapes", {
      items: LEGEND.map((s) => ({ ...s, parentId })),
    });
    return sections.created.length + shapes.created.length;
  });

  await stage("feedback loops", async () => {
    // The diagrams return their nodes in the order they were sent, so the
    // input index is enough to find one again.
    const arch = (key) => architecture.created[ARCHITECTURE.nodes.findIndex((n) => n.key === key)].id;

    // Backward edges a layered layout cannot express: the DAG flows one way,
    // these loop back.
    const result = await mcp.call("create_connectors", {
      items: [
        { from: arch("dlq"), to: arch("ingest"), label: "replay", color: "orange" },
        { from: arch("blob"), to: arch("query"), label: "backfill", color: "teal" },
      ],
    });
    return result.created.length;
  });

  await stage("framing the shot", async () => {
    await mcp.call("focus_view", {});
    return 0;
  });

  const elapsed = ((Date.now() - buildStartedAt) / 1000).toFixed(1);
  console.log(
    `\n  ${bold(`${nodesMade} nodes`)} in ${bold(`${elapsed}s`)} ` +
      dim(`· ${step} steps · none of it counted against a Figma quota`),
  );
  console.log(dim(`  undo it with:  npm run demo -- --clean\n`));
} catch (error) {
  console.error(`\n  failed: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
}
