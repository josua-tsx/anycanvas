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
description: Design, push, visually audit, and iterate HTML/Tailwind artboards on Open Canvas MCP without AI slop.
---

# Open Canvas Workflow (v3.4)

Connect to \`${mcpUrl}\`.

${OPEN_CANVAS_MCP_INSTRUCTIONS}

## 15-Tool Quick Reference

- **Boards & System:** \`list_boards\`, \`create_board\`, \`update_board\` (\`section\`, \`decidedArtboardId\`, \`prototypeStartArtboardId\`), \`design_system\` (\`get\`, \`update\`, \`list_presets\`, \`apply_preset\`, \`scan_codebase\`, \`import_tokens\`).
- **Artboards & QA:** \`list_artboards\` (\`sectionId\`, \`status\`), \`get_artboard\` (\`search\`/\`startLine\`-\`endLine\`), \`create_artboard\` (\`sectionId\`, \`status\`, \`html\` or \`cloneFromArtboardId\`+\`edits\`), \`update_artboard\` (\`status\`, \`edits\` or \`html\`), \`delete_artboard\`, \`inspect_artboard\` (\`<=800px\` JPEG + DOM/WCAG).
- **Feedback, References, Flows & Handoff:** \`get_board_feedback\`, \`resolve_feedback\` (\`commentIds\`/\`briefIds\`), \`board_references\` (\`list\`/\`get\`/\`upload_asset\`), \`manage_flows\`, \`export_handoff\`.
- **Prompts:** \`design_brief\`, \`critique_artboard\`, \`compare_with_reference\`, \`extract_design_system\`.`;
}
