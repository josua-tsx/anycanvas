import { describe, expect, it } from 'vitest';
import {
  formatAgentActionLabel,
  groupAgentEventsBySession,
  parseAgentErrorText,
} from '../../src/client/lib/agent-hub-activity.js';
import type { AgentActivityEvent } from '../../src/shared/types.js';

function makeEvent(overrides: Partial<AgentActivityEvent>): AgentActivityEvent {
  return {
    id: 'ev-1',
    sessionId: 'sess-1',
    toolName: 'update_artboard',
    agentName: 'Cursor',
    boardId: 'board-1',
    artboardId: 'art-1',
    summary: 'Completed update_artboard',
    status: 'ok',
    startedAt: '2026-12-13T10:00:00.000Z',
    finishedAt: '2026-12-13T10:00:02.000Z',
    ...overrides,
  };
}

describe('agent-hub-activity', () => {
  it('maps MCP tool names to plain-language labels', () => {
    expect(formatAgentActionLabel('update_artboard')).toBe('Updated screen');
    expect(formatAgentActionLabel('create_artboard')).toBe('Created screen');
    expect(formatAgentActionLabel('design_system')).toBe('Updated design system');
    expect(formatAgentActionLabel('export_handoff')).toBe('Exported handoff');
    expect(formatAgentActionLabel('custom_unknown_tool')).toBe('custom_unknown_tool');
  });

  it('parses JSON or plain-text agent errors cleanly', () => {
    expect(
      parseAgentErrorText(JSON.stringify({ error: 'Artboard not found', code: 'NOT_FOUND' })),
    ).toBe('Artboard not found');
    expect(parseAgentErrorText('  Connection timed out  ')).toBe('Connection timed out');
    expect(parseAgentErrorText(null)).toBe('Unknown agent error');
  });

  it('groups events by sessionId preserving newest-first order and falling back for null sessions', () => {
    const events: AgentActivityEvent[] = [
      makeEvent({
        id: 'e3',
        sessionId: 'sess-2',
        toolName: 'update_artboard',
        startedAt: '2026-12-13T12:00:00.000Z',
      }),
      makeEvent({
        id: 'e2',
        sessionId: null,
        toolName: 'list_artboards',
        startedAt: '2026-12-13T11:00:00.000Z',
      }),
      makeEvent({
        id: 'e1',
        sessionId: 'sess-1',
        toolName: 'design_system',
        startedAt: '2026-12-13T10:00:00.000Z',
      }),
    ];

    const groups = groupAgentEventsBySession(events);
    expect(groups).toHaveLength(3);
    expect(groups[0]?.id).toBe('sess-2');
    expect(groups[0]?.label).toBe('Current session');
    expect(groups[1]?.label).toBe('Recent activity');
    expect(groups[2]?.id).toBe('sess-1');
    expect(groups[2]?.label).toBe('Previous session');
  });
});
