import type { AgentActivitySnapshot } from '../shared/types.js';

export interface AgentActivityTrackMeta {
  toolName: string;
  agentName?: string | null;
  boardId?: string | null;
  artboardId?: string | null;
}

/**
 * Ephemeral in-memory tracker for live MCP tool invocations.
 * Never persists telemetry rows to SQLite; broadcasts updates to WebSocket subscribers.
 */
export class AgentActivityTracker {
  private activeCount = 0;
  private agentName: string | null = null;
  private toolName: string | null = null;
  private boardId: string | null = null;
  private artboardId: string | null = null;
  private lastActiveAt: string | null = null;
  private lastError: string | null = null;
  private readonly listeners = new Set<(snapshot: AgentActivitySnapshot) => void>();

  getSnapshot(): AgentActivitySnapshot {
    return {
      status: this.activeCount > 0 ? 'running' : 'idle',
      activeCount: this.activeCount,
      agentName: this.agentName,
      toolName: this.toolName,
      boardId: this.boardId,
      artboardId: this.artboardId,
      lastActiveAt: this.lastActiveAt,
      lastError: this.lastError,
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

  async track<T>(meta: AgentActivityTrackMeta, fn: () => Promise<T>): Promise<T> {
    this.activeCount += 1;
    this.toolName = meta.toolName;
    this.agentName = meta.agentName?.trim() || this.agentName || 'MCP Agent';
    if (meta.boardId !== undefined) {
      this.boardId = meta.boardId ?? this.boardId;
    }
    this.artboardId = meta.artboardId ?? null;
    this.lastActiveAt = new Date().toISOString();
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
      } else {
        this.lastError = null;
      }
      return result;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      if (this.activeCount === 0) {
        this.artboardId = null;
      }
      this.lastActiveAt = new Date().toISOString();
      this.notify();
    }
  }
}
