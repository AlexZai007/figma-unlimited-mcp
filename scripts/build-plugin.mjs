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

// A manifest that allows a different port than the server defaults to is the
// single most confusing failure mode in this project. Catch it at build time.
const manifest = JSON.parse(readFileSync(resolve(PLUGIN, "manifest.json"), "utf8"));
const allowed = [
  ...(manifest.networkAccess?.allowedDomains ?? []),
  ...(manifest.networkAccess?.devAllowedDomains ?? []),
];
if (!allowed.some((domain) => domain.endsWith(`:${bridgePort}`))) {
  throw new Error(
    `plugin/manifest.json does not allow port ${bridgePort}, which is ` +
      `DEFAULT_PORT in src/protocol.ts. Update networkAccess.allowedDomains.`,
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

process.stderr.write(`built plugin v${version} -> ${OUT}\n`);
