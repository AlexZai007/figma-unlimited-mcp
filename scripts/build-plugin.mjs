#!/usr/bin/env node
/**
 * Builds the Figma plugin bundle.
 *
 * `code.ts` runs in Figma's sandbox, which has no module loader — esbuild
 * flattens it into a single IIFE. `ui.html` is a self-contained page (inline
 * JS, no imports) and is copied verbatim.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const PLUGIN = resolve(ROOT, "plugin");
const OUT = resolve(PLUGIN, "dist");

const version = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).version;

// The UI is copied as text, so it cannot import from protocol.ts. Read the two
// constants it needs straight out of the source instead of duplicating them.
const protocolSource = readFileSync(resolve(ROOT, "src", "protocol.ts"), "utf8");
const constant = (name) => {
  const match = protocolSource.match(new RegExp(`export const ${name} = (\\d+)`));
  if (!match) throw new Error(`Could not read ${name} from src/protocol.ts`);
  return match[1];
};
const protocolVersion = constant("PROTOCOL_VERSION");
const bridgePort = constant("DEFAULT_PORT");

// Two manifest mistakes are worth catching here, because both fail at plugin
// load time or — worse — silently, long after the build looked fine.
const manifest = JSON.parse(readFileSync(resolve(PLUGIN, "manifest.json"), "utf8"));
const allowed = [
  ...(manifest.networkAccess?.allowedDomains ?? []),
  ...(manifest.networkAccess?.devAllowedDomains ?? []),
];

// 1. An allowlist that disagrees with the server port: Figma blocks the
//    connection without saying anything and the plugin just never connects.
if (!allowed.some((domain) => domain.endsWith(`:${bridgePort}`))) {
  throw new Error(
    `plugin/manifest.json does not allow port ${bridgePort}, which is ` +
      `DEFAULT_PORT in src/protocol.ts. Update networkAccess.allowedDomains.`,
  );
}

// 2. An IP literal: Figma's manifest validator rejects these outright with
//    "must be a valid URL" and refuses to load the plugin at all. Only the
//    hostname form is accepted, so the bridge listens on both loopback families.
const ipLiteral = allowed.find((domain) => /\/\/\d{1,3}(\.\d{1,3}){3}(:|$)/.test(domain));
if (ipLiteral) {
  throw new Error(
    `plugin/manifest.json contains "${ipLiteral}". Figma rejects IP literals in ` +
      `networkAccess ("must be a valid URL") — use ws://localhost:${bridgePort} instead.`,
  );
}

mkdirSync(OUT, { recursive: true });

await build({
  entryPoints: [resolve(PLUGIN, "src", "code.ts")],
  bundle: true,
  format: "iife",
  target: "es2017",
  platform: "browser",
  outfile: resolve(OUT, "code.js"),
  legalComments: "none",
  define: {
    __PLUGIN_VERSION__: JSON.stringify(version),
  },
  logLevel: "warning",
});

// The UI is plain HTML with an inline script; substitute the build-time
// constants it cannot import.
const uiSource = readFileSync(resolve(PLUGIN, "src", "ui.html"), "utf8");
writeFileSync(
  resolve(OUT, "ui.html"),
  uiSource
    .replaceAll("__PLUGIN_VERSION__", version)
    .replaceAll("__PROTOCOL_VERSION__", protocolVersion)
    .replaceAll("__BRIDGE_PORT__", bridgePort),
);

// The UI's one irreplaceable job is handing commands down to the sandbox. Lose
// that line and everything still looks healthy — the socket connects, the panel
// says "Connected" — while every command silently never gets an answer. Cheap
// static checks, but they catch exactly the regression that shipped once.
const builtUi = readFileSync(resolve(OUT, "ui.html"), "utf8");
const scriptStart = builtUi.indexOf("<script>");
const styleEnd = builtUi.indexOf("</style>");

if (!builtUi.includes('type: "invoke"')) {
  throw new Error(
    "plugin/src/ui.html never relays commands to the sandbox: no `type: \"invoke\"` " +
      "message found. Commands would connect and then hang forever.",
  );
}
if (builtUi.indexOf("function toSandbox") < Math.max(scriptStart, styleEnd)) {
  throw new Error(
    "toSandbox() is defined outside the <script> block in plugin/src/ui.html, " +
      "so it will be undefined at runtime.",
  );
}

process.stderr.write(`built plugin v${version} -> ${OUT}\n`);
