import { describe, expect, it } from 'vitest';
import {
  describeGuestLimitError,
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
    expect(formatAgentActionLabel('create_artboards')).toBe('Created screens');
    expect(formatAgentActionLabel('design_system')).toBe('Updated design system');
    expect(formatAgentActionLabel('export_handoff')).toBe('Exported handoff');
    expect(formatAgentActionLabel('custom_unknown_tool')).toBe('custom_unknown_tool');
  });

  it('formats action-aware and phase-aware labels with screen titles and counts (AC-8)', () => {
    expect(formatAgentActionLabel('boards', undefined, { action: 'get', phase: 'running' })).toBe(
      'Checking your board',
    );
    expect(formatAgentActionLabel('boards', undefined, { action: 'get', phase: 'ok' })).toBe(
      'Checked your board',
    );
    expect(
      formatAgentActionLabel('design_system', undefined, { action: 'get', phase: 'running' }),
    ).toBe('Reading design system');
    expect(
      formatAgentActionLabel('create_artboards', undefined, {
        totalScreens: 2,
        screenTitles: ['Home — Landing', 'Pricing'],
        phase: 'running',
      }),
    ).toBe('Creating 2 screens');
    expect(
      formatAgentActionLabel('create_artboards', undefined, {
        totalScreens: 2,
        screenTitles: ['Home — Landing', 'Pricing'],
        phase: 'ok',
      }),
    ).toBe('Created 2 screens');
    expect(
      formatAgentActionLabel('update_artboard', undefined, {
        screenTitle: 'Home — Landing',
        phase: 'running',
      }),
    ).toBe('Updating Home — Landing');
    expect(
      formatAgentActionLabel('update_artboard', undefined, {
        screenTitle: 'Home — Landing',
        phase: 'ok',
      }),
    ).toBe('Updated Home — Landing');
    expect(
      formatAgentActionLabel('update_artboard', undefined, {
        screenTitle: 'Home — Landing',
        phase: 'error',
      }),
    ).toBe('Couldn’t update Home — Landing');
    expect(formatAgentActionLabel('inspect_artboard', undefined, { phase: 'running' })).toBe(
      'Checking screen quality',
    );
  });

  it('parses JSON or plain-text agent errors cleanly', () => {
    expect(
      parseAgentErrorText(JSON.stringify({ error: 'Artboard not found', code: 'NOT_FOUND' })),
    ).toBe('Artboard not found');
    expect(
      parseAgentErrorText(
        'MCP error -32602: {"error":"Title is required","code":"VALIDATION_ERROR"}',
      ),
    ).toBe('Title is required');
    expect(parseAgentErrorText('MCP error -32603: Unexpected failure')).toBe('Unexpected failure');
    expect(parseAgentErrorText('  Connection timed out  ')).toBe('Connection timed out');
    expect(parseAgentErrorText(null)).toBe('Unknown agent error');
  });

  it('classifies Guest quota/sign-in errors into calm upgrade notices while ignoring non-quota errors', () => {
    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Sign in with GitHub or Google to upload images, references, or fonts.',
          code: 'QUOTA_EXCEEDED',
        }),
      ),
    ).toMatchObject({ title: 'Image uploads require a free account' });
    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Guest workspaces are limited to 1 board.',
          code: 'QUOTA_EXCEEDED',
        }),
      ),
    ).toMatchObject({
      title: 'Guest workspaces include 1 board',
      detail: expect.stringContaining('5 boards and 150 MB'),
    });
    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Guest workspaces are limited to 8 artboards per board.',
          code: 'QUOTA_EXCEEDED',
        }),
      ),
    ).toMatchObject({
      title: 'Guest boards include up to 8 screens',
      detail: expect.stringContaining('30 screens per board, 5 boards, and 150 MB'),
    });
    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Guest workspace limit reached.',
          code: 'QUOTA_EXCEEDED',
        }),
      ),
    ).toMatchObject({
      title: 'Guest workspace limit reached',
      detail: expect.stringContaining('5 boards, 30 screens per board, and 150 MB'),
    });
    expect(
      describeGuestLimitError(
        JSON.stringify({ error: 'Title is required', code: 'VALIDATION_ERROR' }),
      ),
    ).toBeNull();
  });

  it('formats open-mode guest quota notices using active usage limits', () => {
    const openUsage = {
      boards: 20,
      maxBoards: 20,
      maxArtboards: 100,
      assetBytes: 50 * 1024 * 1024,
      maxAssetBytes: 50 * 1024 * 1024,
      activeTokens: 3,
      maxTokens: 3,
      lifetimeTokensCreated: 3,
    };

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Workspace board limit reached (20 boards max).',
          code: 'QUOTA_EXCEEDED',
        }),
        { guestMode: 'open', usage: openUsage },
      ),
    ).toMatchObject({
      title: 'Guest workspaces include 20 boards',
      detail: expect.stringContaining('150 MiB'),
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Board artboard limit reached (100 artboards max).',
          code: 'QUOTA_EXCEEDED',
        }),
        { guestMode: 'open', usage: openUsage },
      ),
    ).toMatchObject({
      title: 'Guest boards include up to 100 screens',
      detail: expect.stringContaining('150 MiB'),
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error:
            'Board artboard limit is 100 artboards on this plan, and this workspace already has 102. Existing content stays editable; remove some artboards or raise the plan limit to add more.',
          code: 'QUOTA_EXCEEDED',
        }),
        { guestMode: 'open', usage: openUsage },
      ),
    ).toMatchObject({
      title: 'Guest boards include up to 100 screens',
      detail: expect.stringContaining('150 MiB'),
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Board artboard limit reached (100 artboards max).',
          code: 'QUOTA_EXCEEDED',
        }),
        { guestMode: 'open' },
      ),
    ).toMatchObject({
      title: 'Guest boards include up to 100 screens',
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Board artboard limit reached (8 artboards max).',
          code: 'QUOTA_EXCEEDED',
        }),
      ),
    ).toMatchObject({
      title: 'Guest boards include up to 8 screens',
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Workspace board limit reached (1 boards max).',
          code: 'QUOTA_EXCEEDED',
        }),
      ),
    ).toMatchObject({
      title: 'Guest workspaces include 1 board',
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Asset storage limit exceeded (50 MiB).',
          code: 'QUOTA_EXCEEDED',
        }),
        { guestMode: 'open', usage: openUsage },
      ),
    ).toMatchObject({
      title: 'Storage limit reached (50 MiB)',
      detail: expect.stringContaining('150 MiB'),
    });

    expect(
      describeGuestLimitError(
        JSON.stringify({
          error: 'Guest workspace limit reached.',
          code: 'QUOTA_EXCEEDED',
        }),
        { guestMode: 'open', usage: openUsage },
      ),
    ).toMatchObject({
      title: 'Guest workspace limit reached',
      detail: expect.stringContaining('20 boards, 100 screens per board, and 50 MiB'),
    });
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
        toolName: 'boards',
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
