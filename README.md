# AnyCanvas (Open Canvas)

Local-first and Cloud, model-agnostic visual design studio for AI coding agents over MCP (Streamable HTTP `/mcp` and `stdio` bridge). Any MCP-capable agent (**Grok Build**, **Antigravity**, **Codex**, **Claude Code**, **Cursor**, local models) explores live browser UI (rendered as HTML/Tailwind) and clickable flows on an infinite canvas, runs visual and WCAG QA audits, receives element-pinned comments, tunes shared `:root` CSS tokens, and hands off structured specs to implement idiomatically in **any stack** (React, Next.js, Vue, Svelte, Flutter, SwiftUI, or plain HTML).

Try the zero-signup 24-hour Guest Playground at [anycanvas.cloud](https://anycanvas.cloud), or run locally below.

## How AnyCanvas Compares

| Alternative Category | Typical Approach | How AnyCanvas Differs |
| --- | --- | --- |
| **Single-vendor AI canvases** *(e.g., Claude Design)* | Multi-artboard HTML canvas tied to one AI vendor. | **Model- and agent-agnostic.** Any MCP-capable agent (or several at once) drives the same live board. |
| **Vector-based open canvases** *(e.g., Penpot)* | Full SVG/vector design suite (Figma alternative) where AI pilots a vector scene graph via a plugin bridge and self-hosting requires Docker/Postgres. | **Live browser UI & zero-container.** Agents prototype directly in live browser UI (HTML/Tailwind) with no vector plugin bridge, built-in Chromium WCAG/visual QA, single-process SQLite startup, and handoff to any stack. |
| **Container-heavy self-hosted canvases** *(e.g., Doop)* | Requires Docker/Postgres infrastructure even for local personal use. | **Zero-container local startup** on Node.js + built-in SQLite WAL, with hosted Cloud available when teams need it. |
| **Hosted-only code canvases** *(e.g., Paper)* | Proprietary hosted canvas with no offline local-first mode. | **Local-first and offline-capable** out of the box, with Cloud workspaces, shareable links, and teams when collaborating. |
| **Framework-bound visual editors** *(e.g., Onlook)* | Edits an existing React/Next.js repository's AST directly. | **Framework-agnostic exploration.** Explore live UI before scaffolding a repo, then hand off tokens, assets, and specs to React, Vue, Svelte, SwiftUI, Flutter, or any stack. |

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

## Cloud & Chromium Vision Sidecar

In local mode (`OPEN_CANVAS_MODE=local`, the default), headless Chromium runs in-process via Playwright. In Cloud mode (`OPEN_CANVAS_MODE=cloud`), screenshots, WCAG audits, and PDFs are offloaded to the isolated `open-canvas-vision` sidecar (`Dockerfile.vision`, port `4322`, enabled via the `vision` Docker Compose profile).

```bash
# Run the Vision sidecar locally (requires OPEN_CANVAS_VISION_TOKEN in env or .env)
OPEN_CANVAS_VISION_TOKEN=dev-secret pnpm dev:vision

# Or run with Docker Compose (Cloud / VPS) using .env.cloud
docker compose -f deploy/docker-compose.yml --env-file .env.cloud --profile vision up -d --build open-canvas-vision
```

- Health check: `GET http://127.0.0.1:4322/health`
- See [.env.cloud.example](.env.cloud.example) and [deploy/docker-compose.yml](deploy/docker-compose.yml) for Cloud environment variables (`OPEN_CANVAS_VISION_URL`, `OPEN_CANVAS_VISION_TOKEN`, `COMPOSE_PROFILES=backups,vision`).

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
