import { randomUUID } from 'node:crypto';
import {
  type AgentActivityEvent,
  type AgentActivitySnapshot,
  type AgentActivityStatus,
  LOCAL_WORKSPACE_ID,
} from '../shared/types.js';

export const AGENT_ACTIVITY_BURST_GRACE_MS = 3_500;
export const AGENT_SESSION_LEASE_MS = 5 * 60_000;
export const MAX_AGENT_ACTIVITY_EVENTS = 25;

export interface AgentActivityTrackMeta {
  toolName: string;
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
        this.notify(wsId);
      }
    }
  }

  dispose(): void {
    for (const state of this.workspaces.values()) {
      this.clearBurstTimer(state);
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
      agentName: state.agentName,
      boardId: meta.boardId ?? null,
      artboardId: meta.artboardId ?? null,
      summary: `Running ${meta.toolName}`,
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
      if (errorText?.includes('"uploadUrl"')) {
        // The agent was handed an upload link and continues with curl; not a failure.
        state.lastError = null;
        eventEntry.status = 'ok';
        eventEntry.summary = 'Sent upload link';
      } else if (
        maybeToolResult &&
        typeof maybeToolResult === 'object' &&
        maybeToolResult.isError
      ) {
        hadError = true;
        state.lastError = errorText || 'MCP tool returned an error';
        eventEntry.status = 'error';
        eventEntry.summary = `${meta.toolName} error`;
      } else {
        state.lastError = null;
        eventEntry.status = 'ok';
        eventEntry.summary = `Completed ${meta.toolName}`;
      }
      return result;
    } catch (err) {
      hadError = true;
      state.lastError = err instanceof Error ? err.message : String(err);
      eventEntry.status = 'error';
      eventEntry.summary = `${meta.toolName} failed`;
      throw err;
    } finally {
      const finishedAt = new Date().toISOString();
      eventEntry.finishedAt = finishedAt;
      state.activeCount = Math.max(0, state.activeCount - 1);
      if (state.activeCount === 0) {
        state.artboardId = null;
        if (hadError) {
          this.clearBurstTimer(state);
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
        }
      }
      state.lastActiveAt = finishedAt;
      this.notify(workspaceId);
    }
  }
}
