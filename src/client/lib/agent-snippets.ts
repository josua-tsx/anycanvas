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
description: Push live HTML/Tailwind artboards to the local Open Canvas MCP server, read pinned visual feedback and CSS token tweaks, and export handoff bundles.
---

# Open Canvas Workflow

Connect to the local Open Canvas MCP server at \`${mcpUrl}\`.

## Typical Loop

1. Call \`list_boards\` or \`create_board\` to select or create a workspace board.
2. Call \`get_design_system\` to read the board's \`DESIGN.md\` guidelines and shared \`:root\` CSS tokens.
3. Push HTML/Tailwind mockups via \`create_artboard\` (pass \`source: { agent, model }\` and optional \`idempotencyKey\`).
4. When the user pastes a Feedback Prompt or asks for revisions, call \`get_board_feedback\` to fetch open pinned comments and token overrides.
5. Apply requested revisions via \`update_artboard\` (preserving immutable version history) and mark completed pins via \`resolve_comment\`.
6. When designs are approved, call \`export_handoff\` to retrieve the structured JSON handoff bundle (\`board\`, \`designMd\`, \`tokensCss\`, \`artboards\`, \`resolvedComments\`).
`;
}
