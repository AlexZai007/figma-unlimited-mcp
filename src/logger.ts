/**
 * stderr-only logger.
 *
 * The MCP stdio transport owns stdout: a single stray `console.log` corrupts
 * the JSON-RPC stream and the client drops the connection. Everything
 * diagnostic goes to stderr instead.
 */

type Level = "debug" | "info" | "warn" | "error";

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function currentLevel(): Level {
  const raw = (process.env.FIGMA_MCP_LOG_LEVEL ?? "info").toLowerCase();
  return raw in ORDER ? (raw as Level) : "info";
}

function emit(level: Level, message: string): void {
  if (ORDER[level] < ORDER[currentLevel()]) return;
  const stamp = new Date().toISOString();
  process.stderr.write(`${stamp} ${level.toUpperCase().padEnd(5)} ${message}\n`);
}

export const log = {
  debug: (message: string) => emit("debug", message),
  info: (message: string) => emit("info", message),
  warn: (message: string) => emit("warn", message),
  error: (message: string) => emit("error", message),
};
