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
import { existsSync } from "node:fs";
import { platform } from "node:os";
import { resolve } from "node:path";

const RESET = "\x1b[0m";
const bold = (s: string) => `\x1b[1m${s}${RESET}`;
const dim = (s: string) => `\x1b[2m${s}${RESET}`;
const green = (s: string) => `\x1b[32m${s}${RESET}`;
const yellow = (s: string) => `\x1b[33m${s}${RESET}`;

export interface InstallOptions {
  manifestPath: string;
  version: string;
  /** Root of this installation, used to tell a clone from a published package. */
  packageRoot: string;
  /** Only print instructions; change nothing and open nothing. */
  printOnly: boolean;
}

/**
 * How this copy should be launched.
 *
 * Running the installer from a git checkout and registering `npx
 * figma-unlimited-mcp` points the client at the registry — which may be an old
 * version, or nothing at all. A working copy registers its own build instead.
 */
function launchCommand(packageRoot: string): { command: string; args: string[]; label: string } {
  const isCheckout = existsSync(resolve(packageRoot, "src")) &&
    existsSync(resolve(packageRoot, ".git"));

  if (isCheckout) {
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
  const { manifestPath, version, packageRoot, printOnly } = options;
  const launch = launchCommand(packageRoot);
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
  out(`        ${bold(manifestPath)}`);

  if (!printOnly && platform() === "darwin") {
    try {
      execFileSync("open", ["-R", manifestPath], { stdio: "ignore" });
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
