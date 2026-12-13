import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentActivityTracker } from '../../src/server/agent-activity.js';

describe('AgentActivityTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('transitions idle -> ready -> creating -> burst grace (3500ms) -> ready/idle without flicker', async () => {
    const tracker = new AgentActivityTracker();
    try {
      expect(tracker.getSnapshot().status).toBe('idle');
      expect(tracker.getSnapshot().sessionCount).toBe(0);

      tracker.registerSession('s1', 'Antigravity MCP');
      expect(tracker.getSnapshot().status).toBe('ready');
      expect(tracker.getSnapshot().sessionCount).toBe(1);
      expect(tracker.getSnapshot().sessionStartedAt).toBe('2026-01-01T00:00:00.000Z');

      await tracker.track(
        { toolName: 'create_artboard', boardId: 'b1', artboardId: 'a1' },
        async () => {
          expect(tracker.getSnapshot().status).toBe('creating');
          expect(tracker.getSnapshot().activeCount).toBe(1);
          return { ok: true };
        },
      );

      // Immediately after completion, stays 'creating' during 3500ms burst grace window
      expect(tracker.getSnapshot().status).toBe('creating');
      expect(tracker.getSnapshot().activeCount).toBe(0);

      // Advance 2000ms (still within 3500ms grace) and start another tool call
      vi.advanceTimersByTime(2000);
      expect(tracker.getSnapshot().status).toBe('creating');

      await tracker.track(
        { toolName: 'update_artboard', boardId: 'b1', artboardId: 'a1' },
        async () => {
          expect(tracker.getSnapshot().status).toBe('creating');
          return { ok: true };
        },
      );

      // Grace timer reset: after 3499ms still creating, at 3500ms returns to 'ready'
      vi.advanceTimersByTime(3499);
      expect(tracker.getSnapshot().status).toBe('creating');
      vi.advanceTimersByTime(1);
      expect(tracker.getSnapshot().status).toBe('ready');

      // Closing session transitions ready -> idle
      tracker.unregisterSession('s1');
      expect(tracker.getSnapshot().status).toBe('idle');
      expect(tracker.getSnapshot().sessionCount).toBe(0);
    } finally {
      tracker.dispose();
    }
  });

  it('caps recentEvents ring buffer at 25 entries and dispose clears pending timers', async () => {
    const tracker = new AgentActivityTracker();
    for (let i = 0; i < 30; i += 1) {
      await tracker.track({ toolName: `tool_${i}`, boardId: 'b1' }, async () => ({ ok: true }));
    }
    const snap = tracker.getSnapshot();
    expect(snap.recentEvents).toHaveLength(25);
    expect(snap.recentEvents[0]?.toolName).toBe('tool_29');
    expect(snap.recentEvents[24]?.toolName).toBe('tool_5');

    tracker.dispose();
    // Advancing time after dispose should not throw
    vi.advanceTimersByTime(5000);
  });

  it('keeps stateless HTTP sessions ready via sliding touchSessionLease until TTL expires', async () => {
    const tracker = new AgentActivityTracker();
    tracker.touchSessionLease('http:Antigravity', 'Antigravity', 10_000);
    expect(tracker.getSnapshot().status).toBe('ready');
    expect(tracker.getSnapshot().sessionCount).toBe(1);

    await tracker.track({ toolName: 'list_boards', sessionId: 'http:local:Cursor' }, async () => ({
      ok: true,
    }));
    expect(tracker.getSnapshot().recentEvents[0]?.sessionId).toBe('http:local:Cursor');

    await tracker.track({ toolName: 'get_board' }, async () => ({ ok: true }));
    expect(tracker.getSnapshot().recentEvents[0]?.sessionId).toBeNull();
    vi.advanceTimersByTime(3_500);
    expect(tracker.getSnapshot().status).toBe('ready');

    // Refresh lease at 6000ms (total 9500ms < 10000ms): should stay ready past original expiry
    vi.advanceTimersByTime(6_000);
    tracker.touchSessionLease('http:Antigravity', 'Antigravity', 10_000);
    vi.advanceTimersByTime(5_000);
    expect(tracker.getSnapshot().status).toBe('ready');

    // After full 10s idle from last touch, transitions to idle
    vi.advanceTimersByTime(5_000);
    expect(tracker.getSnapshot().status).toBe('idle');
    expect(tracker.getSnapshot().sessionCount).toBe(0);
    tracker.dispose();
  });
});
