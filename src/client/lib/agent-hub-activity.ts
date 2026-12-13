import type { AgentActivityEvent } from '../../shared/types.js';

export interface AgentSessionGroup {
  id: string;
  label: string;
  latestAt: string;
  events: AgentActivityEvent[];
}

const TOOL_LABELS: Record<string, string> = {
  list_boards: 'Listed boards',
  create_board: 'Created board',
  update_board: 'Updated board',
  list_artboards: 'Listed screens',
  get_artboard: 'Inspected screen',
  create_artboard: 'Created screen',
  update_artboard: 'Updated screen',
  delete_artboard: 'Deleted screen',
  inspect_artboard: 'Audited screen',
  design_system: 'Updated design system',
  board_references: 'Updated board assets',
  manage_flows: 'Updated prototype flows',
  get_board_feedback: 'Read comments',
  resolve_feedback: 'Resolved comments',
  export_handoff: 'Exported handoff',
};

/**
 * Converts a raw MCP tool name into a plain-language activity label.
 */
export function formatAgentActionLabel(toolName: string, summary?: string): string {
  const mapped = TOOL_LABELS[toolName];
  if (mapped) {
    return mapped;
  }
  if (summary && summary.trim().length > 0) {
    return summary.trim();
  }
  return toolName;
}

/**
 * Extracts a clean human-readable message from an MCP error string or JSON payload.
 */
export function parseAgentErrorText(rawError: string | null | undefined): string {
  if (!rawError) {
    return 'Unknown agent error';
  }
  const trimmed = rawError.trim();
  if (!trimmed) {
    return 'Unknown agent error';
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim().length > 0) {
        return parsed.message.trim();
      }
    } catch {
      // Fall through to raw trimmed error string.
    }
  }
  return trimmed;
}

/**
 * Groups newest-first `AgentActivityEvent[]` into ordered sessions by `sessionId`.
 */
export function groupAgentEventsBySession(
  events: readonly AgentActivityEvent[],
): AgentSessionGroup[] {
  const groups: AgentSessionGroup[] = [];
  const byId = new Map<string, AgentSessionGroup>();

  for (const event of events) {
    const sessionKey = event.sessionId?.trim() || '__unscoped__';
    let group = byId.get(sessionKey);
    if (!group) {
      const label =
        sessionKey === '__unscoped__'
          ? 'Recent activity'
          : groups.length === 0
            ? 'Current session'
            : 'Previous session';
      group = {
        id: sessionKey,
        label,
        latestAt: event.finishedAt ?? event.startedAt,
        events: [],
      };
      byId.set(sessionKey, group);
      groups.push(group);
    }
    group.events.push(event);
  }

  return groups;
}
