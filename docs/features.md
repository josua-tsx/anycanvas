# Open Canvas Feature Map (`v1`–`v4.3`)

One-page living reference of shipped capabilities across releases. For architecture and invariants, see [docs/design.md](design.md).

## Core Canvas & Rendering (`v1`)

- **Multi-board SQLite workspace:** Create, rename, switch, and cascade-delete boards stored locally in SQLite WAL (`~/.open-canvas/canvas.db`) behind the swappable `CanvasStore` interface.
- **Infinite pan/zoom canvas:** Smooth GPU-accelerated `translate3d` / `scale` camera (`useCamera.ts`), drag-to-reposition with snap guides, auto-stagger placement (`64px` gap), and off-screen iframe virtualization beyond 12 artboards.
- **Offline sandboxed HTML + Tailwind rendering:** Accepts full HTML documents or `<body>` fragments inside `<iframe sandbox="allow-scripts" srcdoc="...">`, serving local `@tailwindcss/browser`, `lucide` UMD, and bundled open-source fonts from `/vendor/*` with zero external CDN dependencies.
- **Viewport presets & 2-up Compare:** Switch artboards between Desktop (`1280px`), Tablet (`768px`), and Mobile (`390px`), or compare two artboards side-by-side locked to a shared viewport.
- **Live WebSocket sync & version history:** Every HTML mutation records an immutable `ArtboardVersion`, broadcasts over `/ws` to open tabs, and supports 1-click revert and runtime error recovery banners.

## Pro Tools, Media & Motion Controls (`v1.1`)

- **Pro canvas tools:** Multi-step Undo/Redo (`⌘Z`/`⇧⌘Z`), Command Palette (`⌘K`), context menus, floating `SelectionActionBar`, Single View modal, Shortcuts modal (`?`), Flow Sections (`S`), Lock/Unlock (`⌘L`), Draw Artboard (`A`), and movable/editable board text notes (`T`).
- **Animation pause-by-default:** CSS animations pause by default on the canvas and resume via global/per-artboard toggle, `Interact` (`I`) mode, or Single View.
- **Local binary image uploads:** `POST /api/assets` persists validated PNG/JPEG/WebP/GIF uploads through `AssetStore` with SHA-256 deduplication, served at `/oc-assets/:filename` for opaque-origin iframes.

## Visual Feedback & Direct Tweaks (`v1`)

- **Element-pinned comments:** Click any rendered element in Comment mode to pin feedback with CSS selector + relative `(xPct, yPct)` fallback; filter, navigate, resolve, or delete via the Comments panel.
- **Live `:root` CSS-variable Tweak Panel:** Adjust detected `:root` tokens live without iframe reload and save to `Artboard.tokensCss` or `Board.tokensCss` in deterministic cascade order.
- **Inline text editing:** Double-click static text inside an artboard to patch stored `Artboard.html` via `parse5` (with dynamic-node warnings).
- **Feedback Prompt & Handoff Export:** 1-click **Copy Feedback Prompt** for agents and 1-click `.zip` / MCP `export_handoff` bundle (`DESIGN.md`, `tokens.css`, `<artboard-slug>.html`, `manifest.json`).

## Output Quality Engine (`v2.0`)

- **Multimodal Board References:** Attach images, docs (`.md`, `.txt`, `.css`, `.json`, `.svg`), and `.pdf` files (with text extraction + up to 5 Chromium-rendered preview page PNGs, degrading gracefully if Chromium is unavailable) with role labels (`brand`, `inspiration`, `wireframe`, `spec`, `tokens`).
- **Design Token Importer:** Parse and merge CSS `:root`, Tailwind v4 `@theme`, and W3C/Figma JSON tokens without executing JS/TS.
- **Bundled & Custom Brand Fonts:** Serve 3 bundled offline `.woff2` font families plus user-uploaded `.woff2`/`.ttf`/`.otf` fonts injected via `@font-face`.
- **Advisory Static Anti-Slop Audit & Headless Chromium Vision:** Non-blocking static HTML/CSS audit (`audit_artboard`) plus `screenshot_artboard` returning PNG pixels and computed DOM/WCAG metrics (`static_fallback` when Chromium is unavailable) ([spec](specs/output-quality-engine/spec.md)).

## Quality & Auto-Vision Loop (`v2.1a`)

- **Built-in MCP visual-craft instructions:** Delivered automatically on MCP `initialize` over both HTTP `/mcp` and `stdio` bridge.
- **Auto-vision on artboard writes:** `create_artboard` and `update_artboard` automatically render a headless Chromium PNG + computed DOM audit + critique rubric by default (`includeScreenshot: true`).
- **Upgraded DOM craft checks & reference comparison:** Gradient-aware WCAG AA contrast checking, content fill ratio and typography scale checks, and the `compare_with_reference` MCP prompt ([spec](specs/quality-auto-vision-loop/spec.md)).

## Source-First Design System & Output-Type Blueprints (`v2.1b`)

- **Local codebase design scanner:** Read-only scan (`scan_codebase_design_system`) for exact uppercase `DESIGN.md` / `docs/DESIGN.md`, CSS `:root` / `@theme`, `*tokens.json`, and UI stack deps with dry-run preview and Merge vs. Replace apply.
- **Extract & Promote workflows:** `extract_design_system` MCP prompt for synthesizing a unified system from references/codebases, and 1-click `set_decided_artboard` to lock and promote an approved exploration.
- **Output-Type Blueprints:** 4 palette-free structural blueprints (`web-app`, `landing-page`, `mobile-app`, `slides`) replacing the legacy 6 aesthetic skins from `v2.0` `AC-1` ([spec](specs/source-first-design-system/spec.md)).

## Workspace UX/UI & Guided Workflow (`v3.0`)

- **Workspace UX & Guided Workflow Overhaul:** Unified Dark/Light neutral studio shell (`open-canvas:ui-prefs`), collapsible 240px `Screens & Sections` sidebar, 44px top bar with live MCP `AgentActivityTracker` status & per-screen `working` indicator, 5-tool floating dock, 3-step Guided New-Board Wizard, 4-tab Design System inspector, inline click/drag-region tagged comments (`tag`, `wPct`/`hPct`), persisted `board_briefs` queue (`list_board_briefs` / `complete_board_brief`), and floating Single View chrome ([spec](specs/workspace-ux-workflow-overhaul/spec.md)).

## Agent-Declared Tweaks, Multi-Viewport Compare & Code Peek (`v3.1`)

- **Agent-Declared Custom Tweak Controls:** Up to 24 validated `slider`, `color`, `select`, and `toggle` controls per artboard (`tweakControls`, targeting `:root` CSS vars or `<html data-*>` attributes) with 4-layer cascade, live `oc:preview-tweaks` preview, **Save to Artboard** / **Save to Board** / **Reset to Defaults**, Undo/Redo, and `artboardTweakStates` in MCP `get_board_feedback` + Feedback Prompt + Handoff.
- **Single View 3-Up & 2–4 Screen Compare:** Single View `Single | 3-Up` simultaneous Desktop/Tablet/Mobile preview (`Fit | 100%`, arrow-key stepping) and 2–4 screen Compare grid with shared viewport, in-modal add/remove, and 1-click **Set as Decided**.
- **Inline Code Peek & Quick Edit:** Offline CodeMirror 6 `Code` tab in the Right Inspector (`316px` ↔ `560px` toggle, `350 ms` debounced live preview, `⌘S` versioned save + `⌘Z` Undo, `Discard Preview` runtime error recovery, `512 KB` guard, and `/ws` external-HTML conflict banner) ([spec](specs/tweaks-compare-code/spec.md)).

## Interactive Flow Connectors & Clickable Prototype Mode (`v3.2`)

- **Screen Flows & Clickable Prototype Player:** Persisted SQLite `flows` and `prototypeStartArtboardId`, calm focus-aware SVG flow arrows with the **Flow (`F`)** wiring tool and arrow popover, `list_flows` / `create_flow` / `update_flow` / `delete_flow` / `set_prototype_start_artboard` MCP tools + handoff/feedback integration, Undo/Redo across multi-artboard deletes, and the top-bar **`Design | Prototype`** full-stage clickable player with transitions, hotspot flash, safe link/form blocking, and Next-step fallback pills ([spec](specs/interactive-flows-prototype/spec.md)).

## Workspace Polish & Redesigned Flows / Prototype UX (`v3.3`)

- **Workspace UI Polish, Accessibility & UI/UX Principles (`v3.3a`):** Codified [docs/ui-ux-principles.md](ui-ux-principles.md) with an anti-mini-dot ban across chrome and MCP instructions, enforced WCAG AA `>= 4.5:1` theme tokens, docked Single View top bar with overflow-safe centering, opaque `var(--oc-bg)` right drawers with wrapped CodeMirror + fit-safe Briefs actions, `Section N` naming + Sidebar delete, and `z-[60]` global toasts with stale-server warnings ([spec](specs/workspace-ui-polish/spec.md)).
- **Interactive Flows & Prototype Player UX Redesign (`v3.3b`):** Added inverse-zoom `+` edge port drag-wiring and inner-button rubber-band wires in `Flow (F)`, a dedicated `Flows` right drawer (`FlowsPanel`) with Start Screen management and `+ New Flow` validation, and a docked 3-column Prototype sub-bar + collapsible `Screens & Flows` left drawer with custom Screen picker, 0-flow `Wire Flows` strip, and `Show Clickable Areas (N)` ([spec](specs/flows-prototype-ux-redesign/spec.md)).

## MCP Token Efficiency & Tool Consolidation (`v3.4`)

- **15-Tool Consolidated MCP Surface:** Consolidated 28 MCP tools into 15 lean tools (`list_boards`, `create_board`, `update_board`, `design_system`, `list_artboards`, `get_artboard`, `create_artboard`, `update_artboard`, `delete_artboard`, `inspect_artboard`, `get_board_feedback`, `resolve_feedback`, `board_references`, `manage_flows`, `export_handoff`) with flattened `tweakControls` schema, compressed `OPEN_CANVAS_MCP_INSTRUCTIONS` (`<= 8,800` chars combined `listTools` + `instructions` + `listPrompts`), and concise `SKILL.md` (`<= 2,800` chars).
- **Static-First Writes, Patching & Line Slicing:** `create_artboard` and `update_artboard` default to `includeScreenshot: false` (fast static audit without HTML echo), `update_artboard` supports atomic sequential `edits`, and `get_artboard` supports `search` / `startLine`–`endLine` slicing.
- **Checkpoint JPEG Vision & Bounded References:** `inspect_artboard` captures `<= 800px` JPEG checkpoints (`fullRes: true` for PNG), `board_references` paginates text (`maxTextChars: 4000`) and PDFs (`maxPages: 2`, `pages`), `resolve_feedback` batches comments and briefs transactionally, and **Copy Feedback Prompt** emits concise tool pointers ([spec](specs/mcp-token-efficiency/spec.md)).

## Studio Chrome, Sections, Prototype & Agent Hub (`v4.0`–`v4.3`)

- **Studio Chrome, Motion & Polish (`v4.0` — Spec A):** 3-Island Liquid Glass workspace (floating Cloud Crest sidebar with Tree 1 & Cloud-Orbit Light-Rim agent pill, top-right `[Design | Prototype | Handoff ▾]` capsule, unified bottom-center Studio Dock with tooltips, radial `+`, Undo/Redo, Zoom/`?` popovers), Sunlit Sky Blue Daylight/Twilight tokens + 2-cloud canvas atmosphere, top-center Radial Ring Pill Undo toast, `.oc-surface-dark` Code Viewer modal (`⇧C`), sculpted Cloud Comment Pins with click-to-zoom focus, and airy single-row `1×N` Mobile Compare ([spec](specs/studio-chrome-motion-polish/spec.md)).
- **Sections, Flows & Prototype Overhaul (`v4.1` — Spec B):** Interactive frosted sky Section frames with 4 corner resize handles, pill-header rename/ungroup, and smart `SelectionActionBar` `Group ↔ Ungroup` toggling; expanded clickable card/tile Flow detection + `Shift+Click` whole-screen wiring + Liquid Glass `FlowArrowPopover`; and calm **P2** 3-Island Prototype Mode with `Connected | Explore | All` underline filtering, monochrome bottom stepper dock, and actionable `Hotspots (0)` → `Wire elements in Flow (F)` popover ([spec](specs/sections-flows-prototype-overhaul/spec.md)).
- **Persistent Notes, Live Agent Hub & Interactive Quick Tour (`v4.2` — Spec C):** SQLite-persisted resizable `Note (N)` cards (`board_notes` + REST + WS + `get_board_feedback` `notes` visibility) with 4 paper tints, `S/M/L` typography, and live `W × H px` readout; session-aware `3_500 ms` burst-smoothed `AgentActivityTracker` + 2-tab (`Activity` / `Setup`) `340 px` Agent Hub Drawer; and 4-step animated **Quick Tour Modal** (`? → Quick Tour`) paired with persistent First-Visit Mode Tips ([spec](specs/notes-agent-hub-quick-tour/spec.md)).
- **Multi-Spec Boards & Authoritative Code Handoff (`v4.3`):** SQLite `board_sections` (`update_board({ section })`, `list_artboards({ sectionId?, status? })`, atomic `create_artboard({ sectionId })`, REST/WS sync + idempotent `localStorage` migration), per-artboard `draft` / `decided` status with non-destructive **"Set Decided only"** promotion, scoped & asset-materialized `export_handoff` / `.zip` (`NOTES.md`, `HANDOFF.md`, SVG CSP sandbox, opt-in previews), and primary **Copy Implement Prompt** `Handoff` split button + 1-click section handoff triggers ([spec](specs/multi-spec-handoff/spec.md)).
- **Live App Compare Viewer:** Purely visual Single View `Live` mode (`Single | 3-Up | Live`) and `Handoff ▾ → Compare with Live App` shortcut comparing Canvas artboards against a loopback `localhost` dev server at locked ephemeral `Desktop` / `Tablet` / `Mobile` viewports (`Side-by-Side`, `Overlay`, `Swipe`), defaulting to an unsandboxed live `<iframe>` for HMR with a 1-click CDP-hardened `POST /api/live-snapshot` Chromium fallback and `localStorage` URL/route persistence ([spec](specs/live-compare-viewer/spec.md)).
- **Cloud Foundations & Performance Prep (Milestone 1):** Dual `local` / `cloud` runtime modes (`GET /api/runtime`, DB-backed `GET /api/health`, mode-aware Host/Origin/Sec-Fetch-Site security, capability-gated local-FS/Chromium routes), SigV4 `S3AssetStore` + `assetBaseUrl` resolution, strict artboard cloud CSP + public `https://` Live Compare validator, zero-HTTP `artboard:layout`/`artboard:deleted` WS deltas + single-artboard `GET /api/artboards/:id` sync, scoped gzip compression, and compiled `pnpm build:server` + multi-stage Docker/Caddy/Litestream VPS stack ([spec](specs/cloud-foundations-prep/spec.md)).
- **Cloud Auth, Tenant Isolation & MCP Tokens (Milestone 2A):** Built-in GitHub and Google OAuth 2.0 PKCE sign-in (`/auth/*`, `OPEN_CANVAS_ALLOWED_EMAILS` allowlist) with SQLite sliding sessions (`oc_session`), strict personal-workspace tenant isolation across REST, `/ws` (`4401` logout/expiry close), `AgentActivityTracker`, and all 15 MCP tools/prompts, workspace-scoped Personal Access Tokens (`oc_pat_...`) + `stdio-bridge.ts --token` for `POST /mcp`, atomic board/artboard/200 MB asset/PAT quotas + separated HTTP rate limits, and cloud Sign-In, Account Menu, and Agent Hub PAT UI ([spec](specs/cloud-auth-tenancy/spec.md)).
- **Cloud Guest Playground & Zero-Signup MCP (Lean Milestone 2B):** Anonymous 24-hour Guest workspace (`POST /api/auth/guest`, `OPEN_CANVAS_GUEST_ENABLED`) seeded with an interactive starter board, 1 lifetime Guest MCP token, strict `1`-board / `8`-artboard / `0 B` binary upload / `60 req/min` / hourly per-IP quotas, 15-minute expired-guest sweeper, top-bar `GuestStatusMenu` + upload prompts, and in-place OAuth upgrade keeping connected coding agents alive ([spec](specs/cloud-guest-playground/spec.md)).
- **Cloud Plans, Shareable Links, Stakeholder Commenting & Asset GC (Milestone 3A):** `free` (`3` boards, `15` artboards/board, `50 MiB` assets, `3` PATs, `120 req/min`) and `pro` (`100` boards, `100` artboards/board, `5 GiB` assets, `20` PATs, `240 req/min`) plans with `OPEN_CANVAS_PRO_EMAILS` reconciliation and non-destructive downgrades; owner-managed `board_shares` links (`/s/:token`) with dual Read-Only Canvas and Clickable Prototype viewer; name-only external stakeholder commenting (`POST /api/shares/:token/comments`) with live `/ws` and MCP `get_board_feedback` attribution; and orphan asset GC + immediate delete-hook quota refunds across local disk and S3/R2 ([spec](specs/cloud-plans-sharing/spec.md)).
- **Cloud Team Workspaces, RBAC, Invitations & Live Presence (Milestone 3B):** Pro owners can create up to `5` `team` workspaces (`plan = 'pro'`) with `owner` / `editor` / `viewer` RBAC across REST, `/ws`, and `/mcp`; reusable `/invite/:token` links plus optional Resend email invites; workspace-scoped PATs auto-revoked on demotion or removal; and live board presence avatars with soft `<Name> editing` badges ([spec](specs/cloud-team-workspaces/spec.md)).
- **Automated Cloud VPS Deployment & Ops Skill:** Idempotent Ubuntu 24.04 VPS bootstrap (`deploy/bootstrap-vps.sh`), split-job GitHub Actions CD (`.github/workflows/deploy.yml` + Node 24 CI parity) pushing `linux/amd64` images to private GHCR and deploying via `deploy/deploy-release.sh` with isolated `DOCKER_CONFIG`, container + HTTPS `/api/health` verification, automatic immutable-digest rollback, opt-in Litestream `backups` Compose profile, and on-demand `.agents/skills/deploy-cloud/SKILL.md` ops runbook ([spec](specs/cloud-deploy-automation/spec.md)).
- **Cloud Vision Sidecar (Milestone 4):** Opt-in hardened headless Chromium sidecar (`Dockerfile.vision`, `open-canvas-vision` `profiles: ["vision"]`) behind a bearer-authenticated HTTP API restoring Pro-only rendered artboard screenshots, computed WCAG/DOM audits, PDF page previews, and handoff previews in cloud mode with inline `/oc-assets/*` bundling, per-workspace rate limits, graceful non-Pro/outage fallback, and paired GHCR/rollback deploy automation ([spec](specs/cloud-vision-sidecar/spec.md)).

## MCP Integration & Repo Guardrails

- **MCP Gateway & Onboarding:** Stateless Streamable HTTP `/mcp`, thin `stdio` bridge (`src/mcp/stdio-bridge.ts`), and in-app **Connect Agent** drawer with client configs and `SKILL.md`.
- **Guardrails & Local Observability:** `@biomejs/biome` lint/format, tracked `.githooks/pre-commit`, directory-scoped test tiers (`test:unit`, `test:integration`, `test:e2e`), `page.evaluate` callback guardrail, route-aware REST JSON/base64 payload caps, `pnpm dev` with `.logs/dev-server.log`, and `/api/health` `startedAt` ([spec](specs/repo-hardening-and-hygiene/spec.md)).
- **Modular MCP & Client Architecture:** Domain-scoped MCP registration modules (`src/server/mcp/{helpers,tools-boards,tools-artboards,tools-feedback,prompts}.ts`) and focused client interaction hooks/overlays (`src/client/hooks/*`, `src/client/components/Canvas*.tsx`, `src/client/lib/canvas-menus.tsx`) ([spec](specs/client-mcp-refactor/spec.md)).
