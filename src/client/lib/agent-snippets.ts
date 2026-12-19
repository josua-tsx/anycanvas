import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../shared/mcp-instructions.js';

export interface AgentConfigs {
  mcpUrl: string;
  antigravity: string;
  cursor: string;
  claudeCode: string;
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
  const tokenValue = trimmedToken || 'YOUR_OPEN_CANVAS_TOKEN';
  return { mcpUrl, includeAuth, tokenValue };
}

function encodeUtf8Base64(text: string): string {
  if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  }
  return Buffer.from(text, 'utf8').toString('base64');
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
        'open-canvas': {
          serverUrl: mcpUrl,
          ...(includeAuth ? { headers: { Authorization: `Bearer ${tokenValue}` } } : {}),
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
          ...(includeAuth ? { headers: { Authorization: `Bearer ${tokenValue}` } } : {}),
        },
      },
    },
    null,
    2,
  );

  const claudeCode = includeAuth
    ? `claude mcp add --transport http open-canvas ${mcpUrl} --header "Authorization: Bearer ${tokenValue}"`
    : `claude mcp add --transport http open-canvas ${mcpUrl}`;

  const stdio = JSON.stringify(
    {
      mcpServers: {
        'open-canvas': {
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

  return { mcpUrl, antigravity, cursor, claudeCode, stdio };
}

export type SetupClientKey = 'antigravity' | 'cursor' | 'claudeCode';

export const CLIENT_SETUP_META: Record<
  SetupClientKey,
  { label: string; configPath: string; copyLabel: string }
> = {
  antigravity: {
    label: 'Antigravity',
    configPath: '~/.gemini/config/mcp_config.json',
    copyLabel: 'Copy JSON',
  },
  cursor: {
    label: 'Cursor',
    configPath: '~/.cursor/mcp.json',
    copyLabel: 'Copy JSON',
  },
  claudeCode: {
    label: 'Claude Code',
    configPath: 'Terminal',
    copyLabel: 'Copy command',
  },
};

/**
 * Generates a one-click Cursor MCP install deep link with base64-encoded server config.
 */
export function buildCursorMcpDeepLink(
  serverOrigin: string,
  options: BuildAgentConfigsOptions = {},
): string {
  const { mcpUrl, includeAuth, tokenValue } = resolveMcpAuthParams(serverOrigin, options);
  const payload = JSON.stringify({
    url: mcpUrl,
    ...(includeAuth ? { headers: { Authorization: `Bearer ${tokenValue}` } } : {}),
  });
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=open-canvas&config=${encodeURIComponent(encodeUtf8Base64(payload))}`;
}

/**
 * Generates a ready-to-paste prompt telling an AI agent to configure Open Canvas MCP and start designing.
 */
export function buildAgentSetupPrompt(
  client: SetupClientKey,
  snippet: string,
  boardName?: string | null,
  isGuest = false,
): string {
  const targetBoard = boardName?.trim()
    ? `board "${boardName.trim()}"`
    : 'the active Open Canvas board';
  const guestNote = isGuest
    ? '\n\nNote: This is a Guest workspace (1 board, up to 8 screens, no binary image uploads). Reuse the existing board and design with HTML, Tailwind CSS, inline SVG, or CSS gradients instead of uploading image files.'
    : '';
  if (client === 'claudeCode') {
    return `Run this command to add the Open Canvas MCP server, verify it connects, then inspect ${targetBoard} and design my first screen:\n\n${snippet}${guestNote}`;
  }
  const meta = CLIENT_SETUP_META[client];
  return `Add this Open Canvas MCP server to my ${meta.label} config (${meta.configPath}), reload MCP if needed, then inspect ${targetBoard} and design my first screen:\n\n${snippet}${guestNote}`;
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

## 11-Tool Quick Reference

- **Boards & System:** \`boards\` (\`list\`/\`get\`/\`create\`/\`update\`), \`design_system\` (\`get\`, \`update\`, \`list_skills\`, \`apply_skill\`, \`scan_codebase\`, \`import_tokens\`).
- **Artboards & QA:** \`get_artboard\` (\`search\`/\`startLine\`-\`endLine\`), \`create_artboards\` (\`screens[]\`, \`html\` or \`cloneFromArtboardId\`+\`edits\`), \`update_artboard\` (\`status\`, \`edits\` or \`html\`), \`delete_artboard\`, \`inspect_artboard\` (\`<=800px\` JPEG + DOM/WCAG).
- **Feedback, References, Flows & Handoff:** \`board_feedback\` (\`get\`/\`resolve\`), \`board_references\` (\`list\`/\`get\`/\`upload_asset\`), \`manage_flows\`, \`export_handoff\`.
- **Prompts:** \`design_brief\`, \`critique_artboard\`, \`compare_with_reference\`, \`extract_design_system\`.`;
}
