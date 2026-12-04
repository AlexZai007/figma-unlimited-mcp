# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0]

### Added

- `textColor` on `create_shapes`, `create_diagram` nodes and `update_nodes` — the colour of the label inside a shape or sticky.
- `fontSize` on `create_shapes` and `update_nodes`, for shapes, stickies and text nodes. Figma's default of 14 is unreadable on a large board.
- `strokeWeight` on `create_connectors`, `create_diagram` edges and `update_nodes`. Figma's default is 2 px.
- `get_node` / `list_nodes` report `fontSize`, and `strokeWeight` on connectors, so an agent can read a reference node and match its styling instead of guessing.

### Fixed

- Shapes created by the server came out with white label text, which vanished on the light fills they usually get. Labels now default to near-black `#1E1E1E`.
- `update_nodes` with `color` set `fills` on connectors, which draw with their stroke — so the arrow colour never changed. On a `CONNECTOR`, `color` now sets `strokes`.
- `npm test` passed a directory to `node --test`, which Node 22+ rejects. It now uses the runner's default discovery.

## [0.1.1]

### Fixed

- `install` pointed Figma at the manifest inside npm's cache. Figma stores that absolute path and reads it on every run, so the plugin would die with "local file is missing" as soon as the cache was pruned or the package upgraded — with nothing explaining why. An installed package now copies the plugin to `~/.figma-unlimited-mcp/plugin/`, which upgrades refresh in place. A git checkout is left alone, so contributors still get their own build.
- `--plugin-path` reports the same path `install` does, instead of a second one that could disagree with it.

## [Unreleased]

### Fixed

Everything below came out of the first runs against a real FigJam board. The
automated suite could not have caught any of it, because it mocks Figma.

- Figma refused to load the plugin with `Manifest error: Invalid value for allowedDomains. 'ws://127.0.0.1:3055' must be a valid URL.` — its validator rejects IP literals in `networkAccess`. The allowlist and the UI now use `ws://localhost:3055`, and `npm run build` fails if an IP literal returns.
- The bridge now binds both `127.0.0.1` and `::1`, sharing one WebSocket server, so it does not matter which family Chromium resolves `localhost` to. Binding `::1` is best effort; startup fails only if every address fails.
- Running the plugin failed outright with `"currentuser" permission not specified in manifest.json`. `describeContext()` read `figma.currentUser` to report a name nothing consumed; the read is gone rather than the permission declared.
- `create_code_blocks` failed on an unloaded `Source Code Pro Medium` — FigJam sets code blocks in Source Code Pro, not Inter. That face is preloaded now, and every text write goes through `withFontRetry()`, which parses the wanted font out of Figma's own error message and retries once.
- `find_nodes` crashed the whole traversal on `undefined.toLowerCase()`: table cells carry no `name`. The predicate now narrows every property to a string, skips nodes with no id, and swallows per-node errors.
- Content created with a section's `parentId` landed outside that section, because a single global placement cursor knew nothing about where the section was. There is now one cursor per destination; a section's starts inside its frame and wraps at its width.
- The server exited when port 3055 was already held, which an MCP client reports as an opaque "connection closed" — the user learns nothing. It now stays up and fails every tool call with the actual reason, so the agent can read it out.
- `install` run from a git checkout registered `npx figma-unlimited-mcp`, pointing the client at the registry instead of the build in front of it. It now detects a working copy and registers that.
- A `create_*` that failed partway left a half-built node on the board. Every create runs through `building()`, which removes the node if a later step throws.

### Added

- `figma-unlimited-mcp install` — registers the server with Claude Code, prints the config for every other client, and reveals the plugin manifest in Finder. It cannot import the plugin for you; that is a GUI action Figma exposes no CLI for, and the command says so rather than pretending otherwise.
- `create_demo_board` — builds the whole demo board from a single tool call, so an agent can run it in a session that already owns the bridge. The CLI script is now a thin wrapper over the same tool, which keeps one source of truth for the content.
- `scripts/smoke-live.mjs` (`npm run smoke`) — exercises every tool against a real board through the real MCP transport. Read-only by default; `--write` creates content inside disposable sections, `--clean` removes them.

### Roadmap

- Figma Design support (frames, auto layout, components, variables).
- Image placement from a URL or base64 payload.
- Stamps and votes, for running retros end to end.
- Multi-board sessions, if a convincing use case turns up.

## [0.1.0]

Initial release.

### Added

- MCP server over stdio with 18 FigJam tools.
- Local WebSocket bridge on `127.0.0.1:3055`, with an optional shared-secret token and a `/health` endpoint.
- Figma plugin: sandbox handlers plus a UI relay with connection status, an activity log, and automatic reconnection with backoff.
- `create_diagram` — layered layout and connectors in a single call, with the layout computed and unit tested in Node.
- Auto-placement that keeps successive create calls from overlapping each other or existing content.
- Page-absolute coordinates in both directions, so reads and writes agree.
- Versioned wire protocol with a mismatch check at connection time.
- Build-time guard that fails if the plugin manifest does not allow the server's default port.
- End-to-end test suite that runs the real binary against a fake plugin over the real bridge.

[Unreleased]: https://github.com/alexzai007/figma-unlimited-mcp/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/alexzai007/figma-unlimited-mcp/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/alexzai007/figma-unlimited-mcp/releases/tag/v0.1.0
