const RAW_HTTP_CLIENT_PREFIXES = [
  'go-http-client',
  'node',
  'undici',
  'python-httpx',
  'python-requests',
  'axios',
  'got',
  'curl',
  'okhttp',
  'reqwest',
  'fetch',
] as const;

const KNOWN_MCP_CLIENTS: ReadonlyArray<[RegExp, string]> = [
  [/claude[-_\s]?code/i, 'Claude Code'],
  [/antigravity|agy/i, 'Antigravity'],
  [/cursor/i, 'Cursor'],
  [/codex/i, 'Codex'],
  [/windsurf/i, 'Windsurf'],
];

/**
 * Normalizes an MCP client identifier or User-Agent header into a friendly display
 * name, returning `null` for raw HTTP transport library strings or generic defaults.
 */
export function normalizeAgentClientName(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const token = trimmed.split(/[ /\s]/)[0] ?? trimmed;
  const lower = trimmed.toLowerCase();
  const tokenLower = token.toLowerCase();

  if (lower === 'mcp agent' || tokenLower === 'mcp-client') {
    return null;
  }
  for (const prefix of RAW_HTTP_CLIENT_PREFIXES) {
    if (
      tokenLower === prefix ||
      tokenLower.startsWith(`${prefix}-`) ||
      tokenLower.startsWith(`${prefix}/`)
    ) {
      return null;
    }
  }
  for (const [pattern, label] of KNOWN_MCP_CLIENTS) {
    if (pattern.test(trimmed)) {
      return label;
    }
  }
  if (trimmed.includes('/')) {
    return token;
  }
  return trimmed;
}
