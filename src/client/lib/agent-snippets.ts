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

# Open Canvas Workflow (v2.1a)

Connect to the local Open Canvas MCP server at \`${mcpUrl}\`.

${OPEN_CANVAS_MCP_INSTRUCTIONS}

## 4-Step Anti-Slop Loop

1. **Read References & Lock Design System**
   - Call \`list_boards\` / \`create_board\` to pick the workspace board.
   - Always call \`list_board_references\` + \`get_board_reference\` on attached images, PDFs, or docs first so palette, typography, and layout derive from real references before considering presets.
   - Call \`get_design_system\`; if the board has no \`DESIGN.md\` or \`:root\` tokens yet, populate them from attached references (\`update_design_system\` / \`import_design_tokens\`) or fall back to \`list_design_presets\` + \`apply_design_preset\`. Never design on a blank system.
   - Optionally invoke the \`design_brief\` MCP prompt for structured guidelines.
2. **Tokenized Anti-Slop Build**
   - Push mockups via \`create_artboard\` (with \`source: { agent, model }\` and optional \`idempotencyKey\`). \`create_artboard\` and \`update_artboard\` automatically return a viewport PNG, DOM/WCAG \`audit\`, and \`critique\` rubric by default (pass \`includeScreenshot: false\` to opt out).
   - Use semantic \`:root\` CSS variables (\`var(--surface-canvas)\`, \`var(--ink-primary)\`, \`var(--accent-primary)\`, bundled fonts \`Plus Jakarta Sans\`, \`Instrument Serif\`, \`JetBrains Mono\`).
   - Avoid generic AI-slop clichés: unprompted purple/indigo gradients, \`Inter\`/\`Roboto\` overrides, lorem ipsum/dummy metrics, missing \`alt\` text, collapsed empty viewport voids, flat typography, and hardcoded hex colors bypassing tokens.
   - When exploring a fresh direction, push 2–3 contrasting artboards side-by-side for visual comparison.
3. **Inspect Returned Vision, Compare References & Full-Page Audit**
   - Inspect the PNG returned directly by \`create_artboard\` / \`update_artboard\`, call \`compare_with_reference\` when visual references are attached, and use \`screenshot_artboard\` (or \`audit_artboard\` / \`critique_artboard\`) when a full-page scrolling capture is needed.
4. **Self-Fix Before Handing Back**
   - Fix every \`error\` and address layout/hierarchy warnings (\`VIEWPORT_UNDERFILL\`, \`FLAT_TYPOGRAPHY\`) via \`update_artboard\` before presenting results.
   - When revising from user feedback, call \`get_board_feedback\` (open pinned comments, open audit issues, and token overrides), apply fixes via \`update_artboard\`, and call \`resolve_comment\`.
   - When approved, call \`export_handoff\` to retrieve the structured JSON handoff bundle.
`;
}
