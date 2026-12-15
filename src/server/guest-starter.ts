import type { Artboard, Board } from '../shared/types.js';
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

export interface SeedGuestStarterBoardResult {
  board: Board;
  artboards: Artboard[];
}

/**
 * Seeds a guest workspace with an empty starter board preloaded with design guidelines and tokens
 * so visitors land directly on the Connect Agent launchpad.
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

  return {
    board,
    artboards: [],
  };
}
