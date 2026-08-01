/**
 * `figma-unlimited-mcp install`
 *
 * Does the parts of setup that can be automated, and states plainly the one
 * part that cannot: importing the plugin is a GUI action in the Figma desktop
 * app, and no CLI exists for it.
 *
 * This runs as a one-shot command and exits, so writing to stdout here is safe
 * — unlike the server, where stdout carries MCP traffic.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir, platform } from "node:os";
import { resolve } from "node:path";

const RESET = "\x1b[0m";
const bold = (s: string) => `\x1b[1m${s}${RESET}`;
const dim = (s: string) => `\x1b[2m${s}${RESET}`;
const green = (s: string) => `\x1b[32m${s}${RESET}`;
const yellow = (s: string) => `\x1b[33m${s}${RESET}`;

export interface InstallOptions {
  version: string;
  /** Root of this installation, used to tell a clone from a published package. */
  packageRoot: string;
  /** Only print instructions; change nothing and open nothing. */
  printOnly: boolean;
}

/** Where the plugin is kept so Figma can rely on the path forever. */
const STABLE_HOME = resolve(homedir(), ".figma-unlimited-mcp");

/** True when this copy is a git checkout rather than an installed package. */
function isCheckout(packageRoot: string): boolean {
  return (
    existsSync(resolve(packageRoot, "src")) && existsSync(resolve(packageRoot, ".git"))
  );
}

/**
 * Returns the manifest path to hand to Figma, copying the plugin somewhere
 * permanent first when that is needed.
 *
 * Figma stores the absolute path of an imported plugin and reads it from disk
 * on every run. Pointing it inside npx's cache works exactly until that cache
 * is pruned or the package version changes, at which point the plugin dies with
 * "local file is missing" and the user has no idea why. So an installed package
 * gets copied to a stable location in the home directory; upgrading and
 * re-running `install` refreshes it in place, with nothing to re-import.
 *
 * A git checkout is left alone: contributors want their own build, and want
 * `npm run build:plugin` to take effect without copying anything.
 */
export function resolvePluginManifest(packageRoot: string): {
  path: string;
  copied: boolean;
} {
  const inPackage = resolve(packageRoot, "plugin");
  if (isCheckout(packageRoot)) {
    return { path: resolve(inPackage, "manifest.json"), copied: false };
  }

  const dest = resolve(STABLE_HOME, "plugin");
  mkdirSync(resolve(dest, "dist"), { recursive: true });

  for (const file of ["manifest.json", "dist/code.js", "dist/ui.html"]) {
    copyFileSync(resolve(inPackage, file), resolve(dest, file));
  }

  return { path: resolve(dest, "manifest.json"), copied: true };
}

/**
 * How this copy should be launched.
 *
 * Running the installer from a git checkout and registering `npx
 * figma-unlimited-mcp` points the client at the registry — which may be an old
 * version, or nothing at all. A working copy registers its own build instead.
 */
function launchCommand(packageRoot: string): { command: string; args: string[]; label: string } {
  if (isCheckout(packageRoot)) {
    const entry = resolve(packageRoot, "dist", "index.js");
    return { command: "node", args: [entry], label: `node ${entry}` };
  }
  return {
    command: "npx",
    args: ["-y", "figma-unlimited-mcp"],
    label: "npx -y figma-unlimited-mcp",
  };
}



/** True when a command exists on PATH. */
function has(command: string): boolean {
  return spawnSync(command, ["--version"], { stdio: "ignore" }).status === 0;
}

/** Registers the server with Claude Code, tolerating an existing entry. */
function registerWithClaudeCode(launch: {
  command: string;
  args: string[];
}): "added" | "already" | "failed" {
  try {
    execFileSync(
      "claude",
      ["mcp", "add", "figma-unlimited", "--scope", "user", "--", launch.command, ...launch.args],
      { stdio: "pipe" },
    );
    return "added";
  } catch (error) {
    const output = String((error as { stderr?: Buffer; stdout?: Buffer }).stderr ?? "") +
      String((error as { stdout?: Buffer }).stdout ?? "");
    return /already exists/i.test(output) ? "already" : "failed";
  }
}

export function runInstall(options: InstallOptions): void {
  const { version, packageRoot, printOnly } = options;
  const launch = launchCommand(packageRoot);
  const plugin = resolvePluginManifest(packageRoot);
  const clientConfig = {
    mcpServers: {
      "figma-unlimited": { command: launch.command, args: launch.args },
    },
  };
  const out = (line = "") => process.stdout.write(`${line}\n`);

  out();
  out(bold(`figma-unlimited-mcp v${version} · install`));
  out();

  /* ---------------------------------------------------------- 1. server */

  out(bold("1. Register the MCP server"));
  out();

  if (printOnly) {
    out(dim("   (--print: nothing was changed)"));
  } else if (has("claude")) {
    const result = registerWithClaudeCode(launch);
    if (result === "added") {
      out(`   ${green("✓")} Added to Claude Code as "figma-unlimited".`);
      out(dim(`     ${launch.label}`));
    } else if (result === "already") {
      out(`   ${green("✓")} Already registered with Claude Code.`);
    } else {
      out(`   ${yellow("!")} Could not register automatically. Run this yourself:`);
      out();
      out(dim(`     claude mcp add figma-unlimited -- ${launch.label}`));
    }
  } else {
    out(dim("   Claude Code CLI not found on PATH."));
  }

  out();
  out(dim("   For Claude Desktop, Cursor, VS Code or any other MCP client,"));
  out(dim("   merge this into its MCP config:"));
  out();
  for (const line of JSON.stringify(clientConfig, null, 2).split("\n")) {
    out(dim(`     ${line}`));
  }

  /* ---------------------------------------------------------- 2. plugin */

  out();
  out(bold("2. Import the plugin into Figma"));
  out();
  out(`   ${yellow("This step is manual — Figma has no CLI for it.")}`);
  out();
  out("   In the Figma desktop app (not the browser):");
  out();
  out("     a. Open any FigJam board");
  out("     b. Menu → Plugins → Development → Import plugin from manifest…");
  out(`     c. Choose this file:`);
  out();
  out(`        ${bold(plugin.path)}`);

  if (plugin.copied) {
    out();
    out(dim("   Kept outside the npm cache on purpose: Figma remembers this path"));
    out(dim("   and reads it on every run, so upgrading will not break the plugin."));
  }

  if (!printOnly && platform() === "darwin") {
    try {
      execFileSync("open", ["-R", plugin.path], { stdio: "ignore" });
      out();
      out(dim("   (revealed in Finder for you)"));
    } catch {
      // Finder is a convenience, never a requirement.
    }
  }

  /* ------------------------------------------------------------ 3. run */

  out();
  out(bold("3. Use it"));
  out();
  out("   Run Plugins → Development → Figma Unlimited MCP and leave the window open.");
  out("   Then ask your agent:");
  out();
  out(`     ${bold("use figma-unlimited, run the demo")}`);
  out();
  out(dim("   That builds ~200 nodes in under a second. Ask it to clean up afterwards."));
  out();
}
