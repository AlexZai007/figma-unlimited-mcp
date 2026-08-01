# Installation

Setup is two things: point your AI client at the server, and hand the plugin to Figma. The first is one command. The second is a GUI action Figma exposes no CLI for, so nobody can automate it — but it takes about fifteen seconds and you never do it again.

## Before you start

- **Figma desktop app.** Not the browser. Locally developed plugins load their manifest from disk, which the browser build cannot do. [Download it](https://www.figma.com/downloads/).
- **Node.js 18.17 or newer.** Check with `node --version`.
- A FigJam board you can edit. A View or Collab seat can read but not write — that is Figma's permission model, not a limit of this tool.

---

## Step 1 — run the installer

```bash
npx figma-unlimited-mcp install
```

It does three things:

1. Registers the server with **Claude Code**, if the `claude` CLI is on your PATH.
2. Prints the config block for every other MCP client, so you can paste it.
3. Copies the plugin to `~/.figma-unlimited-mcp/plugin/` and opens that folder in Finder.

That third one matters. Figma stores the absolute path of an imported plugin and reads it on every run. If it pointed inside npm's cache, the plugin would break the first time that cache was pruned or you upgraded. In your home directory, upgrades just refresh the files in place.

Use `--print` to see everything it would do without changing anything.

---

## Step 2 — register the server with your client

**Claude Code** — already done by step 1. To do it by hand:

```bash
claude mcp add figma-unlimited -- npx -y figma-unlimited-mcp
```

**Everything else** — add this to the client's MCP config:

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

Where that file lives:

| Client             | Config file                                                        |
| ------------------ | ------------------------------------------------------------------ |
| **Claude Desktop** | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`<br>Windows `%APPDATA%\Claude\claude_desktop_config.json`<br>Linux `~/.config/Claude/claude_desktop_config.json` |
| **Cursor**         | `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project) |
| **VS Code**        | `.vscode/mcp.json` in the workspace. Note VS Code uses a `servers` key rather than `mcpServers` |
| **Windsurf**       | `~/.codeium/windsurf/mcp_config.json`                              |

Restart the client afterwards. Most only read their MCP config at startup.

---

## Step 3 — import the plugin into Figma

This is the manual part.

1. Open the **Figma desktop app** and open any FigJam board.
2. Menu → **Plugins** → **Development** → **Import plugin from manifest…**
3. Pick the file the installer opened for you:

   ```
   ~/.figma-unlimited-mcp/plugin/manifest.json
   ```

   Lost it? `npx figma-unlimited-mcp --plugin-path` prints it again.

The plugin now lives under **Plugins → Development → Figma Unlimited MCP**, on every board, forever. Upgrading the package refreshes the files behind that entry — there is nothing to re-import.

> **Why can't this be automated?** Importing a development plugin is a privileged action: it lets code run inside your Figma session. Figma deliberately requires you to pick the file yourself, and offers no command line for it.

---

## Step 4 — run it

1. Open the FigJam board you want to work on.
2. **Plugins → Development → Figma Unlimited MCP**. A panel opens.
3. **Leave that window open.** The connection lives inside it; closing it ends the session.

The panel shows *Waiting for agent* until your MCP client starts the server — which most clients only do when a session opens, or on the first tool call. That is normal, not an error.

Now ask your agent:

```
use figma-unlimited, run the demo
```

About two hundred nodes should appear in under a second. Ask it to clean up the demo afterwards.

---

## Did it work?

| Check                                        | Expected                                        |
| -------------------------------------------- | ------------------------------------------------ |
| `npx figma-unlimited-mcp --version`          | a version number                                  |
| The plugin panel                             | **Connected**, with your board name under it      |
| `curl -s http://127.0.0.1:3055/health`       | `"connected": true`                               |
| Ask the agent to list its tools              | 19 tools, all named `figma-unlimited`-ish         |

---

## If something is off

**The panel says *Waiting for agent* forever.** Your MCP client has not started the server. Open a session in it, or ask the agent to call any Figma tool — that forces the start. Then press **Reconnect** in the panel.

**The agent says no plugin is connected.** The plugin window is closed. Run it again and leave it open.

**Figma says the plugin's local file is missing.** It was imported from a path that no longer exists — an older version pointed inside npm's cache. Re-run `npx figma-unlimited-mcp install` and import from the path it gives you.

**`Port 3055 is already in use`.** Another copy of the server is running. Find it with `lsof -i :3055`. Do not just change the port: the plugin manifest allowlists 3055, and Figma silently blocks anything else.

**The plugin does not appear in the Plugins menu.** You are in the browser, not the desktop app.

More cases, with causes: [TROUBLESHOOTING.md](./TROUBLESHOOTING.md).

---

## Uninstalling

```bash
claude mcp remove figma-unlimited          # or delete the block from your client's config
rm -rf ~/.figma-unlimited-mcp              # the plugin files
```

In Figma: **Plugins → Development → Manage plugins in development**, then remove **Figma Unlimited MCP**.
