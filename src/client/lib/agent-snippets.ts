import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../shared/mcp-instructions.js';

export interface AgentConfigs {
  mcpUrl: string;
  antigravity: string;
  cursor: string;
  claudeCode: string;
  stdio: string;
}

/**
 * Generates ready-to-paste MCP client configurations bound to the active server origin/port.
 */
export function buildAgentConfigs(serverOrigin: string): AgentConfigs {
  const mcpUrl = `${serverOrigin.replace(/\/+$/, '')}/mcp`;

  const antigravity = JSON.stringify(
    {
      mcpServers: {
        'open-canvas': {
          serverUrl: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  const cursor = JSON.stringify(
    {
      mcpServers: {
        'open-canvas': {
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  const claudeCode = `claude mcp add --transport http open-canvas ${mcpUrl}`;

  const stdio = JSON.stringify(
    {
      mcpServers: {
        'open-canvas': {
          command: 'npx',
          args: ['tsx', 'src/mcp/stdio-bridge.ts', '--url', mcpUrl],
        },
      },
    },
    null,
    2,
  );

  return { mcpUrl, antigravity, cursor, claudeCode, stdio };
}

/**
 * Generates the bundled SKILL.md agent instructions referencing the live Open Canvas MCP endpoint.
 */
export function buildOpenCanvasSkillMd(mcpUrl: string): string {
  return `---
name: open-canvas
description: Design, push, visually audit, and iterate high-craft HTML/Tailwind artboards on the Open Canvas MCP server without AI slop.
---

# Open Canvas Workflow (v2.1b)

Connect to the local Open Canvas MCP server at \`${mcpUrl}\`.

${OPEN_CANVAS_MCP_INSTRUCTIONS}

## 4-Step Anti-Slop Loop

1. **Ground in Sources First & Lock Design System**
   - Call \`list_boards\` / \`create_board\` to pick the workspace board, then \`get_design_system\`.
   - Prefer real sources in strict order before falling back to blueprints:
     1) **Codebase:** Call \`scan_codebase_design_system\` (or \`import_design_tokens\`) to extract \`DESIGN.md\` and CSS/\`@theme\` tokens from the target repo.
     2) **References & Chat Screenshots:** Call \`list_board_references\` + \`get_board_reference\` (and inspect any screenshots provided in chat), then invoke \`extract_design_system\` to synthesize and lock \`DESIGN.md\` + \`:root\` tokens via \`update_design_system\`.
     3) **Decided Artboard:** If \`decidedArtboardId\` is set, follow the canonical decided screen.
     4) **Output-Type Blueprint Fallback:** Only when starting completely from scratch with no codebase/references, call \`list_design_presets\` + \`apply_design_preset\` (\`web-app\`, \`mobile-app\`, \`landing-page\`, or \`slide-deck\`) and supply color tokens from user direction.
   - Optionally invoke the \`design_brief\` MCP prompt for structured guidelines.
2. **Tokenized Anti-Slop Build**
   - Push mockups via \`create_artboard\` (with \`source: { agent, model }\` and optional \`idempotencyKey\`). \`create_artboard\` and \`update_artboard\` automatically return a viewport PNG, DOM/WCAG \`audit\`, and \`critique\` rubric by default (pass \`includeScreenshot: false\` to opt out).
   - Use semantic \`:root\` CSS variables (\`var(--*)\`), declare bounded \`tweakControls\` (CSS vars or \`:root[data-*]\` layout variants) when helpful, and use bundled fonts (\`Plus Jakarta Sans\`, \`Instrument Serif\`, \`JetBrains Mono\`) or uploaded board fonts.
   - Avoid generic AI-slop clichés: unprompted purple/indigo gradients, \`Inter\`/\`Roboto\` overrides, lorem ipsum/dummy metrics, missing \`alt\` text, collapsed empty viewport voids, flat typography, hardcoded hex colors bypassing tokens, and decorative mini-dots (status circles, \`rounded-full\` indicator dots in badges/headers/pills, or \`•\` chrome bullets).
   - When exploring a fresh direction, push 2–3 contrasting artboards side-by-side for visual comparison.
3. **Inspect Returned Vision, Compare References & Full-Page Audit**
   - Inspect the PNG returned directly by \`create_artboard\` / \`update_artboard\`, call \`compare_with_reference\` when visual references are attached, and use \`screenshot_artboard\` (or \`audit_artboard\` / \`critique_artboard\`) when a full-page scrolling capture is needed.
4. **Self-Fix, Complete Briefs & Promote Decided Direction**
   - Fix every \`error\` and address layout/hierarchy warnings (\`VIEWPORT_UNDERFILL\`, \`FLAT_TYPOGRAPHY\`) via \`update_artboard\` before presenting results.
   - Lock an approved screen as canonical via \`set_decided_artboard\`.
   - When revising from user feedback or queued briefs, call \`get_board_feedback\` (which returns \`pendingBriefs\`, \`openComments\` with \`tag\` and optional \`wPct\`/\`hPct\` region bounds, \`openAuditIssues\`, \`artboardTweakStates\`, and token overrides), apply changes via \`update_artboard\` / \`create_artboard\`, call \`resolve_comment\` for fixed comments, and call \`complete_board_brief\` for completed briefs.
   - When approved, call \`export_handoff\` to retrieve the structured JSON handoff bundle (including \`flows\` and \`prototypeStartArtboardId\`).
5. **Interactive Flows & Prototypes**
   - Add stable \`data-flow="..."\` or \`#id\` attributes on interactive triggers, connect screens with \`create_flow\` / \`update_flow\` / \`delete_flow\` / \`list_flows\`, and pin the entry screen with \`set_prototype_start_artboard\`.`;
}
