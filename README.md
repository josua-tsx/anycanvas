# AnyCanvas

Connect the AI coding agent you already use, let it design real HTML screens on a canvas, fix them with comments, link them into a clickable app, then have the agent write the code.

![The canvas with a plant shop app, and the same app open on a phone through a share link](docs/media/demo.jpg)

I like to see an app's flow before I build it. Claude Design does that, but I couldn't use it with my other AI subscriptions, so I built my own. It works with Grok Build, Claude Code, Codex, Antigravity, Cursor and other agents that support MCP.

This is a side project I made for fun and to learn. I may not answer issues or add features, but you're free to fork it.

Try it at [anycanvas.cloud](https://anycanvas.cloud) with no sign-up, or run it on your own computer for free.

## What it does

- **Screens are real HTML and Tailwind.** Your agent can create up to 12 in one call, already linked.
- **Comments pin to an element.** The agent reads them and updates that screen.
- **Flows are clickable.** Play the app on the canvas. On the hosted version you can also send a share link that people can tap through and comment on.
- **Checks for hard-to-read text.** Local mode uses Chromium to take screenshots and measure contrast.
- **Handoff to any stack.** The agent gets the approved screens, tokens, assets and flows, then writes the code in your framework.

## Run it locally

You need Node.js 22.13 or newer and pnpm. If you have Node but not pnpm, run `corepack enable`.

```bash
pnpm install
pnpm exec playwright install chromium
pnpm dev
```

Port 4321 must be free. Then open `http://127.0.0.1:5173`, create a board, and copy the config for your agent from **Connect Agent**. Your boards stay on your computer in `~/.open-canvas/`.

## How I built this

I built AnyCanvas in 19 days, December 5 to 23, 2026, working with AI coding agents. I write a spec first, the agents help me build it, and tests check it.

The first version worked on day one. It had the canvas, the agent connection, comments and handoff. After that I used AnyCanvas to design AnyCanvas: 16 of my 48 specs point to a board where I designed the screens before building them.

The full specs are private, but [docs/design.md](docs/design.md) has the original plan, the main decisions and tradeoffs, and a list of all 48 feature specs.

## How AnyCanvas Compares

| Alternative Category | Typical Approach | How AnyCanvas Differs |
| --- | --- | --- |
| **Single-vendor AI canvases** *(e.g., Claude Design)* | Multi-artboard HTML canvas tied to one AI vendor. | **Model- and agent-agnostic.** Any MCP-capable agent (or several at once) drives the same live board. |
| **Vector-based open canvases** *(e.g., Penpot)* | Full SVG/vector design suite (Figma alternative) where AI pilots a vector scene graph via a plugin bridge and self-hosting requires Docker/Postgres. | **Live browser UI & zero-container.** Agents prototype directly in live browser UI (HTML/Tailwind) with no vector plugin bridge, built-in Chromium WCAG/visual QA, single-process SQLite startup, and handoff to any stack. |
| **Container-heavy self-hosted canvases** *(e.g., Doop)* | Requires Docker/Postgres infrastructure even for local personal use. | **Zero-container local startup** on Node.js + built-in SQLite WAL, with hosted Cloud available when teams need it. |
| **Hosted-only code canvases** *(e.g., Paper)* | Proprietary hosted canvas with no offline local-first mode. | **Local-first and offline-capable** out of the box, with Cloud workspaces, shareable links, and teams when collaborating. |
| **Framework-bound visual editors** *(e.g., Onlook)* | Edits an existing React/Next.js repository's AST directly. | **Framework-agnostic exploration.** Explore live UI before scaffolding a repo, then hand off tokens, assets, and specs to React, Vue, Svelte, SwiftUI, Flutter, or any stack. |

## Development

`pnpm install` also turns on the pre-commit hook, which runs `pnpm typecheck && pnpm lint && pnpm test:unit`.

`pnpm dev` starts both the local Hono/MCP/WebSocket server (`http://127.0.0.1:4321`) and the Vite dev client (`http://127.0.0.1:5173`), teeing server stdout/stderr to `.logs/dev-server.log`.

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

- [docs/features.md](docs/features.md) — One-page living map of shipped features (`v1`–`v5.1+`)
- [docs/design.md](docs/design.md) — Original plan, architecture, key decisions and the feature spec list
- [AGENTS.md](AGENTS.md) — Coding-agent guide and non-obvious codebase invariants

Some code and docs still use the old name, Open Canvas. It isn't related to LangChain's Open Canvas.

## License

[MIT](LICENSE). Bundled fonts and other packages keep their own licenses.
