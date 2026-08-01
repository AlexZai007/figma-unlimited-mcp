# Architecture

## Why a plugin instead of the REST API

Figma meters its REST API and its official MCP server by plan and seat. On a Starter plan that is six tool calls per month, and a personal access token does not route around it — Figma applies the same cap to file-content requests.

The Plugin API is different in kind, not degree. A plugin runs inside the Figma client, in your own authenticated session, and its calls are the same ones the editor makes when you drag a sticky note. There is no per-plan quota to apply because there is no server-side API call to meter.

The trade is that a plugin cannot run headless. Something has to be open on screen. That constraint shapes everything below.

## The three processes

```
┌──────────────┐   MCP over stdio   ┌──────────────────┐
│  MCP client  │ ─────────────────► │   Node process   │
│ (your agent) │ ◄───────────────── │  src/index.ts    │
└──────────────┘                    └────────┬─────────┘
                                             │ ws://localhost:3055/bridge
                                    ┌────────▼─────────┐
                                    │  plugin/ui.html  │   iframe, has network
                                    └────────┬─────────┘
                                             │ postMessage
                                    ┌────────▼─────────┐
                                    │  plugin/code.ts  │   sandbox, has Figma
                                    └──────────────────┘
```

**The split inside the plugin is not a design choice.** Figma's plugin sandbox has no `fetch` and no `WebSocket`; only the UI iframe can open a connection. And only the sandbox can touch `figma.*`. So the socket lives in `ui.html` and relays every command down to `code.ts` over `postMessage`, and every result back up.

This is also why the plugin window must stay open: closing it destroys the iframe, and with it the socket.

## Module map

| Path                      | Role                                                                    |
| ------------------------- | ----------------------------------------------------------------------- |
| `src/index.ts`            | CLI entry. Starts the bridge, then the MCP server on stdio.             |
| `src/bridge.ts`           | WebSocket server, connection lifecycle, request/response correlation.   |
| `src/protocol.ts`         | Wire types and constants. Imported by **both** sides — no dependencies. |
| `src/palette.ts`          | Colour names and conversion. Also imported by both sides.               |
| `src/layout.ts`           | Layered graph layout. Pure, no Figma, unit tested.                      |
| `src/schemas.ts`          | Shared zod fragments and MCP result helpers.                            |
| `src/tools/*.ts`          | Tool definitions, grouped by read / create / diagram / modify.          |
| `src/logger.ts`           | stderr-only logging.                                                    |
| `plugin/src/code.ts`      | Sandbox. Every command handler, all Plugin API calls.                   |
| `plugin/src/ui.html`      | Iframe. WebSocket client, relay, status panel.                          |
| `scripts/build-plugin.mjs`| esbuild bundle plus placeholder substitution.                           |

## Decisions worth knowing

**stdout belongs to MCP.** The stdio transport carries newline-delimited JSON-RPC. A single stray `console.log` corrupts the stream and the client drops the connection, usually with an unhelpful error. `src/logger.ts` writes to stderr only, and nothing else in the server prints.

**Layout is computed in Node, not in the plugin.** `create_diagram` resolves every coordinate before the command crosses the socket. The plugin just places nodes where it is told. This keeps the sandbox code simple and makes layout regressions testable without a running Figma — see `tests/layout.test.js`.

**Coordinates are page-absolute in both directions.** Figma reports child positions relative to the parent, which differs between pages, sections, and frames. Rather than expose that, `setAbsolutePosition()` sets the position and then corrects by whatever `absoluteBoundingBox` reports. The agent never has to reason about parent-relative offsets.

**The plugin connects to `localhost`, and the bridge binds both loopback families.** Figma's manifest validator rejects IP literals in `networkAccess` — `ws://127.0.0.1:3055` fails to load with *"must be a valid URL"* — so the allowlist has to spell out `localhost`. Chromium may then resolve that to either `127.0.0.1` or `::1`, and a bridge listening on only one of them would refuse the connection on some machines and not others. So `Bridge.start()` binds both, sharing one `WebSocketServer` in `noServer` mode. Binding `::1` is best effort: a machine with IPv6 disabled logs a debug line and carries on, and startup only fails if *every* address fails. `EADDRINUSE` is the exception — that is a real conflict and aborts immediately.

**One connection at a time.** A second plugin window takes over and the first is closed with an explanation. Multiplexing would mean every tool needed a "which board?" parameter, and every agent would have to track it. Not worth it.

**Auto-placement has memory.** When `x`/`y` are omitted, the plugin reserves space from a flow cursor that starts clear of existing content and advances as items are placed. Successive create calls in one session do not stack on top of each other. The cursor resets when the user changes page.

**Errors become tool results, not crashes.** Every handler is wrapped in `guard()`, which converts a throw into `{ isError: true }` with the message intact. A bad parameter or a closed plugin window is something the agent should read and react to, not something that kills the server.

**The protocol is versioned.** `PROTOCOL_VERSION` in `src/protocol.ts` is checked in the plugin's `hello`. A mismatch is rejected with a message telling the user to rebuild, which is far better than the silent misbehaviour you get from a stale bundle.

## Build

`npm run build` does two things:

1. `tsc` compiles `src/` to `dist/` as ESM.
2. `scripts/build-plugin.mjs` bundles `plugin/src/code.ts` into a single IIFE (the sandbox has no module loader) and copies `ui.html`, substituting `__PLUGIN_VERSION__`, `__PROTOCOL_VERSION__`, and `__BRIDGE_PORT__`.

The build script also validates `plugin/manifest.json` against two mistakes that are painful to diagnose later:

- **The allowlist must cover the port `src/protocol.ts` defaults to.** Otherwise Figma silently blocks the connection and the plugin simply never connects — no error anywhere.
- **The allowlist must not contain IP literals.** Figma refuses to load the plugin at all, with `Manifest error: Invalid value for allowedDomains. 'ws://127.0.0.1:3055' must be a valid URL.`

Both are caught at build time rather than at plugin-load time.

## Testing

- `tests/layout.test.js` — layering, sibling spread, centring, cycles, direction mirroring.
- `tests/palette.test.js` — colour parsing and round-tripping.
- `tests/e2e.test.js` — spawns the real binary, speaks real MCP over stdio, and attaches a fake plugin over the real WebSocket. Covers tool discovery, a read round trip, diagram layout reaching the plugin, schema rejection, the no-plugin error path, and plugin-side failures.

Figma itself is the only thing mocked, because it is the only thing that cannot run in CI.

## Extending it

To add a tool:

1. Add the handler to the `handlers` map in `plugin/src/code.ts`.
2. Register the MCP tool in the matching `src/tools/*.ts` file.
3. Document it in `docs/TOOLS.md`.
4. Add a case to `tests/e2e.test.js` if it has logic on the Node side.

Keep the sandbox handler dumb. If there is a decision to make, make it in Node where it can be tested.
