import { randomUUID } from 'node:crypto';
import {
  type AgentActivityEvent,
  type AgentActivitySnapshot,
  type AgentActivityStatus,
  LOCAL_WORKSPACE_ID,
} from '../shared/types.js';

export const AGENT_ACTIVITY_BURST_GRACE_MS = 3_500;
export const AGENT_WAIT_CONTINUITY_MS = 45_000;
export const AGENT_SESSION_LEASE_MS = 5 * 60_000;
export const MAX_AGENT_ACTIVITY_EVENTS = 25;

export interface AgentActivityTrackMeta {
  toolName: string;
  action?: string | null;
  screenTitles?: string[];
  totalScreens?: number | null;
  sessionId?: string | null;
  agentName?: string | null;
  boardId?: string | null;
  artboardId?: string | null;
  workspaceId?: string;
}

interface WorkspaceActivityState {
  activeCount: number;
  burstGraceActive: boolean;
  burstTimer: ReturnType<typeof setTimeout> | null;
  waitingUntil: string | null;
  waitTimer: ReturnType<typeof setTimeout> | null;
  sessions: Map<string, { agentName: string | null; startedAt: string }>;
  sessionTimers: Map<string, ReturnType<typeof setTimeout>>;
  agentName: string | null;
  toolName: string | null;
  boardId: string | null;
  artboardId: string | null;
  lastActiveAt: string | null;
  lastError: string | null;
  recentEvents: AgentActivityEvent[];
}

function createWorkspaceState(): WorkspaceActivityState {
  return {
    activeCount: 0,
    burstGraceActive: false,
    burstTimer: null,
    waitingUntil: null,
    waitTimer: null,
    sessions: new Map(),
    sessionTimers: new Map(),
    agentName: null,
    toolName: null,
    boardId: null,
    artboardId: null,
    lastActiveAt: null,
    lastError: null,
    recentEvents: [],
  };
}

/**
 * Partitions MCP tool calls into read/discovery (which hold a 45s waiting window while the LLM
 * thinks/generates) vs write/inspect/handoff calls (which clear waiting immediately on finish).
 */
export function isReadDiscoveryToolCall(toolName: string, action?: string | null): boolean {
  switch (toolName) {
    case 'get_artboard':
      return true;
    case 'boards':
      return action === 'get' || action === 'list';
    case 'design_system':
      return action === 'get' || action === 'list_skills';
    case 'board_feedback':
      return action === 'get';
    case 'board_references':
      return action === 'list' || action === 'get';
    case 'manage_flows':
      return action === 'list';
    default:
      return false;
  }
}

function formatPlainEnglishSummary(
  meta: AgentActivityTrackMeta,
  phase: 'running' | 'ok' | 'error',
): string {
  const action = meta.action ?? null;
  const firstTitle = meta.screenTitles?.[0];
  const count = meta.totalScreens ?? meta.screenTitles?.length ?? 0;

  if (meta.toolName === 'boards') {
    if (action === 'get' || action === 'list') {
      return phase === 'running'
        ? 'Checking your board'
        : phase === 'error'
          ? 'Couldn’t check your board'
          : 'Checked your board';
    }
    if (action === 'create') {
      return phase === 'running'
        ? 'Creating board'
        : phase === 'error'
          ? 'Couldn’t create board'
          : 'Created board';
    }
    return phase === 'running'
      ? 'Updating board'
      : phase === 'error'
        ? 'Couldn’t update board'
        : 'Updated board';
  }

  if (meta.toolName === 'design_system') {
    if (action === 'get' || action === 'list_skills') {
      return phase === 'running'
        ? 'Reading design system'
        : phase === 'error'
          ? 'Couldn’t read design system'
          : 'Read design system';
    }
    return phase === 'running'
      ? 'Updating design system'
      : phase === 'error'
        ? 'Couldn’t update design system'
        : 'Updated design system';
  }

  if (meta.toolName === 'get_artboard') {
    const subject = firstTitle || 'screen';
    return phase === 'running'
      ? `Reading ${subject}`
      : phase === 'error'
        ? `Couldn’t read ${subject}`
        : `Read ${subject}`;
  }

  if (meta.toolName === 'create_artboards') {
    const label = count === 1 ? '1 screen' : count > 1 ? `${count} screens` : 'screens';
    return phase === 'running'
      ? `Creating ${label}`
      : phase === 'error'
        ? `Couldn’t create ${label}`
        : `Created ${label}`;
  }

  if (meta.toolName === 'update_artboard') {
    const subject = firstTitle || 'screen';
    return phase === 'running'
      ? `Updating ${subject}`
      : phase === 'error'
        ? `Couldn’t update ${subject}`
        : `Updated ${subject}`;
  }

  if (meta.toolName === 'delete_artboard') {
    const subject = firstTitle || 'screen';
    return phase === 'running'
      ? `Deleting ${subject}`
      : phase === 'error'
        ? `Couldn’t delete ${subject}`
        : `Deleted ${subject}`;
  }

  if (meta.toolName === 'inspect_artboard') {
    return phase === 'running'
      ? 'Checking screen quality'
      : phase === 'error'
        ? 'Couldn’t check screen quality'
        : 'Checked screen quality';
  }

  if (meta.toolName === 'board_feedback') {
    if (action === 'get') {
      return phase === 'running'
        ? 'Reading comments'
        : phase === 'error'
          ? 'Couldn’t read comments'
          : 'Read comments';
    }
    return phase === 'running'
      ? 'Resolving comment'
      : phase === 'error'
        ? 'Couldn’t resolve comment'
        : 'Resolved comment';
  }

  if (meta.toolName === 'board_references') {
    if (action === 'list' || action === 'get') {
      return phase === 'running'
        ? 'Checking references'
        : phase === 'error'
          ? 'Couldn’t check references'
          : 'Checked references';
    }
    return phase === 'running'
      ? 'Updating references'
      : phase === 'error'
        ? 'Couldn’t update references'
        : 'Updated references';
  }

  if (meta.toolName === 'manage_flows') {
    if (action === 'list') {
      return phase === 'running'
        ? 'Reading prototype flows'
        : phase === 'error'
          ? 'Couldn’t read prototype flows'
          : 'Read prototype flows';
    }
    return phase === 'running'
      ? 'Updating prototype flows'
      : phase === 'error'
        ? 'Couldn’t update prototype flows'
        : 'Updated prototype flows';
  }

  if (meta.toolName === 'organize_board') {
    return phase === 'running'
      ? 'Organizing board'
      : phase === 'error'
        ? 'Couldn’t organize board'
        : 'Organized board';
  }

  if (meta.toolName === 'export_handoff') {
    return phase === 'running'
      ? 'Exporting handoff'
      : phase === 'error'
        ? 'Couldn’t export handoff'
        : 'Exported handoff';
  }

  return phase === 'running'
    ? 'Working on your board'
    : phase === 'error'
      ? 'Update failed'
      : 'Completed update';
}

/**
 * Ephemeral in-memory tracker for live MCP sessions and tool invocations,
 * partitioned strictly by workspaceId.
 */
export class AgentActivityTracker {
  private readonly workspaces = new Map<string, WorkspaceActivityState>();
  private readonly listeners = new Set<
    (snapshot: AgentActivitySnapshot, workspaceId: string) => void
  >();

  private getOrCreateState(workspaceId: string): WorkspaceActivityState {
    let state = this.workspaces.get(workspaceId);
    if (!state) {
      state = createWorkspaceState();
      this.workspaces.set(workspaceId, state);
    }
    return state;
  }

  private resolveStatus(state: WorkspaceActivityState): AgentActivityStatus {
    if (state.activeCount > 0 || state.burstGraceActive) {
      return 'creating';
    }
    if (state.sessions.size > 0) {
      return 'ready';
    }
    return 'idle';
  }

  private clearBurstTimer(state: WorkspaceActivityState): void {
    if (state.burstTimer !== null) {
      clearTimeout(state.burstTimer);
      state.burstTimer = null;
    }
  }

  private clearWaitTimer(state: WorkspaceActivityState): void {
    if (state.waitTimer !== null) {
      clearTimeout(state.waitTimer);
      state.waitTimer = null;
    }
    state.waitingUntil = null;
  }

  getSnapshot(workspaceId = LOCAL_WORKSPACE_ID): AgentActivitySnapshot {
    const state = this.workspaces.get(workspaceId);
    if (!state) {
      return {
        status: 'idle',
        activeCount: 0,
        sessionCount: 0,
        sessionStartedAt: null,
        agentName: null,
        toolName: null,
        boardId: null,
        artboardId: null,
        lastActiveAt: null,
        lastError: null,
        waitingUntil: null,
        recentEvents: [],
      };
    }

    let sessionStartedAt: string | null = null;
    for (const session of state.sessions.values()) {
      if (!sessionStartedAt || session.startedAt < sessionStartedAt) {
        sessionStartedAt = session.startedAt;
      }
    }
    return {
      status: this.resolveStatus(state),
      activeCount: state.activeCount,
      sessionCount: state.sessions.size,
      sessionStartedAt,
      agentName: state.agentName,
      toolName: state.toolName,
      boardId: state.boardId,
      artboardId: state.artboardId,
      lastActiveAt: state.lastActiveAt,
      lastError: state.lastError,
      waitingUntil: state.waitingUntil,
      recentEvents: [...state.recentEvents],
    };
  }

  subscribe(listener: (snapshot: AgentActivitySnapshot, workspaceId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(workspaceId: string): void {
    const snapshot = this.getSnapshot(workspaceId);
    for (const listener of this.listeners) {
      try {
        listener(snapshot, workspaceId);
      } catch {
        // Isolate subscriber errors so MCP tool calls never fail due to WS broadcast issues.
      }
    }
  }

  registerSession(
    sessionId: string,
    agentName?: string | null,
    workspaceId = LOCAL_WORKSPACE_ID,
  ): void {
    const state = this.getOrCreateState(workspaceId);
    const startedAt = new Date().toISOString();
    const cleanedName = agentName?.trim() || null;
    state.sessions.set(sessionId, { agentName: cleanedName, startedAt });
    if (cleanedName && !state.agentName) {
      state.agentName = cleanedName;
    }
    this.notify(workspaceId);
  }

  touchSessionLease(
    sessionId: string,
    agentName?: string | null,
    ttlMs = AGENT_SESSION_LEASE_MS,
    workspaceId = LOCAL_WORKSPACE_ID,
  ): void {
    const state = this.getOrCreateState(workspaceId);
    const existing = state.sessions.get(sessionId);
    const cleanedName = agentName?.trim() || existing?.agentName || null;
    const startedAt = existing?.startedAt ?? new Date().toISOString();
    const changed = !existing || existing.agentName !== cleanedName;
    state.sessions.set(sessionId, { agentName: cleanedName, startedAt });
    if (cleanedName && !state.agentName) {
      state.agentName = cleanedName;
    }
    const prevTimer = state.sessionTimers.get(sessionId);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }
    const timer = setTimeout(() => {
      state.sessionTimers.delete(sessionId);
      this.unregisterSession(sessionId, workspaceId);
    }, ttlMs);
    timer.unref?.();
    state.sessionTimers.set(sessionId, timer);
    if (changed) {
      this.notify(workspaceId);
    }
  }

  unregisterSession(sessionId: string, workspaceId?: string): void {
    const targets = workspaceId !== undefined ? [workspaceId] : Array.from(this.workspaces.keys());
    for (const wsId of targets) {
      const state = this.workspaces.get(wsId);
      if (!state) {
        continue;
      }
      const timer = state.sessionTimers.get(sessionId);
      if (timer) {
        clearTimeout(timer);
        state.sessionTimers.delete(sessionId);
      }
      if (state.sessions.delete(sessionId)) {
        if (state.sessions.size === 0 && state.activeCount === 0) {
          this.clearWaitTimer(state);
        }
        this.notify(wsId);
      }
    }
  }

  dispose(): void {
    for (const state of this.workspaces.values()) {
      this.clearBurstTimer(state);
      this.clearWaitTimer(state);
      state.burstGraceActive = false;
      for (const timer of state.sessionTimers.values()) {
        clearTimeout(timer);
      }
      state.sessionTimers.clear();
      state.sessions.clear();
    }
    this.workspaces.clear();
  }

  async track<T>(meta: AgentActivityTrackMeta, fn: () => Promise<T>): Promise<T> {
    const workspaceId = meta.workspaceId ?? LOCAL_WORKSPACE_ID;
    const state = this.getOrCreateState(workspaceId);

    this.clearBurstTimer(state);
    this.clearWaitTimer(state);
    state.burstGraceActive = false;
    state.activeCount += 1;
    state.toolName = meta.toolName;
    state.agentName = meta.agentName?.trim() || state.agentName || null;
    if (meta.boardId !== undefined) {
      state.boardId = meta.boardId ?? state.boardId;
    }
    state.artboardId = meta.artboardId ?? null;
    const startedAt = new Date().toISOString();
    state.lastActiveAt = startedAt;

    const eventId = randomUUID();
    const eventEntry: AgentActivityEvent = {
      id: eventId,
      sessionId: meta.sessionId ?? null,
      toolName: meta.toolName,
      action: meta.action ?? null,
      ...(meta.screenTitles && meta.screenTitles.length > 0
        ? { screenTitles: meta.screenTitles }
        : {}),
      ...(meta.totalScreens !== undefined && meta.totalScreens !== null
        ? { totalScreens: meta.totalScreens }
        : {}),
      agentName: state.agentName,
      boardId: meta.boardId ?? null,
      artboardId: meta.artboardId ?? null,
      summary: formatPlainEnglishSummary(meta, 'running'),
      status: 'running',
      startedAt,
      finishedAt: null,
    };
    state.recentEvents = [eventEntry, ...state.recentEvents].slice(0, MAX_AGENT_ACTIVITY_EVENTS);
    this.notify(workspaceId);

    let hadError = false;
    try {
      const result = await fn();
      const maybeToolResult = result as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
      } | null;
      const errorText =
        maybeToolResult && typeof maybeToolResult === 'object' && maybeToolResult.isError
          ? maybeToolResult.content?.find(
              (item) => item?.type === 'text' && typeof item.text === 'string',
            )?.text
          : undefined;
      if (maybeToolResult && typeof maybeToolResult === 'object' && maybeToolResult.isError) {
        hadError = true;
        state.lastError = errorText || 'MCP tool returned an error';
        eventEntry.status = 'error';
        eventEntry.summary = formatPlainEnglishSummary(meta, 'error');
      } else {
        state.lastError = null;
        eventEntry.status = 'ok';
        eventEntry.summary = formatPlainEnglishSummary(meta, 'ok');
      }
      return result;
    } catch (err) {
      hadError = true;
      state.lastError = err instanceof Error ? err.message : String(err);
      eventEntry.status = 'error';
      eventEntry.summary = formatPlainEnglishSummary(meta, 'error');
      throw err;
    } finally {
      const finishedAt = new Date().toISOString();
      eventEntry.finishedAt = finishedAt;
      state.activeCount = Math.max(0, state.activeCount - 1);
      if (state.activeCount === 0) {
        state.artboardId = null;
        if (hadError) {
          this.clearBurstTimer(state);
          this.clearWaitTimer(state);
          state.burstGraceActive = false;
        } else {
          state.burstGraceActive = true;
          this.clearBurstTimer(state);
          state.burstTimer = setTimeout(() => {
            state.burstTimer = null;
            state.burstGraceActive = false;
            this.notify(workspaceId);
          }, AGENT_ACTIVITY_BURST_GRACE_MS);
          state.burstTimer.unref?.();

          if (isReadDiscoveryToolCall(meta.toolName, meta.action)) {
            this.clearWaitTimer(state);
            state.waitingUntil = new Date(Date.now() + AGENT_WAIT_CONTINUITY_MS).toISOString();
            state.waitTimer = setTimeout(() => {
              state.waitTimer = null;
              state.waitingUntil = null;
              this.notify(workspaceId);
            }, AGENT_WAIT_CONTINUITY_MS);
            state.waitTimer.unref?.();
          } else {
            this.clearWaitTimer(state);
          }
        }
      }
      state.lastActiveAt = finishedAt;
      this.notify(workspaceId);
    }
  }
}
