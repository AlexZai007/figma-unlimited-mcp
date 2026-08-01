# AGENTS.md

Instructions for an AI agent installing, configuring, or using `figma-unlimited-mcp`.

If you are a human, read [README.md](./README.md) instead.

---

## What this is

An MCP server that drives FigJam boards through a local Figma plugin rather than Figma's REST API. Figma's official MCP server allows **6 tool calls per month on a Starter plan**; the Plugin API this uses has no such quota.

## What you cannot do yourself

Two steps require the human. Do not pretend to have done them, and do not try to automate them:

1. **Importing the plugin into Figma.** This is a GUI action in the Figma desktop app. There is no CLI for it.
2. **Opening the plugin window.** The bridge only exists while that window is open.

Everything else you can do.

---

## Install

The full guide, including the config path for every client, is
[docs/INSTALL.md](./docs/INSTALL.md). The short version:

### Step 1 — run the installer

```bash
npx figma-unlimited-mcp install
```

It registers the server with Claude Code, prints the config block for every
other MCP client, and copies the plugin to `~/.figma-unlimited-mcp/plugin/` —
a path that survives npm cache pruning and upgrades, which the package
directory does not. Capture the manifest path it prints; you need it for step 2.

Use `--print` to see the steps without changing anything.

### Step 2 — hand this to the user

Give them the real path from step 1, not a placeholder:

> In the **Figma desktop app** (not the browser):
>
> 1. Open a FigJam board.
> 2. Menu → Plugins → Development → **Import plugin from manifest…**
> 3. Choose: `<the path from step 1>`
> 4. Then run Plugins → Development → **Figma Unlimited MCP** and leave the window open.
> 5. Tell me when the status says Connected.

### Step 3 — verify

```bash
curl -s http://127.0.0.1:3055/health
```

`{"connected": true, ...}` means the plugin is attached. If the request fails
entirely, the MCP server is not running — check that your client actually
started it.

You can also just call `get_board_info`. If it reports no plugin is connected,
go back to step 2.

---

## Using the tools

### Showing what this can do

If the user asks for a demo, or you want to prove a fresh install works, call
`create_demo_board`. One call builds roughly 200 nodes across six panels in
under a second. `mode: "clean"` removes it again.

Do not build the demo by hand out of individual create calls — the tool exists
precisely so you do not have to.

### Start by orienting yourself

Call `get_board_info` first. It confirms the plugin is attached and tells you the board name, what is already on it, where the content bounds are, and where the user is looking.

### Prefer `create_diagram` over hand-placing nodes

For anything with more than two connected nodes, use `create_diagram`. It lays out and wires the whole thing in one call. Placing shapes individually and connecting them afterwards produces overlaps and takes many more round trips.

```jsonc
{
  "nodes": [
    { "key": "cart",    "text": "Cart" },
    { "key": "address", "text": "Address" },
    { "key": "pay",     "text": "Payment", "color": "red" },
    { "key": "done",    "text": "Confirmed", "color": "green" }
  ],
  "edges": [
    { "from": "cart", "to": "address" },
    { "from": "address", "to": "pay" },
    { "from": "pay", "to": "done", "label": "success" }
  ],
  "direction": "right",
  "sectionName": "Checkout flow"
}
```

`key` is yours — edges reference those keys, and the response maps each key to a real Figma node id.

### Look at what you built

Call `export_image` and actually inspect the result. Overlapping shapes, clipped text, and connectors routed through other nodes are all obvious in the render and invisible in the JSON. Fix them with `arrange_nodes` before you report success.

### Finish with `focus_view`

Scroll the user's viewport onto what you made. They are looking at Figma, not at your transcript.

### Positioning

- Coordinates are **page-absolute** in both directions. What you read is what you set.
- Omit `x`/`y` and content is auto-placed in free space to the right of anything already on the board. Successive calls do not overlap each other.
- Pass explicit `x`/`y` when you need precise alignment with existing content — read the existing node first and match its coordinates.

### Colours

Palette names: `yellow`, `orange`, `red`, `pink`, `violet`, `blue`, `teal`, `green`, `gray`, `white`, `black`. Hex like `#FFD966` also works. Anything else is rejected by the schema before it reaches Figma.

---

## Failure modes and what they mean

| What you see                                     | Cause                                       | What to do                                                        |
| ------------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------- |
| `No Figma plugin is connected`                   | Plugin window is closed                     | Ask the user to run the plugin. Do not retry in a loop.            |
| `Command … timed out`                            | Window closed mid-call, or a very big board | Ask the user to check the plugin window; lower `scale` on exports. |
| `Port 3055 is already in use`                    | A second server instance                    | Stop the other one. Do not silently pick another port — the plugin manifest only allows 3055. |
| `Superseded by a newer plugin connection`        | The user opened the plugin on another board | Confirm which board they mean.                                     |
| `Protocol mismatch`                              | Server and plugin builds are out of step    | `npm run build` in the repo, then Reconnect in the plugin.         |
| `<TYPE> … has no text to set`                    | Wrong node type for `update_nodes`          | Read the node first and check its `type`.                          |

## Rules

- **Never claim work landed on the board without a successful tool result.** A timeout is not a success.
- **`delete_nodes` is irreversible from your side.** Confirm with the user before deleting anything you did not create in this session.
- **Do not spin on a disconnected plugin.** Report it once and wait for the user.
- **One board at a time.** If the user talks about a different board, they must switch the plugin to it.
