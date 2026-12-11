import type { Artboard, Board, TweakControl } from '../shared/types.js';
import type { CanvasStore } from './store/canvas-store.js';

const STARTER_DESIGN_MD = `# Cloud Playground Starter

A minimalist workspace for exploring Open Canvas live artboards, tweak controls, prototype flows, and MCP agent edits.

## Palette & Tokens
- **Surface:** \`--oc-bg\` (\`#f8fafc\`), \`--oc-card\` (\`#ffffff\`), \`--oc-border\` (\`#e2e8f0\`)
- **Ink:** \`--oc-ink\` (\`#0f172a\`), \`--oc-muted\` (\`#475569\`)
- **Accent:** \`--oc-accent\` (\`#0ea5e9\`)

## Typography & Layout
- Clean sans-serif hierarchy with generous whitespace and \`--oc-radius\` card corners.
`;

const STARTER_TOKENS_CSS = `:root {
  --oc-bg: #f8fafc;
  --oc-card: #ffffff;
  --oc-border: #e2e8f0;
  --oc-ink: #0f172a;
  --oc-muted: #475569;
  --oc-accent: #0ea5e9;
  --oc-radius: 16px;
}
`;

const OVERVIEW_TWEAK_CONTROLS: TweakControl[] = [
  {
    id: 'accent-color',
    label: 'Accent Color',
    group: 'Theme',
    kind: 'color',
    target: { type: 'css-var', name: '--oc-accent' },
    value: '#0ea5e9',
    defaultValue: '#0ea5e9',
  },
  {
    id: 'card-radius',
    label: 'Card Radius',
    group: 'Layout',
    kind: 'slider',
    target: { type: 'css-var', name: '--oc-radius' },
    value: '16px',
    defaultValue: '16px',
    min: 4,
    max: 28,
    step: 2,
    unit: 'px',
  },
];

const OVERVIEW_HTML = `<div class="min-h-screen p-10" style="background: var(--oc-bg); color: var(--oc-ink);">
  <div class="mx-auto max-w-5xl space-y-8">
    <header class="flex items-center justify-between border-b pb-6" style="border-color: var(--oc-border);">
      <div>
        <span class="text-xs font-semibold uppercase tracking-widest" style="color: var(--oc-accent);">Open Canvas Playground</span>
        <h1 class="mt-1 text-3xl font-bold tracking-tight">Product Launch Overview</h1>
      </div>
      <button id="cta-open-details" class="px-5 py-2.5 text-sm font-semibold text-white shadow-sm" style="background: var(--oc-accent); border-radius: var(--oc-radius);">
        Inspect Live Metrics
      </button>
    </header>
    <section class="grid grid-cols-3 gap-6">
      <div class="border p-6 shadow-sm" style="background: var(--oc-card); border-color: var(--oc-border); border-radius: var(--oc-radius);">
        <p class="text-sm font-medium" style="color: var(--oc-muted);">Active Prototypes</p>
        <p class="mt-2 text-3xl font-bold">14</p>
      </div>
      <div class="border p-6 shadow-sm" style="background: var(--oc-card); border-color: var(--oc-border); border-radius: var(--oc-radius);">
        <p class="text-sm font-medium" style="color: var(--oc-muted);">Agent Iterations</p>
        <p class="mt-2 text-3xl font-bold">42</p>
      </div>
      <div class="border p-6 shadow-sm" style="background: var(--oc-card); border-color: var(--oc-border); border-radius: var(--oc-radius);">
        <p class="text-sm font-medium" style="color: var(--oc-muted);">Design Tokens</p>
        <p class="mt-2 text-3xl font-bold">7</p>
      </div>
    </section>
  </div>
</div>`;

const DETAILS_HTML = `<div class="min-h-screen p-10" style="background: var(--oc-bg); color: var(--oc-ink);">
  <div class="mx-auto max-w-4xl space-y-6">
    <div class="flex items-center justify-between">
      <h2 class="text-2xl font-bold tracking-tight">Live Metrics Breakdown</h2>
      <span class="px-3 py-1 text-xs font-semibold text-white" style="background: var(--oc-accent); border-radius: var(--oc-radius);">Synced</span>
    </div>
    <div class="border p-6 space-y-4" style="background: var(--oc-card); border-color: var(--oc-border); border-radius: var(--oc-radius);">
      <div class="flex items-center justify-between border-b pb-3" style="border-color: var(--oc-border);">
        <span class="font-medium">Desktop Checkout Flow</span>
        <span class="text-sm" style="color: var(--oc-muted);">2 screens wired</span>
      </div>
      <div class="flex items-center justify-between">
        <span class="font-medium">MCP Token Scope</span>
        <span class="text-sm" style="color: var(--oc-muted);">Guest Playground (24h)</span>
      </div>
    </div>
  </div>
</div>`;

export interface SeedGuestStarterBoardResult {
  board: Board;
  artboards: [Artboard, Artboard];
}

/**
 * Seeds a guest workspace with an interactive starter board containing design tokens,
 * two offline HTML/Tailwind desktop artboards, tweak controls, a wired flow, and a sample comment.
 */
export async function seedGuestStarterBoard(
  store: CanvasStore,
  workspaceId: string,
): Promise<SeedGuestStarterBoardResult> {
  const board = await store.createBoard({
    name: 'Playground Starter',
    workspaceId,
    designMd: STARTER_DESIGN_MD,
    tokensCss: STARTER_TOKENS_CSS,
  });

  const overview = await store.createArtboard({
    boardId: board.id,
    title: 'Overview',
    html: OVERVIEW_HTML,
    tweakControls: OVERVIEW_TWEAK_CONTROLS,
    viewportPreset: 'desktop',
    width: 1280,
    height: 800,
    x: 80,
    y: 80,
  });

  const details = await store.createArtboard({
    boardId: board.id,
    title: 'Metrics Detail',
    html: DETAILS_HTML,
    viewportPreset: 'desktop',
    width: 1280,
    height: 800,
    x: 1440,
    y: 80,
  });

  await store.createFlow({
    boardId: board.id,
    fromArtboardId: overview.id,
    toArtboardId: details.id,
    triggerSelector: '#cta-open-details',
    triggerSnippet: 'Inspect Live Metrics',
    label: 'Open metrics',
    transition: 'fade',
  });

  const updatedBoard =
    (await store.updateBoard(board.id, { prototypeStartArtboardId: overview.id })) ?? board;

  await store.createComment({
    artboardId: overview.id,
    selector: '#cta-open-details',
    elementSnippet: 'Inspect Live Metrics',
    xPct: 82,
    yPct: 12,
    tag: 'copy',
    body: 'Try adjusting the Accent Color tweak control or connecting an MCP agent in Agent Hub.',
  });

  return {
    board: updatedBoard,
    artboards: [overview, details],
  };
}
