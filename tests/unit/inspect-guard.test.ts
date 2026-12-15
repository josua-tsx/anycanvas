import { describe, expect, it } from 'vitest';
import { requiresInspectDiscardGuard } from '../../src/client/lib/inspect-guard.js';

describe('inspect-guard state transitions (AC-4)', () => {
  it('allows all transitions immediately when Tweaks is clean or Inspect is closed', () => {
    expect(
      requiresInspectDiscardGuard({
        rightDrawer: null,
        currentTab: 'tweaks',
        tweaksDirty: true,
        intent: { kind: 'close' },
      }),
    ).toBe(false);

    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'tweaks',
        tweaksDirty: false,
        intent: { kind: 'switch-artboard', artboardId: 'a2' },
      }),
    ).toBe(false);
  });

  it('guards close, switch-artboard, switch-drawer, and switch-board when Tweaks is dirty', () => {
    const intents = [
      { kind: 'close' } as const,
      { kind: 'switch-artboard', artboardId: 'a2' } as const,
      { kind: 'switch-drawer', drawer: 'comments' as const } as const,
      { kind: 'switch-board', boardId: 'b2' } as const,
    ];

    for (const intent of intents) {
      expect(
        requiresInspectDiscardGuard({
          rightDrawer: 'artboard-inspect',
          currentTab: 'tweaks',
          tweaksDirty: true,
          intent,
        }),
      ).toBe(true);
    }
  });

  it('allows tab switches between tweaks, audit, and read-only code without discard prompts', () => {
    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'tweaks',
        tweaksDirty: true,
        intent: { kind: 'switch-tab', tab: 'audit' },
      }),
    ).toBe(false);

    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'audit',
        tweaksDirty: true,
        intent: { kind: 'switch-tab', tab: 'tweaks' },
      }),
    ).toBe(false);

    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'code',
        tweaksDirty: false,
        intent: { kind: 'switch-tab', tab: 'tweaks' },
      }),
    ).toBe(false);
  });
});
