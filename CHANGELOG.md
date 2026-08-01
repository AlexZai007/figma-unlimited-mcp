# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Figma refused to load the plugin with `Manifest error: Invalid value for allowedDomains. 'ws://127.0.0.1:3055' must be a valid URL.` — its validator rejects IP literals in `networkAccess`. The allowlist and the UI now use `ws://localhost:3055`, and `npm run build` fails if an IP literal returns.
- The bridge now binds both `127.0.0.1` and `::1`, sharing one WebSocket server, so it does not matter which family Chromium resolves `localhost` to. Binding `::1` is best effort; startup fails only if every address fails.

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

[Unreleased]: https://github.com/alexzai007/figma-unlimited-mcp/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/alexzai007/figma-unlimited-mcp/releases/tag/v0.1.0
