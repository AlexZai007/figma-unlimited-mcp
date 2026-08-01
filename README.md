# figma-unlimited-mcp

**An MCP server that lets your AI agent read and edit FigJam boards without burning Figma's tool-call quota.**

It talks to Figma through a local plugin instead of Figma's REST API, so the calls your agent makes are the same calls a human makes by dragging a sticky note — and those have never been metered.

[![CI](https://github.com/alexzai007/figma-unlimited-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/alexzai007/figma-unlimited-mcp/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/figma-unlimited-mcp.svg)](https://www.npmjs.com/package/figma-unlimited-mcp)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

---

## The problem

Figma's official MCP server is rate limited by plan and seat:

| Seat        | Starter          | Professional        | Organization        | Enterprise          |
| ----------- | ---------------- | ------------------- | ------------------- | ------------------- |
| View, Collab | up to 6 / month | up to 6 / month     | up to 6 / month     | up to 6 / month     |
| Dev, Full   | up to 6 / month  | 200 / day, 10 / min | 200 / day, 15 / min | 600 / day, 20 / min |

On a Starter plan that is **six tool calls a month**, and a Full seat does not help. Reaching for a personal access token and the REST API does not help either — Figma applies the same cap there: requests for the contents of a file on a Starter plan are limited to six per month, even if you hold a Full seat on a different plan.

Six calls is not enough to look at a board once, let alone iterate on one.

## What this does

A Figma **plugin** runs inside your Figma desktop app under your own session. The Plugin API it uses is the same code path as editing by hand: no per-plan quota, no daily cap, no per-minute limit.

This project puts an MCP server in front of that plugin. Your agent gets 18 tools for reading and writing FigJam boards, and none of them count against anything.

It is not a workaround for a paywall — a plugin can only ever do what you, the signed-in user, are already allowed to do on that board.

## How it works

```
┌──────────────┐   MCP over stdio   ┌──────────────────┐
│  Your agent  │ ─────────────────► │  figma-unlimited │
│ (Claude, …)  │ ◄───────────────── │      -mcp        │
└──────────────┘                    └────────┬─────────┘
                                             │ WebSocket
                                             │ localhost:3055
                                    ┌────────▼─────────┐
                                    │  ui.html (iframe)│  ← the only part of a
                                    └────────┬─────────┘    plugin allowed to
                                             │ postMessage   open a socket
                                    ┌────────▼─────────┐
                                    │ code.js (sandbox)│
                                    │  Figma Plugin API│
                                    └──────────────────┘
```

One process serves both ends: MCP on stdio for the agent, a loopback WebSocket for the plugin. Nothing listens on a public interface and nothing leaves your machine.

## Requirements

- **Figma desktop app.** Locally developed plugins load their manifest from disk, which the browser build cannot do.
- **Node.js 18.17 or newer.**
- A FigJam board you can edit. A View or Collab seat can read but not write — that is a Figma permission, not a limit of this tool.

## Install

### 1. Register the MCP server

**Claude Code**

```bash
claude mcp add figma-unlimited -- npx -y figma-unlimited-mcp
```

**Claude Desktop, Cursor, VS Code, or any other MCP client** — add this to the client's MCP config:

```json
{
  "mcpServers": {
    "figma-unlimited": {
      "command": "npx",
      "args": ["-y", "figma-unlimited-mcp"]
    }
  }
}
```

### 2. Import the plugin into Figma

Find the manifest that ships with the package:

```bash
npx figma-unlimited-mcp --plugin-path
```

Then in the **Figma desktop app**:

1. Open any FigJam board.
2. Menu → **Plugins** → **Development** → **Import plugin from manifest…**
3. Select the `manifest.json` path printed above.

You only do this once. The plugin then lives under **Plugins → Development → Figma Unlimited MCP**.

### 3. Use it

1. Open your FigJam board in the desktop app.
2. Run **Plugins → Development → Figma Unlimited MCP**. Leave the window open.
3. The status dot turns green when it finds the bridge.
4. Ask your agent for something.

> The plugin window must stay open. Closing it ends the session — the socket lives in the plugin's UI iframe, and Figma tears that down with the window.

## See it work

Open a blank FigJam board, run the plugin, then tell your agent:

> use figma-unlimited, run the demo

It calls `create_demo_board` once and you get a full architecture review — a
system diagram, a request lifecycle, an incident runbook, a service catalog, config
snippets, review stickies and a legend. **196 nodes in 0.7 seconds.**

`use figma-unlimited, clean up the demo` removes it again; everything it creates is
tagged, so nothing else on the board is touched.

From a terminal instead — note this needs port 3055 free, so no MCP client may be
running:

```bash
npm run demo
npm run demo -- --clean
```

## Example

> "Map our checkout flow on this board: cart, address, payment, confirmation. Mark the payment step red because it is the one that fails."

The agent calls `create_diagram` once, gets a laid-out and connected flowchart, then calls `export_image` to look at its own work and `focus_view` to put it on your screen.

## Tools

| Tool                                                        | What it does                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| `get_board_info`                                            | File, page, node counts, content bounds, viewport, selection    |
| `list_nodes` / `get_node` / `find_nodes` / `get_selection`   | Read the board                                                  |
| `export_image`                                              | Render to PNG so the agent can see what it made                 |
| `create_demo_board`                                         | Build the whole demo board — one call, ~200 nodes               |
| `create_diagram`                                            | Build a whole laid-out, connected diagram in one call           |
| `create_stickies` / `create_shapes` / `create_texts`         | Core FigJam content                                             |
| `create_sections` / `create_tables` / `create_code_blocks`   | Structure and detail                                            |
| `create_connectors`                                         | Wire existing nodes together                                    |
| `update_nodes` / `arrange_nodes` / `delete_nodes`            | Edit what is already there                                      |
| `focus_view`                                                | Scroll the user's viewport onto the result                      |

Full parameter reference: **[docs/TOOLS.md](./docs/TOOLS.md)**.

## Limitations

Stated plainly, because finding these out later is worse:

- **The plugin window must be open** for the whole session.
- **Figma desktop only** — local plugins do not load in the browser.
- **One board at a time.** A second plugin window takes over the bridge and the first is released.
- **FigJam only.** Figma Design and Slides are not covered; see [the roadmap](./CHANGELOG.md).
- **Port 3055 is fixed** by the plugin manifest. To change it you must edit `plugin/manifest.json` and rebuild, because Figma validates outbound connections against that allowlist.
- The bridge does no work of its own while idle, but it does hold a port for as long as the MCP client keeps the server alive.

## Security

- The bridge binds to loopback only — `127.0.0.1` and `::1`, never a routable interface.
- Any local process could connect to the port and drive your board. If that matters on your machine, start the server with `--token <secret>` and enter the same secret in the plugin's token field.
- The plugin's `networkAccess` allowlist contains only loopback addresses, so Figma itself blocks it from reaching anything else.
- `delete_nodes` is irreversible from the agent's side. It is marked as destructive in the tool schema so clients can prompt before running it.

## Development

```bash
git clone https://github.com/alexzai007/figma-unlimited-mcp.git
cd figma-unlimited-mcp
npm install
npm run verify        # typecheck + build + tests
```

Then import `plugin/manifest.json` from your clone instead of the published one.

After changing plugin code, run `npm run build:plugin` and hit **Reconnect** in the plugin window — Figma picks up the new bundle when the plugin is re-run.

Health check while the server is up:

```bash
curl http://127.0.0.1:3055/health
```

More detail in **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)**. Stuck? **[docs/TROUBLESHOOTING.md](./docs/TROUBLESHOOTING.md)**.

## For agents

If you are an AI agent setting this up, read **[AGENTS.md](./AGENTS.md)** — it has the install steps in a form you can execute, plus the parts you cannot do yourself and must hand to the user.

## License

MIT © alexzai007
