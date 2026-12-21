# AnyCanvas (Open Canvas)

Local-first and Cloud, model-agnostic visual design studio for AI coding agents over MCP (Streamable HTTP `/mcp` and `stdio` bridge). Any MCP-capable agent (**Grok Build**, **Antigravity**, **Codex**, **Claude Code**, **Cursor**, local models) can push live HTML/Tailwind artboards and interactive flows, run visual and WCAG QA audits, receive element-pinned comments, tune shared `:root` CSS tokens, and export structured handoff bundles.

Try the zero-signup 24-hour Guest Playground at [anycanvas.cloud](https://anycanvas.cloud), or run locally below.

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
- Use the in-app **Connect Agent** launchpad or drawer for ready-to-paste `"anycanvas"` MCP configs (Antigravity, Grok Build, Claude Code, Codex, Cursor, `stdio`) and `SKILL.md`.

## Verification & Checks

```bash
# Full check (typecheck + Biome lint + client/server builds + unit, integration, and E2E suites)
pnpm check

# Fast sandbox-safe subset (typecheck + Biome lint + client/server builds + unit tests)
pnpm check:local

# Individual tiers
pnpm typecheck
pnpm lint             # biome check --error-on-warnings .
pnpm format           # biome check --write src tests scripts
pnpm build            # vite build
pnpm build:server     # tsc -p tsconfig.server.json
pnpm test:unit        # tests/store, tests/html, tests/unit
pnpm test:integration # tests/server, tests/mcp (run pnpm build:server first after server edits)
pnpm test:e2e         # tests/probe, tests/e2e (run pnpm build first after client edits)
```

## Documentation

- [docs/overview.md](docs/overview.md) — Canonical product overview, 11-tool MCP surface, Design Skills, and Local vs. Cloud tiers
- [docs/features.md](docs/features.md) — One-page living map of shipped features (`v1`–`v5.1+`)
- [docs/design.md](docs/design.md) — Architecture, FR/NFR specifications, invariants, and spec status index
- [docs/ui-ux-principles.md](docs/ui-ux-principles.md) — Visual tokens, WCAG AA contrast rules, and anti-slop guardrails
- [docs/specs/](docs/specs/) — Feature specs and build slices
- [AGENTS.md](AGENTS.md) — Coding-agent guide and non-obvious codebase invariants
