# Troubleshooting

Start here:

```bash
curl -s http://127.0.0.1:3055/health
```

| Result                       | Meaning                                              |
| ---------------------------- | ---------------------------------------------------- |
| Connection refused           | The MCP server is not running.                       |
| `"connected": false`         | Server is up, plugin is not attached.                |
| `"connected": true`          | Everything is wired. The problem is elsewhere.       |

---

## `Manifest error: Invalid value for allowedDomains … must be a valid URL`

Figma refuses to load the plugin because `networkAccess.allowedDomains` contains an IP literal such as `ws://127.0.0.1:3055`. Its validator only accepts hostnames.

Use the hostname form:

```json
"allowedDomains": ["ws://localhost:3055"]
```

The bridge listens on both `127.0.0.1` and `::1`, so it does not matter which family `localhost` resolves to.

Shipped manifests are already correct, and `npm run build` fails if an IP literal creeps back in. If you hit this, you are running an edited or outdated manifest — rebuild and re-import it.

---

## Figma says the plugin's local file is missing

Figma stored an absolute path when the plugin was imported and that file is no
longer there. It usually means the plugin was imported from inside npm's cache
or a `node_modules` directory that has since been pruned or replaced.

Re-run the installer and import from the path it gives you:

```bash
npx figma-unlimited-mcp install
```

Since 0.1.1 that path is `~/.figma-unlimited-mcp/plugin/manifest.json`, which
upgrades refresh in place rather than move.

---

## The plugin never connects

**Is this the desktop app?** Locally developed plugins load their manifest from disk. The browser build cannot do that, and will not show the plugin at all.

**Is the plugin window open?** The WebSocket lives in the plugin's UI iframe. Closing the window destroys it. The window must stay open for the whole session.

**Is the MCP server actually running?** MCP clients start servers lazily — some only on the first tool call. Check `/health`, and check your client's MCP log.

**Port mismatch.** `plugin/manifest.json` allowlists `ws://localhost:3055`. Figma blocks any outbound connection not on that list, silently. If you started the server with `--port` set to anything else, the plugin cannot reach it. Either drop the flag or edit the manifest and rebuild.

**Something else on 3055.** The server exits with a clear message. Find the other process:

```bash
lsof -i :3055
```

---

## `No Figma plugin is connected`

The plugin window is closed, or was never opened. Open the board in the desktop app and run **Plugins → Development → Figma Unlimited MCP**.

If the window *is* open, look at the status dot:

- **Grey / "Disconnected"** — it cannot reach the bridge. See above.
- **Amber / "Connecting"** — retrying with backoff. Press **Reconnect** to retry now.
- **"Rejected"** — read the activity log; the reason is printed there.

---

## `Protocol mismatch`

The server and the plugin bundle are from different builds. Rebuild and reload:

```bash
npm run build
```

Then re-run the plugin in Figma. Figma picks up a new bundle when the plugin is run again, not while it is open.

---

## `Superseded by a newer plugin connection`

You opened the plugin on a second board. Only one board is served at a time; the newest window wins. Close the one you do not want.

---

## `Command … timed out`

- The plugin window was closed mid-call.
- The board is very large and the command was expensive. `export_image` is the usual suspect — lower `scale` or pass explicit `nodeIds` instead of rendering the whole page.
- Figma was busy loading the file. Retry once.

---

## Text is not appearing

Text cannot be written until its font is loaded, and the plugin loads Inter at startup. If Inter is missing it falls back to the first available font, but a machine with an unusual font setup can still produce surprises.

If the node was created by someone else with a font you do not have installed, editing its text will fail. Figma shows the same error when you try by hand.

---

## Nodes land in the wrong place

Coordinates are **page-absolute**. If you are matching existing content, read a neighbouring node with `get_node` and use its `x`/`y` — do not guess.

If you omitted `x`/`y`, content is auto-placed to the right of everything already on the board. That is deliberate: it never overwrites existing work. Pass explicit coordinates when you need precision.

---

## Nothing works and the client shows a JSON parse error

Something wrote to stdout. On this server, stdout carries MCP JSON-RPC exclusively and any other output corrupts the stream. If you have been editing the source, check for a stray `console.log` — use `log.debug()` from `src/logger.ts` instead, which writes to stderr.

---

## Getting more detail

```bash
FIGMA_MCP_LOG_LEVEL=debug
```

Set it in the `env` block of your client's MCP config. Logs go to stderr; your MCP client should surface them in its server log.

The plugin's own activity log is in the plugin window, and shows every command received and every error returned.

---

## Still stuck

Open an issue with:

- output of `curl -s http://127.0.0.1:3055/health`
- `npx figma-unlimited-mcp --version`
- the plugin window's activity log
- your MCP client and its config block
