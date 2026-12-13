import { describe, expect, it } from 'vitest';
import { requiresInspectDiscardGuard } from '../../src/client/lib/inspect-guard.js';

describe('inspect-guard state transitions (AC-4)', () => {
  it('allows all transitions immediately when neither Tweaks nor Code is dirty or Inspect is closed', () => {
    expect(
      requiresInspectDiscardGuard({
        rightDrawer: null,
        currentTab: 'tweaks',
        tweaksDirty: true,
        codeDirty: true,
        intent: { kind: 'close' },
      }),
    ).toBe(false);

    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'tweaks',
        tweaksDirty: false,
        codeDirty: false,
        intent: { kind: 'switch-artboard', artboardId: 'a2' },
      }),
    ).toBe(false);
  });

  it('guards close, switch-artboard, switch-drawer, and switch-board when Tweaks or Code is dirty', () => {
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
          codeDirty: false,
          intent,
        }),
      ).toBe(true);

      expect(
        requiresInspectDiscardGuard({
          rightDrawer: 'artboard-inspect',
          currentTab: 'code',
          tweaksDirty: false,
          codeDirty: true,
          intent,
        }),
      ).toBe(true);
    }
  });

  it('exempts tweaks <-> audit tab switches so unsaved Tweaks drafts survive contrast audit checks', () => {
    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'tweaks',
        tweaksDirty: true,
        codeDirty: false,
        intent: { kind: 'switch-tab', tab: 'audit' },
      }),
    ).toBe(false);

    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'audit',
        tweaksDirty: true,
        codeDirty: false,
        intent: { kind: 'switch-tab', tab: 'tweaks' },
      }),
    ).toBe(false);
  });

  it('guards leaving Code tab when codeDirty is true', () => {
    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'code',
        tweaksDirty: false,
        codeDirty: true,
        intent: { kind: 'switch-tab', tab: 'tweaks' },
      }),
    ).toBe(true);

    expect(
      requiresInspectDiscardGuard({
        rightDrawer: 'artboard-inspect',
        currentTab: 'code',
        tweaksDirty: false,
        codeDirty: true,
        intent: { kind: 'switch-tab', tab: 'code' },
      }),
    ).toBe(false);
  });
});
