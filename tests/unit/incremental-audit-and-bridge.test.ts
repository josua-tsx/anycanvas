import { describe, expect, it, vi } from 'vitest';
import {
  type CachedAuditEntry,
  computeIncrementalAudits,
} from '../../src/client/hooks/useBoardWorkflow.js';
import {
  type IframeSyncSignature,
  syncIframeStateWithSignature,
} from '../../src/client/hooks/useIframeBridge.js';
import type { Artboard } from '../../src/shared/types.js';

function makeArtboard(overrides: Partial<Artboard> = {}): Artboard {
  return {
    id: overrides.id ?? 'art-1',
    boardId: 'board-1',
    title: overrides.title ?? 'Screen 1',
    html: overrides.html ?? '<main class="p-4"><h1>Hi</h1></main>',
    tokensCss: overrides.tokensCss ?? '',
    tweakControls: overrides.tweakControls ?? [],
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    width: overrides.width ?? 375,
    height: overrides.height ?? 812,
    status: 'draft',
    currentVersionId: 'ver-1',
    idempotencyKey: null,
    viewportPreset: 'mobile',
    source: overrides.source ?? {},
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('incremental audit memo & targeted iframe bridge (AC-8)', () => {
  it('preserves ArtboardAuditReport object identity on layout-only changes and recomputes only mutated artboards', () => {
    const cache = new Map<string, CachedAuditEntry>();
    const a1 = makeArtboard({ id: 'a1', html: '<main><p>A1</p></main>' });
    const a2 = makeArtboard({ id: 'a2', html: '<main><p>A2</p></main>' });

    const first = computeIncrementalAudits(cache, [a1, a2], ':root { --x: 1; }');
    expect(Object.keys(first)).toEqual(['a1', 'a2']);

    // Move/resize a1 only (layout change) -> exact same report identity
    const a1Moved = makeArtboard({
      ...a1,
      x: 500,
      y: 300,
      width: 412,
      height: 900,
      title: 'Renamed',
    });
    const second = computeIncrementalAudits(cache, [a1Moved, a2], ':root { --x: 1; }');
    expect(second.a1).toBe(first.a1);
    expect(second.a2).toBe(first.a2);

    // Mutate a1 source.agent -> recomputes a1 only, preserves a2 identity
    const a1Agent = makeArtboard({
      ...a1Moved,
      source: { agent: 'claude', model: 'sonnet' },
    });
    const third = computeIncrementalAudits(cache, [a1Agent, a2], ':root { --x: 1; }');
    expect(third.a1).not.toBe(second.a1);
    expect(third.a2).toBe(second.a2);

    // Mutate a2 html -> recomputes a2 only, preserves a1 identity
    const a2Mutated = makeArtboard({ ...a2, html: '<main><div>Changed</div></main>' });
    const fourth = computeIncrementalAudits(cache, [a1Agent, a2Mutated], ':root { --x: 1; }');
    expect(fourth.a1).toBe(third.a1);
    expect(fourth.a2).not.toBe(third.a2);

    // Prune deleted artboards
    const fifth = computeIncrementalAudits(cache, [a2Mutated], ':root { --x: 1; }');
    expect(Object.keys(fifth)).toEqual(['a2']);
    expect(cache.has('a1')).toBe(false);

    const sixth = computeIncrementalAudits(cache, [a2Mutated], ':root { --x: 1; }', true);
    expect(sixth.a2).not.toBe(fifth.a2);
  });

  it('posts only changed postMessage types and resets on oc:ready / unmount', () => {
    const postMessage = vi.fn();
    const fakeWin = { postMessage } as unknown as Window;
    const sigMap = new Map<string, IframeSyncSignature>();

    const basePayload = {
      mode: 'select' as const,
      animating: false,
      pins: [{ id: 'c1', selector: 'h1', xPct: 10, yPct: 20, wPct: null, hPct: null }],
      flows: [{ id: 'f1', triggerSelector: 'button' }],
    };

    // Initial sync posts all 4
    syncIframeStateWithSignature('art-1', fakeWin, sigMap, basePayload, false);
    expect(postMessage).toHaveBeenCalledTimes(4);
    postMessage.mockClear();

    // Unchanged sync posts 0
    syncIframeStateWithSignature('art-1', fakeWin, sigMap, basePayload, false);
    expect(postMessage).toHaveBeenCalledTimes(0);

    // Only mode changed -> posts only oc:set-mode
    syncIframeStateWithSignature(
      'art-1',
      fakeWin,
      sigMap,
      { ...basePayload, mode: 'comment' },
      false,
    );
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage.mock.calls[0]?.[0]).toEqual({ type: 'oc:set-mode', mode: 'comment' });
    postMessage.mockClear();

    // Force sync (oc:ready) posts all 4 again
    syncIframeStateWithSignature(
      'art-1',
      fakeWin,
      sigMap,
      { ...basePayload, mode: 'comment' },
      true,
    );
    expect(postMessage).toHaveBeenCalledTimes(4);
    postMessage.mockClear();

    // Deleting signature (registerIframe null) causes full 4-message sync on next call
    sigMap.delete('art-1');
    syncIframeStateWithSignature(
      'art-1',
      fakeWin,
      sigMap,
      { ...basePayload, mode: 'comment' },
      false,
    );
    expect(postMessage).toHaveBeenCalledTimes(4);
  });
});
