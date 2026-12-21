import { describe, expect, it } from 'vitest';
import {
  buildAgentConfigs,
  buildAgentSetupPrompt,
  buildAnyCanvasSkillMd,
  CLIENT_SETUP_META,
} from '../../src/client/lib/agent-snippets.js';

describe('agent-snippets (AnyCanvas rebrand, Grok Build, Codex)', () => {
  it('generates MCP configs with anycanvas server key and without auth headers in local mode', () => {
    const configs = buildAgentConfigs('http://127.0.0.1:4321/');

    expect(configs.mcpUrl).toBe('http://127.0.0.1:4321/mcp');
    expect(JSON.parse(configs.antigravity)).toEqual({
      mcpServers: {
        anycanvas: {
          serverUrl: 'http://127.0.0.1:4321/mcp',
        },
      },
    });
    expect(JSON.parse(configs.grokBuild)).toEqual({
      mcpServers: {
        anycanvas: {
          url: 'http://127.0.0.1:4321/mcp',
        },
      },
    });
    expect(configs.claudeCode).toBe(
      'claude mcp add --transport http anycanvas http://127.0.0.1:4321/mcp',
    );
    expect(configs.codex).toBe('[mcp_servers.anycanvas]\nurl = "http://127.0.0.1:4321/mcp"');
    expect(JSON.parse(configs.stdio)).toEqual({
      mcpServers: {
        anycanvas: {
          command: 'npx',
          args: ['tsx', 'src/mcp/stdio-bridge.ts', '--url', 'http://127.0.0.1:4321/mcp'],
        },
      },
    });

    for (const value of Object.values(configs)) {
      expect(value).not.toContain('open-canvas');
      expect(value).not.toContain('cursor://');
    }
  });

  it('includes bearer token or placeholder when auth is required or token is provided', () => {
    const placeholder = buildAgentConfigs('https://anycanvas.cloud', { requireAuth: true });
    expect(placeholder.codex).toBe(
      [
        '[mcp_servers.anycanvas]',
        'url = "https://anycanvas.cloud/mcp"',
        '',
        '[mcp_servers.anycanvas.http_headers]',
        'Authorization = "Bearer YOUR_ANYCANVAS_TOKEN"',
      ].join('\n'),
    );
    expect(placeholder.grokBuild).toContain('"Authorization": "Bearer YOUR_ANYCANVAS_TOKEN"');
    expect(placeholder.antigravity).toContain('"Authorization": "Bearer YOUR_ANYCANVAS_TOKEN"');
    expect(placeholder.claudeCode).toContain(
      '--header "Authorization: Bearer YOUR_ANYCANVAS_TOKEN"',
    );

    const withToken = buildAgentConfigs('https://anycanvas.cloud', {
      bearerToken: 'oc_pat_secret123',
      requireAuth: true,
    });
    expect(withToken.codex).toBe(
      [
        '[mcp_servers.anycanvas]',
        'url = "https://anycanvas.cloud/mcp"',
        '',
        '[mcp_servers.anycanvas.http_headers]',
        'Authorization = "Bearer oc_pat_secret123"',
      ].join('\n'),
    );
    expect(JSON.parse(withToken.grokBuild).mcpServers.anycanvas.headers).toEqual({
      Authorization: 'Bearer oc_pat_secret123',
    });
    expect(JSON.parse(withToken.antigravity).mcpServers.anycanvas.headers).toEqual({
      Authorization: 'Bearer oc_pat_secret123',
    });
    expect(withToken.claudeCode).toBe(
      'claude mcp add --transport http anycanvas https://anycanvas.cloud/mcp --header "Authorization: Bearer oc_pat_secret123"',
    );
    expect(JSON.parse(withToken.stdio).mcpServers.anycanvas.args).toContain('oc_pat_secret123');
  });

  it('exposes Antigravity, Grok Build, Claude Code, and Codex setup metadata', () => {
    expect(CLIENT_SETUP_META).toEqual({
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
    });
  });

  it('generates AnyCanvas setup prompts and SKILL.md without legacy Open Canvas strings', () => {
    const configs = buildAgentConfigs('https://anycanvas.cloud');

    const codexPrompt = buildAgentSetupPrompt('codex', configs.codex, 'Launch', false);
    expect(codexPrompt).toContain('AnyCanvas MCP server');
    expect(codexPrompt).toContain('Codex config (~/.codex/config.toml)');
    expect(codexPrompt).toContain('[mcp_servers.anycanvas]');
    expect(codexPrompt).not.toContain('Open Canvas');
    expect(codexPrompt).not.toContain('open-canvas');

    const grokPrompt = buildAgentSetupPrompt('grokBuild', configs.grokBuild, null, true);
    expect(grokPrompt).toContain('Grok Build config (~/.cursor/mcp.json)');
    expect(grokPrompt).toContain('the active AnyCanvas board');
    expect(grokPrompt).toContain('Guest workspace');
    expect(grokPrompt).not.toContain('Open Canvas');

    const openGuestPrompt = buildAgentSetupPrompt(
      'grokBuild',
      configs.grokBuild,
      'Studio',
      true,
      'open',
    );
    expect(openGuestPrompt).toContain('Grok Build config (~/.cursor/mcp.json)');
    expect(openGuestPrompt).toContain('board "Studio"');
    expect(openGuestPrompt).not.toContain('Guest workspace');
    expect(openGuestPrompt).not.toContain('no binary image uploads');
    expect(openGuestPrompt).not.toContain('1 board, up to 8 screens');

    const claudePrompt = buildAgentSetupPrompt('claudeCode', configs.claudeCode, 'Home', false);
    expect(claudePrompt).toContain('Run this command to add the AnyCanvas MCP server');
    expect(claudePrompt).not.toContain('Open Canvas');

    const skillMd = buildAnyCanvasSkillMd('https://anycanvas.cloud/mcp');
    expect(skillMd).toContain('name: anycanvas');
    expect(skillMd).toContain('# AnyCanvas Workflow (v3.4)');
    expect(skillMd).toContain('AnyCanvas MCP');
    expect(skillMd).not.toContain('Open Canvas');
    expect(skillMd).not.toContain('open-canvas');
  });
});
