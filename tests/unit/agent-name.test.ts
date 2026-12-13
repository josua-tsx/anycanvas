import { describe, expect, it } from 'vitest';
import { normalizeAgentClientName } from '../../src/shared/agent-name.js';

describe('normalizeAgentClientName', () => {
  it('maps raw HTTP transport User-Agents and generic defaults to null', () => {
    expect(normalizeAgentClientName('Go-http-client/2.0')).toBeNull();
    expect(normalizeAgentClientName('node')).toBeNull();
    expect(normalizeAgentClientName('undici/6.1')).toBeNull();
    expect(normalizeAgentClientName('python-httpx/0.27')).toBeNull();
    expect(normalizeAgentClientName('python-requests/2.31')).toBeNull();
    expect(normalizeAgentClientName('axios/1.7')).toBeNull();
    expect(normalizeAgentClientName('got/14.0')).toBeNull();
    expect(normalizeAgentClientName('curl/8.4.0')).toBeNull();
    expect(normalizeAgentClientName('okhttp/4.12')).toBeNull();
    expect(normalizeAgentClientName('reqwest/0.12')).toBeNull();
    expect(normalizeAgentClientName('fetch')).toBeNull();
    expect(normalizeAgentClientName('MCP Agent')).toBeNull();
    expect(normalizeAgentClientName('   ')).toBeNull();
    expect(normalizeAgentClientName(null)).toBeNull();
  });

  it('maps known MCP client identifiers to friendly labels', () => {
    expect(normalizeAgentClientName('claude-code/1.0')).toBe('Claude Code');
    expect(normalizeAgentClientName('Claude Code')).toBe('Claude Code');
    expect(normalizeAgentClientName('antigravity-mcp')).toBe('Antigravity');
    expect(normalizeAgentClientName('Cursor/0.45')).toBe('Cursor');
    expect(normalizeAgentClientName('codex')).toBe('Codex');
    expect(normalizeAgentClientName('windsurf')).toBe('Windsurf');
  });

  it('preserves other explicit client names cleanly', () => {
    expect(normalizeAgentClientName('Zed/1.0')).toBe('Zed');
  });
});
