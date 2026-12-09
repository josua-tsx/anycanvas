import { randomUUID } from 'node:crypto';
import type {
  AgentActivityEvent,
  AgentActivitySnapshot,
  AgentActivityStatus,
} from '../shared/types.js';

export const AGENT_ACTIVITY_BURST_GRACE_MS = 3_500;
export const AGENT_SESSION_LEASE_MS = 5 * 60_000;
export const MAX_AGENT_ACTIVITY_EVENTS = 25;

export interface AgentActivityTrackMeta {
  toolName: string;
  agentName?: string | null;
  boardId?: string | null;
  artboardId?: string | null;
}

/**
 * Ephemeral in-memory tracker for live MCP sessions and tool invocations.
 * Never persists telemetry rows to SQLite; broadcasts updates to WebSocket subscribers.
 */
export class AgentActivityTracker {
  private activeCount = 0;
  private burstGraceActive = false;
  private burstTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly sessions = new Map<string, { agentName: string | null; startedAt: string }>();
  private readonly sessionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private agentName: string | null = null;
  private toolName: string | null = null;
  private boardId: string | null = null;
  private artboardId: string | null = null;
  private lastActiveAt: string | null = null;
  private lastError: string | null = null;
  private recentEvents: AgentActivityEvent[] = [];
  private readonly listeners = new Set<(snapshot: AgentActivitySnapshot) => void>();

  private resolveStatus(): AgentActivityStatus {
    if (this.activeCount > 0 || this.burstGraceActive) {
      return 'creating';
    }
    if (this.sessions.size > 0) {
      return 'ready';
    }
    return 'idle';
  }

  private clearBurstTimer(): void {
    if (this.burstTimer !== null) {
      clearTimeout(this.burstTimer);
      this.burstTimer = null;
    }
  }

  getSnapshot(): AgentActivitySnapshot {
    let sessionStartedAt: string | null = null;
    for (const session of this.sessions.values()) {
      if (!sessionStartedAt || session.startedAt < sessionStartedAt) {
        sessionStartedAt = session.startedAt;
      }
    }
    return {
      status: this.resolveStatus(),
      activeCount: this.activeCount,
      sessionCount: this.sessions.size,
      sessionStartedAt,
      agentName: this.agentName,
      toolName: this.toolName,
      boardId: this.boardId,
      artboardId: this.artboardId,
      lastActiveAt: this.lastActiveAt,
      lastError: this.lastError,
      recentEvents: [...this.recentEvents],
    };
  }

  subscribe(listener: (snapshot: AgentActivitySnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors so MCP tool calls never fail due to WS broadcast issues.
      }
    }
  }

  registerSession(sessionId: string, agentName?: string | null): void {
    const startedAt = new Date().toISOString();
    const cleanedName = agentName?.trim() || null;
    this.sessions.set(sessionId, { agentName: cleanedName, startedAt });
    if (cleanedName && !this.agentName) {
      this.agentName = cleanedName;
    }
    this.notify();
  }

  touchSessionLease(
    sessionId: string,
    agentName?: string | null,
    ttlMs = AGENT_SESSION_LEASE_MS,
  ): void {
    const existing = this.sessions.get(sessionId);
    const cleanedName = agentName?.trim() || existing?.agentName || null;
    const startedAt = existing?.startedAt ?? new Date().toISOString();
    const changed = !existing || existing.agentName !== cleanedName;
    this.sessions.set(sessionId, { agentName: cleanedName, startedAt });
    if (cleanedName && !this.agentName) {
      this.agentName = cleanedName;
    }
    const prevTimer = this.sessionTimers.get(sessionId);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }
    const timer = setTimeout(() => {
      this.sessionTimers.delete(sessionId);
      this.unregisterSession(sessionId);
    }, ttlMs);
    timer.unref?.();
    this.sessionTimers.set(sessionId, timer);
    if (changed) {
      this.notify();
    }
  }

  unregisterSession(sessionId: string): void {
    const timer = this.sessionTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.sessionTimers.delete(sessionId);
    }
    if (this.sessions.delete(sessionId)) {
      this.notify();
    }
  }

  dispose(): void {
    this.clearBurstTimer();
    this.burstGraceActive = false;
    for (const timer of this.sessionTimers.values()) {
      clearTimeout(timer);
    }
    this.sessionTimers.clear();
    this.sessions.clear();
  }

  async track<T>(meta: AgentActivityTrackMeta, fn: () => Promise<T>): Promise<T> {
    this.clearBurstTimer();
    this.burstGraceActive = false;
    this.activeCount += 1;
    this.toolName = meta.toolName;
    this.agentName = meta.agentName?.trim() || this.agentName || 'MCP Agent';
    if (meta.boardId !== undefined) {
      this.boardId = meta.boardId ?? this.boardId;
    }
    this.artboardId = meta.artboardId ?? null;
    const startedAt = new Date().toISOString();
    this.lastActiveAt = startedAt;

    const eventId = randomUUID();
    const eventEntry: AgentActivityEvent = {
      id: eventId,
      toolName: meta.toolName,
      agentName: this.agentName,
      boardId: meta.boardId ?? null,
      artboardId: meta.artboardId ?? null,
      summary: `Running ${meta.toolName}`,
      status: 'running',
      startedAt,
      finishedAt: null,
    };
    this.recentEvents = [eventEntry, ...this.recentEvents].slice(0, MAX_AGENT_ACTIVITY_EVENTS);
    this.notify();

    try {
      const result = await fn();
      const maybeToolResult = result as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
      } | null;
      if (maybeToolResult && typeof maybeToolResult === 'object' && maybeToolResult.isError) {
        const errorText = maybeToolResult.content?.find(
          (item) => item?.type === 'text' && typeof item.text === 'string',
        )?.text;
        this.lastError = errorText || 'MCP tool returned an error';
        eventEntry.status = 'error';
        eventEntry.summary = `${meta.toolName} error`;
      } else {
        this.lastError = null;
        eventEntry.status = 'ok';
        eventEntry.summary = `Completed ${meta.toolName}`;
      }
      return result;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      eventEntry.status = 'error';
      eventEntry.summary = `${meta.toolName} failed`;
      throw err;
    } finally {
      const finishedAt = new Date().toISOString();
      eventEntry.finishedAt = finishedAt;
      this.activeCount = Math.max(0, this.activeCount - 1);
      if (this.activeCount === 0) {
        this.artboardId = null;
        this.burstGraceActive = true;
        this.clearBurstTimer();
        this.burstTimer = setTimeout(() => {
          this.burstTimer = null;
          this.burstGraceActive = false;
          this.notify();
        }, AGENT_ACTIVITY_BURST_GRACE_MS);
        this.burstTimer.unref?.();
      }
      this.lastActiveAt = finishedAt;
      this.notify();
    }
  }
}
