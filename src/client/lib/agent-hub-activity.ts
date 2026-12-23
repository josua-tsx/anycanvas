import type { AgentActivityEvent, GuestMode, WorkspaceUsage } from '../../shared/types.js';

export interface AgentSessionGroup {
  id: string;
  label: string;
  latestAt: string;
  events: AgentActivityEvent[];
}

export interface FormatAgentActionOpts {
  action?: string | null;
  screenTitles?: string[];
  totalScreens?: number | null;
  screenTitle?: string | null;
  phase?: 'running' | 'waiting' | 'ok' | 'error';
}

const TOOL_LABELS: Record<string, string> = {
  boards: 'Updated boards',
  get_artboard: 'Inspected screen',
  create_artboards: 'Created screens',
  update_artboard: 'Updated screen',
  delete_artboard: 'Deleted screen',
  inspect_artboard: 'Audited screen',
  design_system: 'Updated design system',
  board_references: 'Updated board assets',
  manage_flows: 'Updated prototype flows',
  board_feedback: 'Updated comments',
  export_handoff: 'Exported handoff',
};

/**
 * Converts a raw MCP tool name + optional action/screen metadata into a plain-language label.
 */
export function formatAgentActionLabel(
  toolName: string,
  summary?: string,
  opts?: FormatAgentActionOpts,
): string {
  const phase = opts?.phase;
  if (
    !opts ||
    (!phase && !opts.action && !opts.screenTitles && !opts.totalScreens && !opts.screenTitle)
  ) {
    const mapped = TOOL_LABELS[toolName];
    if (mapped) {
      return mapped;
    }
    if (summary && summary.trim().length > 0) {
      return summary.trim();
    }
    return toolName;
  }

  const effectivePhase = phase === 'waiting' ? 'running' : (phase ?? 'ok');
  const action = opts.action ?? null;
  const firstTitle = opts.screenTitle?.trim() || opts.screenTitles?.[0]?.trim() || '';
  const count = opts.totalScreens ?? opts.screenTitles?.length ?? 0;

  if (toolName === 'boards') {
    if (action === 'get' || action === 'list') {
      return effectivePhase === 'running'
        ? 'Checking your board'
        : effectivePhase === 'error'
          ? 'Couldn’t check your board'
          : 'Checked your board';
    }
    if (action === 'create') {
      return effectivePhase === 'running'
        ? 'Creating board'
        : effectivePhase === 'error'
          ? 'Couldn’t create board'
          : 'Created board';
    }
    return effectivePhase === 'running'
      ? 'Updating board'
      : effectivePhase === 'error'
        ? 'Couldn’t update board'
        : 'Updated board';
  }

  if (toolName === 'design_system') {
    if (action === 'get' || action === 'list_skills') {
      return effectivePhase === 'running'
        ? 'Reading design system'
        : effectivePhase === 'error'
          ? 'Couldn’t read design system'
          : 'Read design system';
    }
    return effectivePhase === 'running'
      ? 'Updating design system'
      : effectivePhase === 'error'
        ? 'Couldn’t update design system'
        : 'Updated design system';
  }

  if (toolName === 'get_artboard') {
    const subject = firstTitle || 'screen';
    return effectivePhase === 'running'
      ? `Reading ${subject}`
      : effectivePhase === 'error'
        ? `Couldn’t read ${subject}`
        : `Read ${subject}`;
  }

  if (toolName === 'create_artboards') {
    const label = count === 1 ? '1 screen' : count > 1 ? `${count} screens` : 'screens';
    return effectivePhase === 'running'
      ? `Creating ${label}`
      : effectivePhase === 'error'
        ? `Couldn’t create ${label}`
        : `Created ${label}`;
  }

  if (toolName === 'update_artboard') {
    const subject = firstTitle || 'screen';
    return effectivePhase === 'running'
      ? `Updating ${subject}`
      : effectivePhase === 'error'
        ? `Couldn’t update ${subject}`
        : `Updated ${subject}`;
  }

  if (toolName === 'delete_artboard') {
    const subject = firstTitle || 'screen';
    return effectivePhase === 'running'
      ? `Deleting ${subject}`
      : effectivePhase === 'error'
        ? `Couldn’t delete ${subject}`
        : `Deleted ${subject}`;
  }

  if (toolName === 'inspect_artboard') {
    return effectivePhase === 'running'
      ? 'Checking screen quality'
      : effectivePhase === 'error'
        ? 'Couldn’t check screen quality'
        : 'Checked screen quality';
  }

  if (toolName === 'board_feedback') {
    if (action === 'get') {
      return effectivePhase === 'running'
        ? 'Reading comments'
        : effectivePhase === 'error'
          ? 'Couldn’t read comments'
          : 'Read comments';
    }
    return effectivePhase === 'running'
      ? 'Resolving comment'
      : effectivePhase === 'error'
        ? 'Couldn’t resolve comment'
        : 'Resolved comment';
  }

  if (toolName === 'board_references') {
    if (action === 'list' || action === 'get') {
      return effectivePhase === 'running'
        ? 'Checking references'
        : effectivePhase === 'error'
          ? 'Couldn’t check references'
          : 'Checked references';
    }
    return effectivePhase === 'running'
      ? 'Updating references'
      : effectivePhase === 'error'
        ? 'Couldn’t update references'
        : 'Updated references';
  }

  if (toolName === 'manage_flows') {
    if (action === 'list') {
      return effectivePhase === 'running'
        ? 'Reading prototype flows'
        : effectivePhase === 'error'
          ? 'Couldn’t read prototype flows'
          : 'Read prototype flows';
    }
    return effectivePhase === 'running'
      ? 'Updating prototype flows'
      : effectivePhase === 'error'
        ? 'Couldn’t update prototype flows'
        : 'Updated prototype flows';
  }

  if (toolName === 'export_handoff') {
    return effectivePhase === 'running'
      ? 'Exporting handoff'
      : effectivePhase === 'error'
        ? 'Couldn’t export handoff'
        : 'Exported handoff';
  }

  if (summary && summary.trim().length > 0) {
    return summary.trim();
  }
  return TOOL_LABELS[toolName] ?? toolName;
}

/**
 * Extracts a clean human-readable message from an MCP error string or JSON payload.
 */
export function parseAgentErrorText(rawError: string | null | undefined): string {
  if (!rawError) {
    return 'Unknown agent error';
  }
  let cleaned = rawError.trim();
  if (!cleaned) {
    return 'Unknown agent error';
  }
  cleaned = cleaned.replace(/^MCP error\s*-?\d+\s*:\s*/i, '').trim();
  if (!cleaned) {
    return 'Unknown agent error';
  }
  const jsonStart = cleaned.indexOf('{');
  const candidate = cleaned.startsWith('{')
    ? cleaned
    : jsonStart > 0 && cleaned.endsWith('}')
      ? cleaned.slice(jsonStart)
      : null;
  if (candidate) {
    try {
      const parsed = JSON.parse(candidate) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim().length > 0) {
        return parsed.message.trim();
      }
    } catch {
      // Fall through to cleaned error string.
    }
  }
  return cleaned;
}

export interface GuestLimitNotice {
  title: string;
  detail: string;
}

export interface DescribeGuestLimitOptions {
  guestMode?: GuestMode;
  usage?: WorkspaceUsage | null;
}

/**
 * Classifies a Guest-mode quota/sign-in agent error into a calm, actionable upgrade notice.
 * Returns null for non-quota errors so genuine failures still surface as errors.
 */
export function describeGuestLimitError(
  raw: string,
  options?: DescribeGuestLimitOptions,
): GuestLimitNotice | null {
  const parsed = parseAgentErrorText(raw);
  const combined = `${raw}\n${parsed}`;
  const isQuotaOrSignIn =
    /\bQUOTA_EXCEEDED\b/i.test(combined) ||
    /sign in with github or google/i.test(combined) ||
    /guest workspaces?\b/i.test(combined);
  if (!isQuotaOrSignIn) {
    return null;
  }
  const guestMode = options?.guestMode ?? 'standard';
  const usage = options?.usage ?? null;
  if (guestMode === 'open') {
    const maxBoards = usage?.maxBoards ?? 20;
    const maxArtboards = usage?.maxArtboards ?? 100;
    const maxAssetMiB =
      usage && usage.maxAssetBytes > 0 ? Math.round(usage.maxAssetBytes / (1024 * 1024)) : 50;
    if (/upload|image|reference|font|asset/i.test(parsed)) {
      if (usage && usage.maxAssetBytes === 0) {
        return {
          title: 'Image uploads require a free account',
          detail: `Guest workspaces include ${maxBoards} boards (up to ${maxArtboards} screens) with HTML & CSS. Sign in free for 150 MiB of storage and public share links—your boards and MCP tokens carry over.`,
        };
      }
      return {
        title: `Storage limit reached (${maxAssetMiB} MiB)`,
        detail: `Guest workspaces include ${maxAssetMiB} MiB of asset storage. Delete unused assets or sign in free for 150 MiB and public share links—your boards and MCP tokens carry over.`,
      };
    }
    if (/artboard|screen/i.test(parsed)) {
      return {
        title: `Guest boards include up to ${maxArtboards} screens`,
        detail:
          'Trim unused screens on this board, or sign in free for 150 MiB of storage and public share links—your boards and MCP tokens carry over.',
      };
    }
    if (/\bboard limit\b|\d+\s+boards?\b|\bmax\b.*\bboards?\b/i.test(parsed)) {
      return {
        title: `Guest workspaces include ${maxBoards} boards`,
        detail:
          'Remove an unused board, or sign in free for 150 MiB of storage and public share links—your boards and MCP tokens carry over.',
      };
    }
    return {
      title: 'Guest workspace limit reached',
      detail: `Guest workspaces include ${maxBoards} boards, ${maxArtboards} screens per board, and ${maxAssetMiB} MiB of storage. Sign in free for 150 MiB and public share links—your boards and MCP tokens carry over.`,
    };
  }
  if (/upload|image|reference|font|asset/i.test(parsed)) {
    return {
      title: 'Image uploads require a free account',
      detail:
        'Guest workspaces include 1 board (up to 8 screens) with HTML & CSS. Sign in free to upload images, references, or fonts—your current board and MCP token carry over.',
    };
  }
  if (/artboard|screen/i.test(parsed)) {
    return {
      title: 'Guest boards include up to 8 screens',
      detail:
        'Sign in free for 30 screens per board, 5 boards, and 150 MB of image uploads—your current board and MCP token carry over.',
    };
  }
  if (/\bboard limit\b|\b1 board\b|\bmax\b.*\bboards?\b/i.test(parsed)) {
    return {
      title: 'Guest workspaces include 1 board',
      detail:
        'Design on your current board, or sign in free for 5 boards and 150 MB of image uploads—your current board and MCP token carry over.',
    };
  }
  return {
    title: 'Guest workspace limit reached',
    detail:
      'Sign in free to unlock 5 boards, 30 screens per board, and 150 MB of image uploads—your current board and MCP token carry over.',
  };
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
