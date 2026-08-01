# CLAUDE.md

See **[AGENTS.md](./AGENTS.md)** — it is the canonical guide for agents working on or with this repository.

Quick orientation:

- `npm run verify` before you claim anything works. It runs typecheck, build, and tests.
- Never write to stdout in `src/` — it carries MCP JSON-RPC. Use `log.*` from `src/logger.ts`.
- After changing `plugin/src/**`, run `npm run build:plugin`; the user must then re-run the plugin in Figma for it to take effect. You cannot do that step.
- Architecture and the reasoning behind it: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).
