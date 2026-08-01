# Contributing

## Setup

```bash
git clone https://github.com/alexzai007/figma-unlimited-mcp.git
cd figma-unlimited-mcp
npm install
npm run verify
```

`npm run verify` runs typecheck, build, and tests — the same three things CI runs.

Then import `plugin/manifest.json` **from your clone** into the Figma desktop app:
**Plugins → Development → Import plugin from manifest…**

If you had the published package installed, remove that plugin first — two
entries both pointing at port 3055 is a confusing way to spend an afternoon.

## The loop

| You changed        | Do this                                                  |
| ------------------ | -------------------------------------------------------- |
| `src/**`           | `npm run build:server`, restart the MCP server.           |
| `plugin/src/**`    | `npm run build:plugin`, re-run the plugin in Figma.       |
| `src/protocol.ts`  | `npm run build` — both sides embed protocol constants.    |

Figma loads the plugin bundle when the plugin is **run**, not while the window is open. After rebuilding, close the window and run it again.

## Adding a tool

1. Handler in the `handlers` map in `plugin/src/code.ts`.
2. Registration in the matching `src/tools/*.ts`.
3. Entry in `docs/TOOLS.md`.
4. A case in `tests/e2e.test.js` if there is logic on the Node side.

Keep sandbox handlers dumb. Anything with a decision in it belongs in Node, where it can be tested without Figma running. `create_diagram` is the model: layout is computed and unit tested in `src/layout.ts`, and the plugin only places nodes where it is told.

## Style

- TypeScript, strict mode, no `any` in signatures — casts inside a handler are fine where Figma's typings force it.
- Comments explain *why*, not *what*. If a line needs a comment to say what it does, rename something instead.
- Errors are messages a person will read at 2am. `"Parent 12:34 is a STICKY and cannot contain nodes"` beats `"invalid parent"`.
- Never write to stdout. It carries MCP JSON-RPC; use `log.*` from `src/logger.ts`.

## Tests

```bash
npm test                       # everything
node --test tests/e2e.test.js  # just the end-to-end suite
```

`tests/e2e.test.js` spawns the real binary and attaches a fake plugin over the real WebSocket. If you are changing the bridge or the protocol, that is the file that will catch you.

## Pull requests

- One concern per PR.
- `npm run verify` passes.
- Docs updated in the same PR — a tool without an entry in `docs/TOOLS.md` is unfinished.
- Note anything that changes the wire protocol; it needs a `PROTOCOL_VERSION` bump.
