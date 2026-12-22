# Open Canvas Agent Guide

Canonical product overview, audiences, 12-tool MCP surface, Design Skills, and Cloud tiers live in [docs/overview.md](docs/overview.md) — read before drafting product copy, marketing pages, or onboarding docs.
Original v1 architecture, FR/NFR specs, and invariants live in [docs/design.md](docs/design.md).
Living feature map lives in [docs/features.md](docs/features.md), and feature specs live in [docs/specs/](docs/specs/).
UI/UX visual tokens, WCAG AA contrast rules, UX psychology principles, and anti-slop rules (including no decorative mini-dots) live in [docs/ui-ux-principles.md](docs/ui-ux-principles.md).
Run `pnpm check` (or `pnpm check:local` for the sandbox-safe subset) before completing work. `pnpm lint` fails on formatting alone; `pnpm format` fixes those in place.

## Non-Obvious Invariants

- **Vite `/assets/*` reservation:** `dist/client/assets/*` is reserved for Vite's client bundle. Mount uploaded binary images under `/oc-assets/:filename` (`src/server/assets.ts`), keeping `GET`/`HEAD` exempt from `Origin: null` checks in `src/server/security.ts`.
- **Camera transform source of truth:** `cameraRef.current` updates only inside `applyCameraToDom` (`src/client/hooks/useCamera.ts`). Assigning `cameraRef.current = camera` in render causes snap-back flicker during mid-gesture React updates.
- **Compiled test artifacts:** Always run `pnpm build` after editing `src/client/*` (E2E specs serve `dist/client/`) and `pnpm build:server` after editing `src/server/*` before `pnpm test:server` (`compiled-server-smoke.test.ts` runs `dist/server/index.js`). Any `page.request` mutation against `/api/*` requires `headers: { Origin: server.url }`.
- **Playwright runs:** The sandbox browser cache has no Chromium. Run E2E, integration, and ad-hoc Playwright scripts with unrestricted permissions and `PLAYWRIGHT_BROWSERS_PATH="$HOME/Library/Caches/ms-playwright"`. Call `suppressQuickTour(page)` from `tests/e2e/helpers.ts` before the first navigation so the Quick Tour modal doesn't block clicks.
- **MCP `initialize` parity:** `src/mcp/stdio-bridge.ts` handles `initialize` locally so `ServerOptions` / `instructions` changes must update both `src/server/mcp.ts` and `src/mcp/stdio-bridge.ts`.
- **Post-commit store events:** `SqliteCanvasStore` emits `StoreChangeEvent` notifications strictly post-commit after `withTransaction(...)` so subscribers never observe uncommitted or rolled-back writes.
- **`node:sqlite` under Vitest:** `node:sqlite` loads via `createRequire(import.meta.url)('node:sqlite')` under Vitest to avoid Vite SSR ESM resolution errors.
- **SQLite insertion ordering:** Tie-break `ORDER BY created_at` queries with `rowid` (not UUID `id`) so same-millisecond inserts preserve creation order.
- **Modular boundaries:** Split by job into cohesive sibling modules across client and server — keep `src/client/App.tsx` as a composition shell, put new feature state/handlers in `src/client/hooks/use<Feature>.ts`, extract reusable helpers and distinct sub-components instead of appending unrelated jobs to existing orchestrator files, and keep iframe-bridge modes in `src/client/lib/iframe-bridge-*.ts`.
- **Sandboxed shell searches:** Prefer `grep -rn` over `rg` if `rg` is blocked by the sandbox.
- **Loopback `curl`:** Pass `curl --noproxy '*'` when probing `http://127.0.0.1:*` or `http://localhost:*` so local HTTP proxies do not intercept loopback requests.
- **MCP schema budget & validation:** Keep `src/server/mcp/tools-*.ts` Zod `inputSchema`s flat without `z.discriminatedUnion` or redundant `.min(1)` constraints (validate non-empty/kind-specific fields via `requireNonEmptyParam` and `store-validators.ts` for structured `StoreError` JSON) so `mcp-token-budget-guardrail.test.ts` stays under ceiling.
- **Visual specs & verification:** For major new workspace chrome, mock in AnyCanvas (`reference_board`) before implementing. When a spec declares `reference_board`, inspect its design system and artboards via the `open-canvas` MCP first. After `pnpm build`, run `pnpm visual-check` and inspect the generated Light/Dark PNGs with `read_file`; run targeted `playwright test <spec>` inside each UI slice whose ACs specify browser E2E.
- **Shift-left verification:** Before pushing or opening a PR, run the full local CI suite (`pnpm check`, plus `pnpm visual-check` for UI changes), investigate any failure or flake for its app-code root cause before adjusting tests, and reproduce a failure on the base branch before classifying it as pre-existing.
- **Human-only notes (`docs/notes/`):** `docs/notes/` contains human-only explanations, infrastructure playbooks, and retrospectives. Do **not** read, scan, or load files inside `docs/notes/` unless the user explicitly asks you to.
