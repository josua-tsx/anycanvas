import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../shared/mcp-instructions.js';
import type { GuestMode } from '../../shared/types.js';

export interface AgentConfigs {
  mcpUrl: string;
  antigravity: string;
  grokBuild: string;
  claudeCode: string;
  codex: string;
  stdio: string;
}

export interface BuildAgentConfigsOptions {
  bearerToken?: string | null;
  requireAuth?: boolean;
}

function resolveMcpAuthParams(
  serverOrigin: string,
  options: BuildAgentConfigsOptions = {},
): { mcpUrl: string; includeAuth: boolean; tokenValue: string } {
  const mcpUrl = `${serverOrigin.replace(/\/+$/, '')}/mcp`;
  const trimmedToken = options.bearerToken?.trim() ?? '';
  const includeAuth = Boolean(options.requireAuth || trimmedToken);
  const tokenValue = trimmedToken || 'YOUR_ANYCANVAS_TOKEN';
  return { mcpUrl, includeAuth, tokenValue };
}

/**
 * Generates ready-to-paste MCP client configurations bound to the active server origin/port.
 */
export function buildAgentConfigs(
  serverOrigin: string,
  options: BuildAgentConfigsOptions = {},
): AgentConfigs {
  const { mcpUrl, includeAuth, tokenValue } = resolveMcpAuthParams(serverOrigin, options);

  const antigravity = JSON.stringify(
    {
      mcpServers: {
        anycanvas: {
          serverUrl: mcpUrl,
          ...(includeAuth ? { headers: { Authorization: `Bearer ${tokenValue}` } } : {}),
        },
      },
    },
    null,
    2,
  );

  const grokBuild = JSON.stringify(
    {
      mcpServers: {
        anycanvas: {
          url: mcpUrl,
          ...(includeAuth ? { headers: { Authorization: `Bearer ${tokenValue}` } } : {}),
        },
      },
    },
    null,
    2,
  );

  const claudeCode = includeAuth
    ? `claude mcp add --transport http anycanvas ${mcpUrl} --header "Authorization: Bearer ${tokenValue}"`
    : `claude mcp add --transport http anycanvas ${mcpUrl}`;

  const codex = includeAuth
    ? `[mcp_servers.anycanvas]\nurl = "${mcpUrl}"\n\n[mcp_servers.anycanvas.http_headers]\nAuthorization = "Bearer ${tokenValue}"`
    : `[mcp_servers.anycanvas]\nurl = "${mcpUrl}"`;

  const stdio = JSON.stringify(
    {
      mcpServers: {
        anycanvas: {
          command: 'npx',
          args: [
            'tsx',
            'src/mcp/stdio-bridge.ts',
            '--url',
            mcpUrl,
            ...(includeAuth ? ['--token', tokenValue] : []),
          ],
        },
      },
    },
    null,
    2,
  );

  return { mcpUrl, antigravity, grokBuild, claudeCode, codex, stdio };
}

export type SetupClientKey = 'antigravity' | 'grokBuild' | 'claudeCode' | 'codex';

export const CLIENT_SETUP_META: Record<
  SetupClientKey,
  { label: string; configPath: string; copyLabel: string }
> = {
  antigravity: {
    label: 'Antigravity',
    configPath: '~/.gemini/config/mcp_config.json',
    copyLabel: 'Copy JSON',
  },
  grokBuild: {
    label: 'Grok Build',
    configPath: '~/.cursor/mcp.json',
    copyLabel: 'Copy JSON',
  },
  claudeCode: {
    label: 'Claude Code',
    configPath: 'Terminal',
    copyLabel: 'Copy command',
  },
  codex: {
    label: 'Codex',
    configPath: '~/.codex/config.toml',
    copyLabel: 'Copy TOML',
  },
};

/**
 * Generates a ready-to-paste prompt telling an AI agent to configure AnyCanvas MCP and start designing.
 */
export function buildAgentSetupPrompt(
  client: SetupClientKey,
  snippet: string,
  boardName?: string | null,
  isGuest = false,
  guestMode: GuestMode = 'standard',
): string {
  const targetBoard = boardName?.trim()
    ? `board "${boardName.trim()}"`
    : 'the active AnyCanvas board';
  const guestNote =
    isGuest && guestMode !== 'open'
      ? '\n\nNote: This is a Guest workspace (1 board, up to 8 screens, no binary image uploads). Reuse the existing board and design with HTML, Tailwind CSS, inline SVG, or CSS gradients instead of uploading image files.'
      : '';
  if (client === 'claudeCode') {
    return `Run this command to add the AnyCanvas MCP server, verify it connects, then inspect ${targetBoard} and design my first screen:\n\n${snippet}${guestNote}`;
  }
  const meta = CLIENT_SETUP_META[client];
  return `Add this AnyCanvas MCP server to my ${meta.label} config (${meta.configPath}), reload MCP if needed, then inspect ${targetBoard} and design my first screen:\n\n${snippet}${guestNote}`;
}

/**
 * Generates the bundled SKILL.md agent instructions referencing the live AnyCanvas MCP endpoint.
 */
export function buildAnyCanvasSkillMd(mcpUrl: string): string {
  return `---
name: anycanvas
description: Design, push, visually audit, and iterate HTML/Tailwind artboards on AnyCanvas MCP without AI slop.
---

# AnyCanvas Workflow (v3.4)

Connect to \`${mcpUrl}\`.

${OPEN_CANVAS_MCP_INSTRUCTIONS}

## 12-Tool Quick Reference

- **Boards, Pages & System:** \`boards\` (\`list\`/\`get\`/\`create\`/\`update\`, optional \`pageId\`), \`organize_board\` (\`create_page\`/\`update_page\`/\`delete_page\`/\`reorder_pages\`/\`organize\`), \`design_system\` (\`get\`, \`update\`, \`list_skills\`, \`apply_skill\`, \`scan_codebase\`, \`import_tokens\`).
- **Artboards & QA:** \`get_artboard\` (\`search\`/\`startLine\`-\`endLine\`), \`create_artboards\` (\`screens[]\`, optional \`pageId\`/\`sectionId\`, \`html\` or \`cloneFromArtboardId\`+\`edits\`), \`update_artboard\` (\`pageId\`, \`status\`, \`edits\` or \`html\`), \`delete_artboard\`, \`inspect_artboard\` (\`<=800px\` JPEG + DOM/WCAG).
- **Feedback, References, Flows & Handoff:** \`board_feedback\` (\`get\`/\`resolve\`), \`board_references\` (\`list\`/\`get\`/\`upload_asset\`), \`manage_flows\`, \`export_handoff\`.
- **Prompts:** \`design_brief\`, \`critique_artboard\`, \`compare_with_reference\`, \`extract_design_system\`.`;
}
