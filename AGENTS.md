# Open Canvas Agent Guide

Architecture, FR/NFR specs, and invariants live in [docs/design.md](docs/design.md).
Run `pnpm check` (`typecheck && build && test:all`) before completing work.

## Non-Obvious Invariants

- **Vite `/assets/*` reservation:** `dist/client/assets/*` is reserved for Vite's client bundle. Mount uploaded binary images under `/oc-assets/:filename` (`src/server/assets.ts`), keeping `GET`/`HEAD` exempt from `Origin: null` checks in `src/server/security.ts`.
- **Camera transform source of truth:** `cameraRef.current` updates only inside `applyCameraToDom` (`src/client/hooks/useCamera.ts`). Assigning `cameraRef.current = camera` in render causes snap-back flicker during mid-gesture React updates.
- **Playwright E2E tests:** Always run `pnpm build` after editing `src/client/*` because E2E specs serve `dist/client/`. Any `page.request` mutation against `/api/*` requires `headers: { Origin: server.url }`.
- **Sandboxed shell searches:** Prefer `grep -rn` over `rg` if `rg` is blocked by the sandbox.
