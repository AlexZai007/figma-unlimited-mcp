/**
 * Content for the demo board.
 *
 * Kept apart from the code that builds it so the same material backs both the
 * `create_demo_board` tool and the `npm run demo` script — a demo that drifted
 * between its two entry points would be worse than no demo.
 */

/** Marks everything the demo creates, so it can be found and removed again. */
export const TAG = "\u25c6";

export const ARCHITECTURE = {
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

export const LIFECYCLE = {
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

export const INCIDENT = {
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

export const CATALOG = [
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

export const CONFIG = [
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

export const REVIEW = [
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

export const LEGEND = [
  { text: "Client", shapeType: "ELLIPSE", color: "blue", width: 150, height: 90 },
  { text: "Edge", shapeType: "SHIELD", color: "teal", width: 150, height: 90 },
  { text: "Gateway", shapeType: "HEXAGON", color: "violet", width: 150, height: 90 },
  { text: "Service", color: "white", width: 150, height: 90 },
  { text: "Queue", shapeType: "ENG_QUEUE", color: "orange", width: 150, height: 90 },
  { text: "Store", shapeType: "ENG_DATABASE", color: "green", width: 150, height: 90 },
  { text: "Decision", shapeType: "DIAMOND", color: "yellow", width: 150, height: 90 },
  { text: "Risk", shapeType: "SPEECH_BUBBLE", color: "red", width: 150, height: 90 },
];
