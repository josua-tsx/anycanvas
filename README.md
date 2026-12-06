# Open Canvas

Local-first, model-agnostic visual canvas for AI coding agents over MCP (Streamable HTTP `/mcp` and `stdio` bridge). Any MCP-capable agent (Antigravity, Cursor, Claude Code, Codex, local models) can push live HTML/Tailwind artboards, receive visual auto-critiques and element-pinned comments, tune shared `:root` CSS tokens, and export structured handoff bundles.

## Prerequisites

- **Node.js** `>= 22.13.0` (uses built-in `node:sqlite`)
- **pnpm** (`corepack enable` or standalone install)

## Setup

```bash
pnpm install
pnpm exec playwright install chromium
```

`pnpm install` runs `prepare` to enable the git-tracked `.githooks/pre-commit` hook (`pnpm typecheck && pnpm lint && pnpm test:unit`).

## Local Development

```bash
pnpm dev
```

`pnpm dev` starts both the local Hono/MCP/WebSocket server (`http://127.0.0.1:4321`, configurable via `PORT`) and the Vite dev client (`http://127.0.0.1:5173`), teeing server stdout/stderr to `.logs/dev-server.log`.

- Check server status and startup timestamp: `GET http://127.0.0.1:4321/api/health`
- Open the in-app **Connect Agent** drawer for ready-to-paste MCP configs and `SKILL.md`.

## Verification & Checks

```bash
# Full check (typecheck + Biome lint + Vite build + unit, integration, and E2E suites)
pnpm check

# Fast individual tiers
pnpm typecheck
pnpm lint          # biome check .
pnpm format        # biome check --write .
pnpm test:unit     # tests/store, tests/html, tests/unit
pnpm test:integration # tests/server, tests/mcp
pnpm test:e2e      # tests/probe, tests/e2e (run pnpm build first after client edits)
```

## Documentation

- [docs/features.md](docs/features.md) — One-page living map of shipped features (`v1`–`v2.1b`)
- [docs/design.md](docs/design.md) — Architecture, FR/NFR specifications, and invariants
- [docs/specs/](docs/specs/) — Feature specs and build slices
- [AGENTS.md](AGENTS.md) — Coding-agent guide and non-obvious codebase invariants
