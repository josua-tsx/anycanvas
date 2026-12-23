---
repos: [open-canvas (greenfield)]
base: none (greenfield)
created: 2026-12-05
status: ready
---

# Open Canvas

## Problem and Users

Developers and small product teams using AI coding agents outside Claude's ecosystem (such as Antigravity, Cursor, and local models behind MCP harnesses) cannot use Claude Design to visually generate, compare, and iterate on live UI mockups. Today they fall back to flat screenshots, ad-hoc local HTML files, or single-model silos with no structured way to pin visual feedback or hand design decisions back to their coding agent. Open Canvas gives them a local-first, model-agnostic visual canvas where any MCP-capable agent can push live HTML/Tailwind artboards, receive pinned element comments and token tweaks, and export structured handoff bundles—with a clean path to host for up to 100 concurrent users later.

## Existing Alternatives

| Product | What it does | Why we are still building |
| --- | --- | --- |
| **Claude Design** | Multi-artboard HTML/CSS/JS canvas with tweak sliders, inline comments, `DESIGN.md`, and Claude Code handoff. | Locked to Anthropic's Claude ecosystem; cannot be driven by Antigravity, Cursor, or local models. |
| **Doop** | Open-source self-hosted MCP canvas for coding agents via Docker/Postgres. | Heavier Docker/Postgres operational footprint for a quick local-first setup; lacks lightweight zero-container startup and built-in multi-model comparison badges. |
| **Paper (`paper.design`)** | Code-native HTML/Tailwind canvas with an MCP server for Cursor and Claude Code. | Hosted proprietary service; does not offer a local-first offline workflow with swappable storage. |
| **OpenDesign** | Local-first `DESIGN.md` MCP/CLI ecosystem across 20+ agents. | Centered on design-system sync rather than a tactile multi-model canvas with live CSS-variable sliders, inline text edits, and side-by-side comparison. |
| **Onlook** | Open-source visual editor bound directly to a live React/Next.js codebase. | Requires an existing React/Next.js repo; unsuitable for framework-agnostic rapid mockup exploration before coding starts. |

## Scope

- **First version (v1 — usable within 1 week):** Local-first multi-board visual canvas, Streamable HTTP MCP server plus thin `stdio` bridge, sandboxed offline-capable HTML+Tailwind artboard renderer, element-pinned comments, live `:root` CSS-variable tweak panel, inline text editing, `DESIGN.md` support, version snapshots with revert, multi-model attribution badges with 2-up Compare mode, and 1-click handoff export.
- **Later (v2):** Hosted multi-user deployment (≤100 concurrent users) swapping `CanvasStore` to Convex, user authentication, shareable board URLs, multiplayer presence/cursors, built-in BYOK/Ollama chat sidebar calling the same canvas mutations, and MCP resource push notifications.
- **Out of scope:** Vector drawing tools (Figma-style paths/boolean ops), direct two-way AST editing of production React/Next.js repos, built-in LLM billing or API-key proxying in v1, and static image-to-code generation.

## Functional Requirements

### Boards & Design System
- **FR-1:** A user can create, rename, switch between, and delete boards in the local workspace; deleting a board removes its artboards, version snapshots, and comments.
- **FR-2:** A user or MCP agent can view and edit a board's `DESIGN.md` text and shared `:root` CSS tokens, which are automatically injected into every artboard rendered on that board.
- **FR-3:** A user can optionally link a board to a local `DESIGN.md` file path on disk and refresh from it; the server reads only regular files (`stat.isFile()`) up to `256 KB` of valid UTF-8 and rejects missing, non-regular, unreadable, non-UTF-8, or oversized paths with a clear error while preserving existing board content.

### Canvas & Artboard Rendering
- **FR-4:** A user can pan and zoom an infinite canvas displaying multiple artboards side-by-side, drag artboards to reposition them, and switch each artboard between Desktop (`1280px`), Tablet (`768px`), and Mobile (`390px`) viewport widths; artboards created without explicit `x`/`y` auto-place to the right of the rightmost existing artboard with a `64px` gap.
- **FR-5:** When an MCP agent creates, updates, or deletes an artboard, every open browser tab viewing that board reflects the change automatically over WebSocket without a manual page reload.
- **FR-6:** `Artboard.html` accepts either a full HTML document or a `<body>` fragment without mutating stored source; at render time the sandboxed runtime shell extracts `<head>` styles and `<body>` markup, strips external Tailwind/Lucide CDN `<script>` tags, injects local `@tailwindcss/browser` (`dist/index.global.js`), local Lucide UMD (`lucide` `dist/umd/lucide.min.js` + `lucide.createIcons()`), CSS token layers, and the bridge script, and displays an optional `agent` + `model` badge.
- **FR-7:** A user can select two artboards on a board and open a side-by-side Compare mode locked to the same viewport preset to evaluate outputs from different models or iterations.

### Visual Feedback & Direct Tweaks
- **FR-8:** A user can enter comment mode, click any rendered element inside an artboard, and submit a pinned comment storing the element's CSS selector, short text snippet, and relative coordinates; pins resolve by `selector` bounding box first and fall back to `(xPct, yPct)` relative to the rendered document box if the selector no longer matches or viewport width changes, and empty or whitespace-only comments are rejected.
- **FR-9:** A user can adjust detected `:root` CSS variables (colors, border radius, spacing, font scale) through a live Tweak Panel with zero page reload and save them to either `Artboard.tokensCss` (artboard override) or `Board.tokensCss` (board-wide), applied in deterministic cascade order `artboard <style>` → `Board.tokensCss` → `Artboard.tokensCss`.
- **FR-10:** A user can double-click static text elements inside an artboard to edit copy inline; committing sends a targeted patch (`{ selector, nodePath, oldText, newText }`) applied to stored `Artboard.html` via an HTML parser (`parse5`) as a new version without serializing live iframe DOM, and rejects with a clear warning if the node was dynamically generated by JS and cannot be mapped to source HTML.
- **FR-11:** A user can click **"Copy Feedback Prompt"** to copy a concise clipboard prompt containing the active board ID, open comment count, and active `Board.tokensCss` plus any per-artboard `Artboard.tokensCss` overrides for pasting into any agent chat.

### Versioning & Handoff
- **FR-12:** Every HTML mutation (from an MCP agent or inline edit) automatically records an immutable version snapshot; a user can inspect previous versions of an artboard and revert to any prior version in one click (reverting to an unknown version ID is rejected with a not-found error).
- **FR-13:** `export_handoff({ boardId, artboardIds? })` returns a structured JSON payload (`{ board, designMd, tokensCss, artboards: [{ id, title, html, tokensCss, source, versionNumber }], resolvedComments }`), and the browser 1-click export downloads a `.zip` archive (`DESIGN.md`, `tokens.css`, `<artboard-slug>.html` appending `-<short-id>` on duplicate slugs, `manifest.json`) built from that same payload.

### MCP Integration & Onboarding
- **FR-14:** Any MCP client can connect to the local server over Streamable HTTP (`/mcp`) or via the bundled thin `stdio` bridge CLI and call board, design-system, artboard, feedback, and handoff tools against the same live state.
- **FR-15:** MCP tool calls with missing required arguments, unknown `boardId`/`artboardId`/`commentId`, invalid viewport presets, or HTML payloads exceeding `512 KB` are rejected with structured MCP error responses without corrupting stored state.
- **FR-16:** A user can open an in-app **"Connect Agent"** drawer to copy ready-to-paste MCP configs for Antigravity, Cursor, Claude Code, and generic `stdio` clients, plus copy or download a bundled `SKILL.md` / agent rule snippet.

### Canvas Pro Tools, Media & Motion Controls (v1.1)
- **Canvas Pro Tools & Board Notes:** Multi-step Undo/Redo (`⌘Z`/`⇧⌘Z`), Command Palette (`⌘K`), Context Menus, floating `SelectionActionBar`, Single View modal, Shortcuts modal (`?`), Flow Sections (`S`), Lock/Unlock (`⌘L`), Draw Artboard (`A`), and movable/editable freeform board text notes (`T` on empty canvas) with size/color controls.
- **Animation Pause-by-Default:** Sandboxed artboard iframes pause CSS animations by default (`<style data-open-canvas-layer="animation-control">`) on the canvas and resume when toggled globally, per-artboard via context menu, in `Interact` (`I`) mode, or in Single View.
- **Local Screenshot Assets:** Users can paste (`⌘V`) or drag-and-drop images onto the canvas; images are uploaded to `POST /api/assets` (up to `10 MB`), SHA-256 deduplicated under `~/.open-canvas/assets/`, and served from `/oc-assets/:filename` for offline rendering inside sandboxed artboards.

## Non-Functional Requirements

- **Performance / latency:**
  - Live WebSocket propagation from an MCP write to browser re-render completes in `< 250 ms` on localhost (excluding iframe script execution).
  - Live `:root` token slider drags update artboard preview styles at interactive frame rates (`< 50 ms` per update) without server round-trips; saving persists on release/confirm.
  - Boards with more than `12` artboards automatically virtualize/lazy-mount off-screen iframes so memory usage stays bounded.
- **Reliability / offline:**
  - Core rendering (Tailwind CSS via locally bundled `@tailwindcss/browser` `dist/index.global.js`, verified via npm/web lookup, plus locally bundled Lucide icons) works 100% offline with zero required external CDNs. External Google Fonts load opportunistically when online and fall back cleanly to system fonts offline.
  - All durable state survives local server restarts without data loss.
- **Privacy / security:**
  - Every artboard renders inside `<iframe sandbox="allow-scripts">` (opaque origin; no `allow-same-origin`), preventing AI-generated JS from reading parent app cookies, `localStorage`, or DOM. Parent `postMessage` handlers verify `event.source === iframeRef.contentWindow` for the matching artboard and accept inline-edit commits only while edit mode is active.
  - Local server binds to `127.0.0.1` by default and enforces localhost `Host` allowlist middleware on all routes with route-aware `Origin` checks (returning HTTP `403` on violations):
    - State-changing REST (`POST`/`PUT`/`PATCH`/`DELETE`) and WebSocket upgrades require an allowlisted localhost `Origin` (rejecting absent `Origin`, `Origin: null`, and non-localhost origins).
    - Read-only REST (`GET`/`HEAD`, excluding `/vendor/*`) allows absent `Origin` for same-origin browser reads while rejecting `Origin: null`, non-localhost `Origin`, and `Sec-Fetch-Site: cross-site` (and sets `X-Content-Type-Options: nosniff` with no `Access-Control-Allow-Origin`).
    - `/mcp` allows absent `Origin` for non-browser CLI/MCP clients while rejecting `Origin: null` and non-localhost origins.
    - Read-only `GET`/`HEAD` `/vendor/*` and `/oc-assets/*` routes are exempt from both `Origin: null` and `Sec-Fetch-Site: cross-site` rejection (enforcing only the localhost `Host` allowlist and `GET`/`HEAD` method check, with `Access-Control-Allow-Origin: *`, `Cross-Origin-Resource-Policy: cross-origin` on `/oc-assets/*`, and `X-Content-Type-Options: nosniff`) so opaque-origin sandboxed iframes can load local Tailwind/Lucide scripts and uploaded screenshot assets.
- **Cost / scale:**
  - v1 runs at `$0` infrastructure cost on the user's machine.
  - Future hosted v2 target is `≤ 100` concurrent users. Verified via Convex documentation lookup: Convex Free/Starter allows `1,000` concurrent sessions (`16` concurrent queries, `64` concurrent actions; Free tier caps at `1M` monthly function calls), which covers the v2 ceiling provided edits are checkpointed on save rather than streamed per token.
- **Platform:**
  - Requires `Node.js >= 22.13` (verified local environment is `v24.19.0`; enables built-in `node:sqlite` without native C++ addons). `ASSUMPTION:` Runs on macOS/Linux/Windows with a modern Chromium, Safari, or Firefox desktop browser. Mobile browser editing is `Open` (not targeted in v1).

## Architecture

```mermaid
flowchart LR
    user(["User (Browser)"]) --> ui["Canvas Web App"]
    ui <--> iframe["Sandboxed Artboard Runtime (iframe)"]
    ui <-->|"HTTP + WS"| server["Local Canvas Server"]
    iframe -->|"CORS /vendor/*"| server
    httpAgent(["HTTP MCP Agents (Antigravity/Cursor)"]) -->|"/mcp"| mcp["MCP Gateway"]
    stdioAgent(["stdio-only Local Agents"]) --> bridge["Thin stdio Bridge"]
    bridge -->|"/mcp"| mcp
    mcp --> store["CanvasStore Adapter"]
    server --> store
    store --> disk[("SQLite DB (WAL)")]
    server -.->|"Optional read"| repoDesign[("Linked Repo DESIGN.md")]
```

- One local Node process runs the **Local Canvas Server** and stateless **MCP Gateway** on the same port (default `4321`), keeping web UI updates and multi-agent MCP calls synchronized through a single `CanvasStore`.
- Each artboard executes untrusted AI-generated HTML/JS inside an opaque-origin **Sandboxed Artboard Runtime** iframe that fetches local Tailwind/Lucide assets over localhost CORS and talks to the parent UI exclusively via verified `postMessage`.
- Both **HTTP MCP Agents** and **stdio-only Local Agents** (via the SDK-based **Thin stdio Bridge**, targeting `--url` / `OPEN_CANVAS_URL`) hit the same stateless `/mcp` endpoint so multiple agents can collaborate on one live board without duplicating state.

### Component Responsibilities

- **Canvas Web App** (React + Vite + TypeScript + Tailwind): Owns direct-DOM GPU pan/zoom viewport (`applyCameraToDom` with idle React commit), artboard layout/Single View/Compare mode, Pro tools (Undo/Redo, Command Palette, Context Menus, SelectionActionBar, Sections, Locks, movable freeform text notes), animation play/pause toggles, Tweak Panel UI, Comment UI, `event.source`-verified `postMessage` handling, "Copy Feedback Prompt", "Connect Agent" drawer, `.zip` handoff download, and WebSocket client state. Does *not* own durable database storage, MCP protocol handling, or local filesystem access. Carries **FR-1, FR-2, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-10, FR-11, FR-12, FR-13, FR-16**.
- **Sandboxed Artboard Runtime** (`<iframe sandbox="allow-scripts">` + injected bridge script): Owns render-time HTML normalization (stripping external Tailwind/Lucide CDN tags without mutating stored source), isolated HTML/Tailwind/Lucide rendering, `animation-control` CSS pause/resume layer, element hover/pick inspection, live `:root` CSS variable preview, targeted inline text patch emission, and runtime JS error capture. Does *not* own persistence, parent app state, or backend API access. Carries **FR-6, FR-8, FR-9, FR-10**.
- **Local Canvas Server** (Node + Hono + `ws`): Owns `Origin`/`Host` allowlist middleware, REST endpoints for the browser UI, HTML source patching (`parse5`) for inline text edits, static `/vendor/*` serving (`@tailwindcss/browser` and `lucide` UMD with `Access-Control-Allow-Origin: *`), SHA-256 deduplicated local image upload/serving (`POST /api/assets`, `/oc-assets/:filename`), WebSocket change broadcast, Handoff Bundle assembly, and validated regular-file `DESIGN.md` reads. Does *not* own LLM inference or iframe DOM inspection. Carries **FR-1, FR-2, FR-3, FR-5, FR-10, FR-12, FR-13**.
- **MCP Gateway & Thin `stdio` Bridge** (`@modelcontextprotocol/sdk` stateless `WebStandardStreamableHTTPServerTransport` at `/mcp` + `StdioServerTransport`/`StreamableHTTPClientTransport` CLI bridge): Owns stateless Streamable HTTP MCP transport (`sessionIdGenerator: undefined`), tool schema validation, structured error responses, and `stdio`-to-HTTP bridging via `--url` / `OPEN_CANVAS_URL`. Does *not* own storage internals (calls `CanvasStore` directly). Carries **FR-14, FR-15**.
- **`CanvasStore` Adapter** (Convex-shaped reactive query/mutation interface backed by built-in `node:sqlite` in v1): Owns all durable entity CRUD, atomic version snapshot creation, idempotency enforcement, cascade deletes, and change-event emission. Does *not* own HTTP/WebSocket framing or UI presentation. Carries **FR-1, FR-2, FR-3, FR-8, FR-9, FR-10, FR-12, FR-13, FR-14, FR-15**.

## Data Model

### Core Entities & Ownership

`CanvasStore` is the single owner of all durable entity state below, stored solely in a local SQLite database (`~/.open-canvas/canvas.db` in WAL mode) with no live `.html`/`DESIGN.md` disk mirroring in v1 (files are exported on demand via `export_handoff`), while uploaded screenshot binaries are stored under `~/.open-canvas/assets/`. The **Canvas Web App** owns ephemeral client UI state (camera pan/zoom, active tool mode, hover highlight, selected compare pair) plus per-board client metadata in `localStorage` (`lockedIds`, `sections`, `textNotes`).

- **`Board`**: `id`, `name`, `designMd`, `linkedDesignMdPath` (nullable), `tokensCss`, `createdAt`, `updatedAt`.
- **`Artboard`**: `id`, `boardId` (FK → `Board`), `idempotencyKey` (nullable; unique on `(boardId, idempotencyKey)`), `title`, `html`, `tokensCss` (nullable per-artboard override), `x`, `y`, `width`, `height`, `viewportPreset` (`desktop | tablet | mobile`), `source` (`{ agent?: string, model?: string }`), `currentVersionId` (FK → `ArtboardVersion`), `createdAt`, `updatedAt`.
- **`ArtboardVersion`**: `id`, `artboardId` (FK → `Artboard`), `versionNumber`, `html`, `note` (nullable), `source` (`{ agent?: string, model?: string }`), `createdAt`.
- **`Comment`**: `id`, `boardId` (FK → `Board`), `artboardId` (FK → `Artboard`), `selector`, `elementSnippet`, `xPct`, `yPct`, `body`, `status` (`open | resolved`), `createdAt`, `resolvedAt` (nullable).

### Invariants

- Every `Artboard` has at least one `ArtboardVersion`, and `Artboard.currentVersionId` always references an existing `ArtboardVersion` belonging to that same `Artboard`.
- Every mutation to `Artboard.html` (whether from MCP `update_artboard`, inline text edit, or revert) writes a new immutable `ArtboardVersion` before advancing `currentVersionId`, so prior states are never overwritten.
- Calling `create_artboard` with an existing `(boardId, idempotencyKey)` returns the existing `Artboard` unchanged without appending a new `ArtboardVersion`.
- `Artboard.html` size must not exceed `512 KB`; `Comment.body` must be non-empty after trimming.
- Deleting a `Board` atomically deletes all child `Artboard`, `ArtboardVersion`, and `Comment` records inside a SQLite transaction.
- Deleting an `Artboard` atomically deletes its `ArtboardVersion` and `Comment` records inside a SQLite transaction.

### MCP Tool Surface (v1)

- `list_boards` / `create_board` — list boards or create a new board (with optional `designMd` and `tokensCss`).
- `get_design_system` / `update_design_system` — read or update a board's `DESIGN.md` and shared `Board.tokensCss`.
- `list_artboards` / `get_artboard` — list artboard metadata or fetch full HTML, parent `Board.tokensCss`, per-artboard `Artboard.tokensCss`, and version metadata for one artboard.
- `create_artboard` / `update_artboard` / `delete_artboard` — create (with optional `x`, `y`, `idempotencyKey`, `tokensCss`, `source`), update (recording a new version and optional `tokensCss`, `source: { agent, model }`, `note`), or remove an artboard.
- `get_board_feedback` — return all `open` comments (with selectors, snippets, and artboard IDs) plus `Board.tokensCss` and any per-artboard `Artboard.tokensCss` overrides.
- `resolve_comment` — mark a comment `resolved` after the agent applies the requested change.
- `export_handoff` — accept `{ boardId, artboardIds? }` and return the structured JSON handoff payload (`board`, `designMd`, `tokensCss`, selected `artboards`, and `resolvedComments`).

## Key Decisions and Tradeoffs

| Decision | Chosen | Instead of | Why | Cost |
| --- | --- | --- | --- | --- |
| **AI integration in v1** | MCP-first Agent Canvas | Built-in multi-model BYOK chat app | Works immediately with Antigravity, Cursor, Claude Code, and local MCP harnesses without duplicating LLM billing or API-key management. | Cannot prompt an AI directly inside the browser without an MCP agent connected until v2. |
| **Deployment sequence** | Local-first v1 behind swappable `CanvasStore` → Convex hosted v2 | Convex cloud backend from Day 1 | Ships inside a 1-week budget with zero auth/CORS/cloud plumbing, 100% offline support, and direct local `DESIGN.md` access. | Requires writing a Convex `CanvasStore` implementation and auth layer when moving to hosted v2. |
| **Artboard code format** | Self-contained HTML + Tailwind + lightweight JS in `sandbox="allow-scripts"` iframe | React/TSX + shadcn via in-browser bundler (Sandpack / esbuild-wasm) | Instant multi-artboard rendering, framework-agnostic output, and far higher reliability across smaller/local models; matches Claude Design's HTML-first prototyping model. | Production implementation requires the coding agent to translate approved HTML mockups into the repo's target framework. |
| **MCP transport** | Stateless Streamable HTTP (`/mcp`) + SDK-based `stdio` bridge | `stdio`-only MCP server | Lets multiple agents hit one live local canvas simultaneously, survives server restarts without broken sessions, and maps 1:1 to a hosted remote MCP server in v2. | Requires the local server to be running when `stdio` clients connect. |
| **Agent feedback loop** | Pull-based MCP tools + 1-click "Copy Feedback Prompt" | Server-pushed unsolicited MCP prompts/notifications | Works uniformly across Antigravity, Cursor, Claude Code, and local harnesses today regardless of push support. | User triggers each agent revision pass with one short message or paste in their agent chat. |
| **Styling asset delivery** | Locally bundled `@tailwindcss/browser` + Lucide icons served with CORS | External CDNs (`cdn.tailwindcss.com`, `unpkg`) | Guarantees 100% offline reliability and eliminates CDN latency across multi-artboard reloads. | Slightly larger npm package footprint; each mounted iframe runs client-side Tailwind JIT compilation. |
| **Workspace model** | Multi-board local workspace with optional linked `DESIGN.md` | Strictly repo-embedded `.design-canvas/` folder | Supports brainstorming before a repo exists and maps cleanly onto a hosted multi-project app in v2. | Mockups are not automatically git-tracked inside a target code repo unless exported. |
| **Pan/zoom canvas engine** | Custom lightweight CSS `transform: translate3d(...) scale(...)` canvas | `@xyflow/react` | Zero heavy graph dependencies and full control over iframe pointer-event gating during pan/zoom. | Must implement basic pan/zoom/drag math directly. |
| **Concurrent agent write policy** | Last-write-wins with every write preserved as an immutable `ArtboardVersion` | Strict optimistic locking via `expectedVersionId` | Simplest MCP contract and never drops an agent's output (users can inspect or revert either version). | Rapid simultaneous edits to one frame require manual version inspection if both wanted to merge. |
| **Linked `DESIGN.md` sync direction** | One-way read/refresh from disk into the board | Two-way write-back to repo `DESIGN.md` | Prevents accidentally mutating a user's git repository without explicit consent. | Edits made inside the board's Design System panel must be copied/exported back to the repo manually. |

## Failure Modes and Mitigations

| Failure | User impact | Detection and recovery |
| --- | --- | --- |
| **AI pushes malformed HTML or throwing inline JS** | Artboard renders partially or throws runtime exceptions inside the iframe. | Injected iframe bridge captures `window.onerror` and `unhandledrejection`, posts error details to the parent UI, displays a non-blocking error banner on the frame, and offers a 1-click **"Revert to Previous Version"** action. |
| **Local server crashes or restarts mid-session** | Canvas loses live sync temporarily; edits cannot save while down. | SQLite WAL mode ensures atomic commits so no half-written board state persists. Browser WebSocket auto-reconnects with exponential backoff and re-fetches full board state; stateless `/mcp` lets connected MCP clients resume on their next call without restarting the agent. |
| **Linked local `DESIGN.md` is moved, deleted, or unreadable** | Refreshing from disk fails. | Server returns a clear error banner in the board's Design System panel, keeps the last cached `Board.designMd` intact, and lets the user relink or unlink the path. |
| **Concurrent writes or retried MCP calls from agents** | Two agents edit the same artboard simultaneously, or a retried `create_artboard` creates a duplicate. | Every HTML update appends an immutable `ArtboardVersion` so no agent's output is permanently lost (users can inspect or revert either version). `create_artboard` accepts an optional `idempotencyKey` (unique per board) so retries return the existing frame unchanged without creating a duplicate or new version. |
| **Browser offline / external Google Fonts unreachable** | Custom web fonts do not load. | Locally served Tailwind and Lucide assets continue rendering normally; CSS font stacks fall back cleanly to system UI fonts without blocking frame load. |
| **`stdio` bridge launched while local server is not running** | `stdio`-only agent cannot reach `/mcp`. | Bridge reads `--url` / `OPEN_CANVAS_URL` (default `http://127.0.0.1:${PORT ?? 4321}/mcp`) and fails fast with an actionable MCP error naming the unreachable URL rather than hanging silently. |
| **Default port (`4321`) already in use** | Server startup fails to bind. | Startup detects `EADDRINUSE`, reports the conflict clearly, and honors a `PORT` env override (`PORT=4322`) reflected dynamically in the "Connect Agent" snippets and `stdio` bridge defaults. |
| **Board grows beyond 12 artboards** | High browser tab memory and sluggish pan/zoom from many active iframes. | Canvas virtualizes off-screen artboards beyond `12` frames, unmounting distant iframes and showing lightweight placeholder cards until scrolled into view. |

## Testing Seams

- **Day-0 Technical Probe (run before building the full canvas):** Serve local `@tailwindcss/browser` (`dist/index.global.js`) and `lucide` UMD (`dist/umd/lucide.min.js`) from Hono with `Access-Control-Allow-Origin: *` into an opaque-origin `<iframe sandbox="allow-scripts" srcdoc="...">`, verify Tailwind classes and Lucide icons render offline without console/CSP errors, and verify `event.source`-verified `postMessage` element picking across 12 simultaneous iframes.
- **`CanvasStore` contract tests:** Run against a real temporary SQLite DB file via `node:sqlite` (never mocked) verifying cascade deletes, immutable version snapshots, revert semantics, `512 KB` payload rejection, empty comment rejection, and strict `(boardId, idempotencyKey)` idempotency.
- **Server security & MCP integration tests:** Start the real local HTTP server and verify route-aware `Origin`/`Host` `403` rejections (same-origin `GET` allowed without `Origin`, `Sec-Fetch-Site: cross-site` rejected on non-vendor REST, state-changing REST & WS require localhost `Origin`, `Origin: null` rejected on REST/WS/`/mcp`, while `GET`/`HEAD` `/vendor/*` allows both `Origin: null` and `Sec-Fetch-Site: cross-site` under the localhost `Host` allowlist), `FR-3` regular-file + `256 KB` UTF-8 validation, stateless `/mcp` recovery across a real server restart, and the full `@modelcontextprotocol/sdk` HTTP + `stdio` bridge loop (`create_board` → `create_artboard` → comment → `get_board_feedback` → `update_artboard` → `resolve_comment` → `export_handoff`).
- **Browser / iframe E2E tests (Playwright):** Run against the live local server with external network requests blocked (offline test) to verify pan/zoom, viewport switching, auto-stagger placement, live WebSocket reload on MCP update, element-pinned comment capture + fallback positioning, `:root` CSS-variable cascade & slider updates, targeted `parse5` inline text edit persistence (plus dynamic-node warning), broken-JS error banner + revert, `.zip` handoff download, and 2-up Compare mode. Do *not* mock iframe sandboxing or `postMessage`.

## Open Decisions

None.

## Build Slices

- [x] **Slice 0** `[normal]` `deep` — Day-0 Probe, NFR-Offline, NFR-Sec-Iframe (`pnpm typecheck && pnpm test:probe`)
- [x] **Slice 1** `[tdd]` `deep` — FR-1, FR-2, FR-4, FR-8, FR-12, FR-15, NFR-Durable (`pnpm typecheck && pnpm test:store`)
- [x] **Slice 2** `[tdd]` `deep` — FR-1, FR-2, FR-3, FR-5, FR-12, NFR-Sec-Server, NFR-Perf-WS, NFR-Port (`pnpm typecheck && pnpm test:server`)
- [x] **Slice 3** `[tdd]` `deep` — FR-13, FR-14, FR-15, NFR-Durable (`pnpm typecheck && pnpm test:mcp`)
- [x] **Slice 4** `[tdd]` — FR-6, FR-9, FR-10, FR-13 (`pnpm typecheck && pnpm test:html`)
- [x] **Slice 5** `[normal]` — FR-1..FR-7, FR-12, NFR-Sec-Iframe, NFR-Error-Recovery, NFR-Perf-Virt, NFR-Offline (`pnpm typecheck && pnpm build && pnpm test:e2e:canvas`)
- [x] **Slice 6** `[normal]` — FR-8..FR-11, NFR-Perf-Slider (`pnpm typecheck && pnpm build && pnpm test:e2e:feedback`)
- [x] **Slice 7** `[normal]` — FR-13, FR-16 (`pnpm typecheck && pnpm build && pnpm test:all`)

## Cloud Tenancy & Route Architecture (Milestone 2A)

- **Domain-split REST routes:** `src/server/routes.ts` is a thin registrar delegating to domain modules under `src/server/routes/` (`context.ts`, `boards.ts`, `artboards.ts`, `artboards-compiled-css.ts`, `thumbnails.ts`, `feedback.ts`, `flows.ts`, `assets.ts`).
- **Fast MCP sync & zero-reload iframe patching:** Server WebSocket broadcasts attach enriched entity payloads (`src/server/ws-payload.ts`) coalesced on the client (`src/client/lib/board-sync-batch.ts`), `src/server/routes/artboards-compiled-css.ts` serves batched `GET /api/boards/:boardId/compiled-css?items=...` backed by a candidate-keyed Tailwind v4 cache + `@theme` LRU (`32`) + boot/post-commit prewarm, and static artboard updates morph in-place without reloading the iframe (`src/client/lib/artboard-patch-plan.ts`, `src/client/lib/iframe-bridge-patch.ts`, `src/client/hooks/useArtboardLivePatch.ts`; scripted artboards reload on HTML body edits).
- **Store-level secondary-ID tenancy:** `SqliteCanvasStore` (`sqlite-boards-artboards.ts`, `sqlite-assets-flows.ts`, `sqlite-feedback.ts`) enforces that cross-workspace secondary IDs (`decidedArtboardId`, `prototypeStartArtboardId`, `sectionId`, `fromArtboardId`, `toArtboardId`, `targetArtboardIds`) throw `StoreError('NOT_FOUND')` at the persistence boundary.
- **Static route & boundary guardrails:** `tests/unit/route-tenancy-guardrail.test.ts` enforces `getRequestPrincipal(c)` on all non-public `/api/*` routes and line ceilings on `routes.ts` / `routes/*.ts`; `pnpm typecheck` checks both root `tsconfig.json` and `tsconfig.server.json --noEmit`.
- **Canonical cloud test fixture:** New cloud server, MCP, and E2E tests should reuse `CLOUD_TEST_OAUTH_ENV` and `createCloudTestSession` from `tests/helpers/cloud-auth.ts`.

## Feature Specs

For the concise cross-release overview, see [docs/features.md](features.md).

- [Output Quality Engine (v2.0)](specs/output-quality-engine/spec.md) — `status: shipped` (`AC-1` superseded by `source-first-design-system`)
- [Quality & Auto-Vision Loop (v2.1a)](specs/quality-auto-vision-loop/spec.md) — `status: shipped`
- [Source-First Design System & Output-Type Blueprints (v2.1b)](specs/source-first-design-system/spec.md) — `status: shipped` (`AC-7` evolved by `workspace-ux-workflow-overhaul`)
- [Workspace UX/UI & Guided Workflow Overhaul (v3.0 — Spec 1)](specs/workspace-ux-workflow-overhaul/spec.md) — `status: shipped`
- [Agent-Declared Tweaks, Multi-Viewport Compare & Code Peek (v3.1 — Spec 2A)](specs/tweaks-compare-code/spec.md) — `status: shipped`
- [Interactive Flow Connectors & Clickable Prototype Mode (v3.2 — Spec 2B)](specs/interactive-flows-prototype/spec.md) — `status: shipped`
- [Client & MCP Structural Refactor](specs/client-mcp-refactor/spec.md) — `status: shipped`
- [Repo Hardening, Guardrails & Backend Hygiene](specs/repo-hardening-and-hygiene/spec.md) — `status: shipped`
- [Workspace UI Polish, Accessibility & UI/UX Principles (v3.3a)](specs/workspace-ui-polish/spec.md) — `status: shipped`
- [Interactive Flows & Prototype Player UX Redesign (v3.3b)](specs/flows-prototype-ux-redesign/spec.md) — `status: shipped`
- [MCP Token Efficiency & Tool Consolidation (v3.4)](specs/mcp-token-efficiency/spec.md) — `status: shipped`
- [Studio Chrome, Motion & Polish (v4.0 — Spec A)](specs/studio-chrome-motion-polish/spec.md) — `status: shipped`
- [Sections, Flows & Prototype Overhaul (v4.1 — Spec B)](specs/sections-flows-prototype-overhaul/spec.md) — `status: shipped`
- [Persistent Notes, Live Agent Hub & Interactive Quick Tour (v4.2 — Spec C)](specs/notes-agent-hub-quick-tour/spec.md) — `status: shipped`
- [Multi-Spec Boards & Authoritative Code Handoff (v4.3)](specs/multi-spec-handoff/spec.md) — `status: shipped`
- [Live App Compare Viewer](specs/live-compare-viewer/spec.md) — `status: shipped`
- [Cloud Foundations & Performance Prep (Milestone 1)](specs/cloud-foundations-prep/spec.md) — `status: shipped`
- [Cloud Auth, Tenant Isolation & MCP Tokens (Milestone 2A)](specs/cloud-auth-tenancy/spec.md) — `status: shipped`
- [Automated Cloud VPS Deployment & Ops Skill](specs/cloud-deploy-automation/spec.md) — `status: shipped`
- [Cloud Guest Playground & Zero-Signup MCP (Lean Milestone 2B)](specs/cloud-guest-playground/spec.md) — `status: shipped`
- [Cloud Plans, Shareable Links, Stakeholder Commenting & Asset GC (Milestone 3A)](specs/cloud-plans-sharing/spec.md) — `status: shipped`
- [Cloud Team Workspaces, RBAC, Invitations & Live Presence (Milestone 3B)](specs/cloud-team-workspaces/spec.md) — `status: shipped`
- [Cloud Vision Sidecar (Milestone 4)](specs/cloud-vision-sidecar/spec.md) — `status: shipped`
- [Smart Handoff](specs/smart-handoff/spec.md) — `status: shipped`
- [Open Canvas v5 — Spec 1: Backend APIs, Brand Foundation, Shell, Settings & Recovery](specs/v5-foundation-shell-settings/spec.md) — `status: shipped`
- [Open Canvas v5 — Spec 2: Live Agent Cursors, Single View, Inspect, Watch Flow, Visual History & Scoped Handoff](specs/v5-canvas-inspect-handoff/spec.md) — `status: shipped`
- [Open Canvas v5 — Spec 3: Design System Workspace, Agent Hub & Comments Overhaul](specs/v5-design-system-agent-comments/spec.md) — `status: shipped`
- [Open Canvas v5 — Spec 4: Workspace Gallery, Board Management & Team Journeys](specs/v5-workspace-gallery-teams/spec.md) — `status: shipped`
- [Guest-First Studio Auth, Top-Right & Launchpad Redesign, Workspace Account Menu & Toast Polish](specs/guest-studio-chrome-polish/spec.md) — `status: shipped`
- [Open Canvas v5.1 — Track A: Broken UI, Popover Exclusivity & Chrome Hygiene](specs/v51-chrome-hygiene-fixes/spec.md) — `status: shipped`
- [Open Canvas v5.1 — Track B: Sidebar Craft, Portaled Switchers, Low-Tap Chrome & Live Agent Motion](specs/v51-sidebar-switchers-agent-motion/spec.md) — `status: shipped`
- [Open Canvas v5.1 — Track C: Workspace Home Real SPA Routes & Visual Board Gallery](specs/v51-workspace-home-routing-gallery/spec.md) — `status: shipped`
- [Open Canvas v5.1 — Track D: Dropdown-Only Handoff & O02 Try First Discovery](specs/v51-handoff-dropdown-try-first/spec.md) — `status: shipped`
- [Canvas Runtime, Memory & Pan/Zoom Smoothness (Spec 1)](specs/canvas-runtime-performance/spec.md) — `status: shipped`
- [Persistent Thumbnail Cache, Instant `/boards` Cards & Zoom-Out Raster LOD (Spec 2)](specs/canvas-thumbnail-cache-lod/spec.md) — `status: shipped`
- [Workflow & UI Simplification](specs/workflow-ui-simplification/spec.md) — `status: shipped`
- [Fast MCP & Curated Design Skills (Spec 2)](specs/fast-mcp-design-skills/spec.md) — `status: shipped`
- [MCP Client Reliability & Lean Binary Uploads](specs/mcp-client-reliability/spec.md) — `status: shipped`
- [Pre-Deploy Preview Guard, Single View Cleanup & Calm Agent Activity](specs/pre-deploy-preview-and-agent-activity/spec.md) — `status: shipped`
- [Canvas Clarity, Preview Polish & Dock Number Shortcuts](specs/canvas-preview-polish/spec.md) — `status: shipped`
- [AnyCanvas Rebrand, Grok Build & Codex Launchpad, and In-App Support & Bug Feedback](specs/anycanvas-rebrand-clients-support/spec.md) — `status: shipped`
- [Finalized Guest/Free/Pro Quotas, Hidden Maya QR Ph Pro Checkout, and Admin Approval Queue](specs/pro-tiers-maya-checkout/spec.md) — `status: shipped`
- [Cloud Open Guest Mode](specs/cloud-open-guest-mode/spec.md) — `status: shipped`
- [Canvas Pages, Sections & Multi-Flow Prototype Clarity](specs/canvas-pages-sections-multiflow/spec.md) — `status: shipped`
- [Scrollable Fixed-Height Screens, Preview & Share Overhaul, and First-Time Tour](specs/scrollable-preview-share-tour/spec.md) — `status: shipped`
- [Zero-Cost VPS Scaling & Runtime Tuning](specs/zero-cost-vps-scaling/spec.md) — `status: shipped`
- [Cloud Sign-Out Flow, Guest Rate-Limit Relief & Clean Auth Routing](specs/cloud-signout-and-routing-fix/spec.md) — `status: shipped`
- [Team Tier Rebrand, Payment Checkout Removal, Admin Team Access & Quota Rebalance](specs/team-tier-contact-and-quotas/spec.md) — `status: shipped`
