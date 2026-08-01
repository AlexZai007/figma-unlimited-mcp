# Security

## Threat model

This tool runs entirely on your machine. It has no cloud component, sends no telemetry, and makes no outbound requests.

The bridge binds to loopback only — `127.0.0.1` and `::1`, never a routable interface — and the plugin's `networkAccess` allowlist contains nothing but `ws://localhost:3055`, so Figma itself blocks the plugin from reaching anywhere else.

## What the bridge exposes

While the MCP server is running, a WebSocket listens on `127.0.0.1:3055`. **Any process on your machine can connect to it** and drive whatever board the plugin currently has open — read it, edit it, delete from it.

On a single-user machine that is the same trust boundary as any other local development server. If it is not, start the server with a shared secret:

```json
{
  "mcpServers": {
    "figma-unlimited": {
      "command": "npx",
      "args": ["-y", "figma-unlimited-mcp", "--token", "your-secret-here"]
    }
  }
}
```

Enter the same secret in the plugin window's token field and press **Save**. It is stored in Figma's `clientStorage` for that plugin, and connections without it are rejected.

## What it cannot do

A Figma plugin acts as the signed-in user. It cannot read boards you cannot read, write to boards where you have a View seat, or reach anything outside the file it is open in. This project does not bypass Figma's permissions — it bypasses a rate limit on Figma's *API*, which is a different thing.

## Destructive operations

`delete_nodes` is permanent from the agent's side. It carries `destructiveHint` in its tool schema so MCP clients can prompt before running it. Whether your client honours that is up to your client — check its settings if this matters to you.

## Reporting a vulnerability

Open a [security advisory](https://github.com/alexzai007/figma-unlimited-mcp/security/advisories/new) rather than a public issue.
