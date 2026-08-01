/**
 * The bridge: a loopback WebSocket server that the Figma plugin connects to.
 *
 * Exactly one plugin window is served at a time. When a second window connects
 * it takes over and the previous one is closed with an explanation — this keeps
 * "which board am I editing?" unambiguous for the agent.
 */

import { createServer, type IncomingMessage, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";

import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  PROTOCOL_VERSION,
  type BoardContext,
  type CommandMessage,
  type PluginMessage,
  type ServerMessage,
} from "./protocol.js";
import { log } from "./logger.js";

/** Raised when a command cannot be delivered or fails inside Figma. */
export class BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BridgeError";
  }
}

export interface BridgeOptions {
  /** Loopback addresses to bind. Binding fails only if none of them work. */
  hosts: readonly string[];
  port: number;
  /** Optional shared secret the plugin must present in its `hello`. */
  token?: string;
  /** Server version string, reported to the plugin and to `/health`. */
  serverVersion: string;
  /** Per-command timeout. */
  commandTimeoutMs?: number;
}

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  command: string;
}

interface Connection {
  socket: WebSocket;
  context: BoardContext;
  pluginVersion: string;
  connectedAt: number;
}

/**
 * Owns the WebSocket server and exposes a single promise-based `invoke` used by
 * every MCP tool.
 */
export class Bridge {
  readonly #options: Required<Omit<BridgeOptions, "token">> & { token?: string };
  readonly #pending = new Map<string, PendingCommand>();

  #http: Server[] = [];
  /** Set when the bridge could not bind; every invoke reports it. */
  #unavailable: string | null = null;
  #wss: WebSocketServer | null = null;
  #connection: Connection | null = null;
  #heartbeat: NodeJS.Timeout | null = null;

  constructor(options: BridgeOptions) {
    this.#options = {
      commandTimeoutMs: DEFAULT_COMMAND_TIMEOUT_MS,
      ...options,
    };
  }

  /**
   * Records that the bridge is not usable, without taking the process down.
   *
   * A server that exits because a port is busy shows up in an MCP client as an
   * opaque "connection closed". Staying up and failing every tool with the real
   * reason is far more useful: the agent can read it and tell the user.
   */
  disable(reason: string): void {
    this.#unavailable = reason;
  }

  /** True when a plugin window is currently attached. */
  get connected(): boolean {
    return this.#connection !== null;
  }

  /** Context of the attached board, or `null` when nothing is attached. */
  get context(): BoardContext | null {
    return this.#connection?.context ?? null;
  }

  /**
   * Starts listening on every configured loopback address.
   *
   * One `WebSocketServer` is shared across the listeners in `noServer` mode, so
   * a plugin reaching us over IPv4 or IPv6 lands in the same connection slot.
   */
  async start(): Promise<void> {
    const wss = new WebSocketServer({ noServer: true });
    wss.on("connection", (socket) => this.#handleConnection(socket));
    wss.on("error", (error) => log.error(`WebSocket server error: ${error.message}`));

    const bound: string[] = [];
    const failures: string[] = [];

    for (const host of this.#options.hosts) {
      const http = createServer((req, res) => this.#handleHttp(req, res));
      http.on("upgrade", (req, socket, head) => {
        if (!req.url || new URL(req.url, "http://localhost").pathname !== "/bridge") {
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      });

      try {
        await this.#listen(http, host);
        this.#http.push(http);
        bound.push(host);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;

        // A port collision is a real problem the user must resolve. A missing
        // address family just means this machine does not do IPv6.
        if (code === "EADDRINUSE") {
          await this.stop();
          throw new Error(
            `Port ${this.#options.port} is already in use on ${host}. Another ` +
              "figma-unlimited-mcp instance is probably running. Stop it, or start " +
              "this one with --port <other> (and update plugin/manifest.json to match).",
          );
        }

        failures.push(`${host} (${code ?? "unknown error"})`);
        http.close();
      }
    }

    if (bound.length === 0) {
      throw new Error(
        `Could not bind port ${this.#options.port} on any of ` +
          `${this.#options.hosts.join(", ")}: ${failures.join("; ")}`,
      );
    }

    this.#wss = wss;
    this.#heartbeat = setInterval(() => this.#ping(), HEARTBEAT_INTERVAL_MS);
    this.#heartbeat.unref();

    log.info(
      `Bridge listening on ws://localhost:${this.#options.port}/bridge ` +
        `(bound: ${bound.join(", ")})`,
    );
    if (failures.length > 0) {
      log.debug(`Skipped loopback addresses: ${failures.join("; ")}`);
    }
  }

  #listen(http: Server, host: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      http.once("error", onError);
      http.listen(this.#options.port, host, () => {
        http.off("error", onError);
        resolve();
      });
    });
  }

  /** Closes every socket and releases the port. */
  async stop(): Promise<void> {
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = null;

    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new BridgeError("Server is shutting down."));
      this.#pending.delete(id);
    }

    this.#connection?.socket.close(1001, "Server shutting down");
    this.#connection = null;

    await new Promise<void>((resolve) => {
      if (!this.#wss) return resolve();
      this.#wss.close(() => resolve());
    });
    await Promise.all(
      this.#http.map(
        (http) => new Promise<void>((resolve) => http.close(() => resolve())),
      ),
    );

    this.#wss = null;
    this.#http = [];
  }

  /**
   * Sends a command to the plugin and waits for its result.
   *
   * @throws {BridgeError} when no plugin is attached, the command times out, or
   * the Plugin API call throws inside Figma.
   */
  async invoke<T = unknown>(
    command: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    if (this.#unavailable) throw new BridgeError(this.#unavailable);

    const connection = this.#connection;
    if (!connection) {
      throw new BridgeError(
        "No Figma plugin is connected. Ask the user to open their FigJam board " +
          "in the Figma desktop app and run Plugins -> Development -> " +
          '"Figma Unlimited MCP", then retry.',
      );
    }

    const id = randomUUID();
    const message: CommandMessage = { kind: "command", id, command, params };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(
          new BridgeError(
            `Command "${command}" timed out after ${this.#options.commandTimeoutMs}ms. ` +
              "The plugin window may have been closed or the board is very large.",
          ),
        );
      }, this.#options.commandTimeoutMs);
      timer.unref();

      this.#pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        command,
      });

      try {
        connection.socket.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(new BridgeError(`Failed to send "${command}": ${describe(error)}`));
      }
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Internals                                                               */
  /* ---------------------------------------------------------------------- */

  #handleConnection(socket: WebSocket): void {
    let authorised = false;

    socket.on("message", (raw) => {
      let message: PluginMessage;
      try {
        message = JSON.parse(raw.toString()) as PluginMessage;
      } catch {
        log.warn("Discarded a non-JSON frame from the plugin.");
        return;
      }

      if (!authorised) {
        if (message.kind !== "hello") {
          this.#reject(socket, "Expected a hello message first.");
          return;
        }
        if (this.#options.token && message.token !== this.#options.token) {
          this.#reject(socket, "Invalid or missing token.");
          return;
        }
        if (message.protocolVersion !== PROTOCOL_VERSION) {
          this.#reject(
            socket,
            `Protocol mismatch: plugin speaks v${message.protocolVersion}, ` +
              `server speaks v${PROTOCOL_VERSION}. Rebuild the plugin ` +
              "(npm run build:plugin) and reload it in Figma.",
          );
          return;
        }

        authorised = true;
        this.#adopt(socket, message.context, message.pluginVersion);
        return;
      }

      this.#handlePluginMessage(message);
    });

    socket.on("close", () => {
      if (this.#connection?.socket === socket) {
        log.info("Plugin disconnected.");
        this.#connection = null;
        this.#failAllPending(
          "The Figma plugin disconnected before the command finished. " +
            "Ask the user to reopen the plugin window.",
        );
      }
    });

    socket.on("error", (error) => log.warn(`Socket error: ${error.message}`));
  }

  #adopt(socket: WebSocket, context: BoardContext, pluginVersion: string): void {
    if (this.#connection && this.#connection.socket !== socket) {
      log.info("A new plugin window connected; releasing the previous one.");
      this.#send(this.#connection.socket, {
        kind: "reject",
        reason:
          "Another plugin window took over this bridge. Only one board can be " +
          "connected at a time.",
      });
      this.#connection.socket.close(1000, "Superseded");
      this.#failAllPending("Superseded by a newer plugin connection.");
    }

    this.#connection = { socket, context, pluginVersion, connectedAt: Date.now() };
    this.#send(socket, {
      kind: "welcome",
      serverVersion: this.#options.serverVersion,
      protocolVersion: PROTOCOL_VERSION,
    });

    log.info(
      `Plugin connected — "${context.fileName}" / ${context.pageName} ` +
        `(${context.editorType}), plugin v${pluginVersion}`,
    );
  }

  #handlePluginMessage(message: PluginMessage): void {
    switch (message.kind) {
      case "result": {
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.#pending.delete(message.id);
        if (message.ok) {
          pending.resolve(message.result);
        } else {
          pending.reject(
            new BridgeError(
              message.error ?? `Command "${pending.command}" failed in Figma.`,
            ),
          );
        }
        return;
      }
      case "context": {
        if (this.#connection) {
          this.#connection.context = message.context;
          log.debug(
            `Context updated — ${message.context.fileName} / ${message.context.pageName}`,
          );
        }
        return;
      }
      case "pong":
        return;
      case "hello":
        // A duplicate hello on an authorised socket: refresh context only.
        if (this.#connection) this.#connection.context = message.context;
        return;
    }
  }

  #reject(socket: WebSocket, reason: string): void {
    log.warn(`Rejected a plugin connection: ${reason}`);
    this.#send(socket, { kind: "reject", reason });
    socket.close(1008, reason.slice(0, 120));
  }

  #send(socket: WebSocket, message: ServerMessage): void {
    try {
      socket.send(JSON.stringify(message));
    } catch (error) {
      log.warn(`Failed to send ${message.kind}: ${describe(error)}`);
    }
  }

  #ping(): void {
    if (!this.#connection) return;
    this.#send(this.#connection.socket, { kind: "ping" });
  }

  #failAllPending(reason: string): void {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new BridgeError(reason));
      this.#pending.delete(id);
    }
  }

  #handleHttp(req: IncomingMessage, res: import("node:http").ServerResponse): void {
    if (req.url === "/health") {
      const body = {
        ok: true,
        serverVersion: this.#options.serverVersion,
        protocolVersion: PROTOCOL_VERSION,
        connected: this.connected,
        board: this.#connection
          ? {
              fileName: this.#connection.context.fileName,
              pageName: this.#connection.context.pageName,
              editorType: this.#connection.context.editorType,
              pluginVersion: this.#connection.pluginVersion,
              connectedForMs: Date.now() - this.#connection.connectedAt,
            }
          : null,
        pendingCommands: this.#pending.size,
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body, null, 2));
      return;
    }

    res.writeHead(404, { "content-type": "text/plain" });
    res.end("figma-unlimited-mcp bridge. Try GET /health or connect to /bridge.\n");
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
