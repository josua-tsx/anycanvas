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

# Open Canvas Workflow (v2.0)

Connect to the local Open Canvas MCP server at \`${mcpUrl}\`.

## 4-Step Anti-Slop Loop

1. **Read References & Lock Design System**
   - Call \`list_boards\` / \`create_board\` to pick the workspace board.
   - Call \`get_design_system\` and \`list_board_references\` (then \`get_board_reference\` on attached images, PDFs, or docs) so layouts match real brand/product context.
   - If the board has no \`DESIGN.md\` or \`:root\` tokens yet, call \`list_design_presets\` + \`apply_design_preset\` (or \`import_design_tokens\` / \`update_design_system\`) before generating HTML. Never design on a blank system.
   - Optionally invoke the \`design_brief\` MCP prompt for structured guidelines.
2. **Tokenized Anti-Slop Build**
   - Push mockups via \`create_artboard\` (with \`source: { agent, model }\` and optional \`idempotencyKey\`).
   - Use semantic \`:root\` CSS variables (\`var(--surface-canvas)\`, \`var(--ink-primary)\`, \`var(--accent-primary)\`, bundled fonts \`Plus Jakarta Sans\`, \`Instrument Serif\`, \`JetBrains Mono\`).
   - Avoid generic AI-slop clichés: unprompted purple/indigo gradients, \`Inter\`/\`Roboto\` overrides, lorem ipsum/dummy metrics, missing \`alt\` text, and hardcoded hex colors bypassing tokens.
   - When exploring a fresh direction, push 2–3 contrasting artboards side-by-side for visual comparison.
3. **Screenshot & Audit**
   - Call \`screenshot_artboard\` (or \`audit_artboard\`, or the \`critique_artboard\` prompt) after creating/updating an artboard to inspect the rendered PNG and computed DOM/WCAG audit metrics.
4. **Self-Fix Before Handing Back**
   - Fix every \`error\` issue (overflow, computed/literal contrast, broken images, lorem ipsum, missing \`alt\`, runtime errors) via \`update_artboard\` before presenting results.
   - When revising from user feedback, call \`get_board_feedback\` (open pinned comments, open audit issues, and token overrides), apply fixes via \`update_artboard\`, and call \`resolve_comment\`.
   - When approved, call \`export_handoff\` to retrieve the structured JSON handoff bundle.
`;
}
