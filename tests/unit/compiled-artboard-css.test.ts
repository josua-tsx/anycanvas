import { describe, expect, it, vi } from 'vitest';
import {
  type CompiledCssEntry,
  DEFAULT_COMPILED_CSS_TIMEOUT_MS,
  fetchCompiledArtboardCss,
  fetchCompiledArtboardCssBatch,
  resolveArtboardCssState,
  type SettledArtboardCss,
  shouldFetchCompiledArtboardCss,
} from '../../src/client/hooks/useCompiledArtboardCss.js';

describe('useCompiledArtboardCss state machine & fetcher (AC-2, AC-5, AC-6)', () => {
  it('deduplicates concurrent requests by artboardId:versionId and caches ready results', async () => {
    const cache = new Map<string, CompiledCssEntry>();
    const inFlight = new Map<string, Promise<CompiledCssEntry>>();
    let resolveFetch: ((res: Response) => void) | null = null;
    const fetchFn = vi.fn(
      () =>
        new Promise<Response>((r) => {
          resolveFetch = r;
        }),
    );

    const p1 = fetchCompiledArtboardCss({
      artboardId: 'a1',
      versionId: 'v1',
      url: '/api/artboards/a1/compiled-css?v=v1&cv=1',
      cache,
      inFlight,
      timeoutMs: 250,
      fetchFn,
    });
    const p2 = fetchCompiledArtboardCss({
      artboardId: 'a1',
      versionId: 'v1',
      url: '/api/artboards/a1/compiled-css?v=v1&cv=1',
      cache,
      inFlight,
      timeoutMs: 250,
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    resolveFetch!(
      new Response(JSON.stringify({ eligible: true, css: '.p-4{padding:1rem}', hash: 'h1' }), {
        status: 200,
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ status: 'ready', css: '.p-4{padding:1rem}' });
    expect(r2).toEqual(r1);
    expect(cache.get('a1:v1')).toEqual({ status: 'ready', css: '.p-4{padding:1rem}' });

    // Subsequent call hits cache without fetching
    const r3 = await fetchCompiledArtboardCss({
      artboardId: 'a1',
      versionId: 'v1',
      url: '/api/artboards/a1/compiled-css?v=v1&cv=1',
      cache,
      inFlight,
      timeoutMs: 250,
      fetchFn,
    });
    expect(r3).toEqual(r1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('falls back silently without caching on 401, 404, { eligible: false }, or 250ms timeout', async () => {
    const cache = new Map<string, CompiledCssEntry>();
    const inFlight = new Map<string, Promise<CompiledCssEntry>>();

    for (const status of [401, 404, 500]) {
      const res = await fetchCompiledArtboardCss({
        artboardId: 'a1',
        versionId: 'v1',
        url: '/api/artboards/a1/compiled-css?v=v1&cv=1',
        cache,
        inFlight,
        timeoutMs: 250,
        fetchFn: vi.fn(async () => new Response('err', { status })),
      });
      expect(res).toEqual({ status: 'fallback' });
      expect(cache.has('a1:v1')).toBe(false);
    }

    const ineligible = await fetchCompiledArtboardCss({
      artboardId: 'a1',
      versionId: 'v1',
      url: '/api/artboards/a1/compiled-css?v=v1&cv=1',
      cache,
      inFlight,
      timeoutMs: 250,
      fetchFn: vi.fn(
        async () =>
          new Response(JSON.stringify({ eligible: false, reason: 'has_script' }), { status: 200 }),
      ),
    });
    expect(ineligible).toEqual({ status: 'fallback' });
    expect(cache.has('a1:v1')).toBe(false);

    // Timeout abort -> fallback
    const timedOut = await fetchCompiledArtboardCss({
      artboardId: 'a1',
      versionId: 'v1',
      url: '/api/artboards/a1/compiled-css?v=v1&cv=1',
      cache,
      inFlight,
      timeoutMs: 15,
      fetchFn: vi.fn(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }),
      ),
    });
    expect(timedOut).toEqual({ status: 'fallback' });
  });

  it('retains previous settled srcdoc across versionId updates until new version settles, and latches live_runtime_tw across Interact -> Select', () => {
    const settledByArtboard = new Map<
      string,
      { versionId: string; status: 'ready' | 'fallback'; css?: string }
    >();
    const runtimeLatched = new Set<string>();

    // Entering artboard while pending stays unhydrated
    const enteringPending = resolveArtboardCssState({
      artboardId: 'a1',
      versionId: 'v1',
      isMounted: true,
      hasPreviewHtml: false,
      toolMode: 'select',
      fetchedEntry: undefined,
      settledByArtboard,
      runtimeLatched,
    });
    expect(enteringPending.hydrated).toBe(false);

    // v1 settles ready -> hydrated with compiled CSS
    const v1Ready = resolveArtboardCssState({
      artboardId: 'a1',
      versionId: 'v1',
      isMounted: true,
      hasPreviewHtml: false,
      toolMode: 'select',
      fetchedEntry: { status: 'ready', css: '.v1{}' },
      settledByArtboard,
      runtimeLatched,
    });
    expect(v1Ready).toEqual({ hydrated: true, pending: false, precompiledCss: '.v1{}' });

    // v2 starts pending -> retains v1 settled CSS while v2 compiles
    const v2Pending = resolveArtboardCssState({
      artboardId: 'a1',
      versionId: 'v2',
      isMounted: true,
      hasPreviewHtml: false,
      toolMode: 'select',
      fetchedEntry: undefined,
      settledByArtboard,
      runtimeLatched,
    });
    expect(v2Pending).toEqual({ hydrated: true, pending: true, precompiledCss: '.v1{}' });

    // v2 settles ready -> updates to v2 CSS
    const v2Ready = resolveArtboardCssState({
      artboardId: 'a1',
      versionId: 'v2',
      isMounted: true,
      hasPreviewHtml: false,
      toolMode: 'select',
      fetchedEntry: { status: 'ready', css: '.v2{}' },
      settledByArtboard,
      runtimeLatched,
    });
    expect(v2Ready).toEqual({ hydrated: true, pending: false, precompiledCss: '.v2{}' });

    // Switching to Interact latches live_runtime_tw (precompiledCss = undefined)
    const interactState = resolveArtboardCssState({
      artboardId: 'a1',
      versionId: 'v2',
      isMounted: true,
      hasPreviewHtml: false,
      toolMode: 'interact',
      fetchedEntry: { status: 'ready', css: '.v2{}' },
      settledByArtboard,
      runtimeLatched,
    });
    expect(interactState).toEqual({ hydrated: true, pending: false, precompiledCss: undefined });
    expect(runtimeLatched.has('a1:v2')).toBe(true);

    // Switching back to Select keeps live_runtime_tw latched until eviction or version change
    const backToSelect = resolveArtboardCssState({
      artboardId: 'a1',
      versionId: 'v2',
      isMounted: true,
      hasPreviewHtml: false,
      toolMode: 'select',
      fetchedEntry: { status: 'ready', css: '.v2{}' },
      settledByArtboard,
      runtimeLatched,
    });
    expect(backToSelect).toEqual({ hydrated: true, pending: false, precompiledCss: undefined });
  });

  it('skips re-fetching live fallback artboards until versionId advances or the artboard is evicted', () => {
    const cache = new Map<string, CompiledCssEntry>();
    const runtimeLatched = new Set<string>();
    const settledByArtboard = new Map<string, SettledArtboardCss>([
      ['a1', { versionId: 'v1', status: 'fallback' }],
    ]);

    expect(
      shouldFetchCompiledArtboardCss({
        artboardId: 'a1',
        versionId: 'v1',
        isLive: true,
        hasPreviewHtml: false,
        toolMode: 'select',
        runtimeLatched,
        cache,
        settledByArtboard,
      }),
    ).toBe(false);

    // Version bump triggers a fresh fetch
    expect(
      shouldFetchCompiledArtboardCss({
        artboardId: 'a1',
        versionId: 'v2',
        isLive: true,
        hasPreviewHtml: false,
        toolMode: 'select',
        runtimeLatched,
        cache,
        settledByArtboard,
      }),
    ).toBe(true);

    // Eviction clears settledByArtboard so re-entering retries
    settledByArtboard.delete('a1');
    expect(
      shouldFetchCompiledArtboardCss({
        artboardId: 'a1',
        versionId: 'v1',
        isLive: true,
        hasPreviewHtml: false,
        toolMode: 'select',
        runtimeLatched,
        cache,
        settledByArtboard,
      }),
    ).toBe(true);
  });

  it('batches multiple items into one request, dedupes against inFlight, and uses a 1200ms default timeout', async () => {
    expect(DEFAULT_COMPILED_CSS_TIMEOUT_MS).toBe(1200);
    const cache = new Map<string, CompiledCssEntry>();
    const inFlight = new Map<string, Promise<CompiledCssEntry>>();
    let resolveBatch: ((res: Response) => void) | null = null;
    const fetchFn = vi.fn(
      () =>
        new Promise<Response>((r) => {
          resolveBatch = r;
        }),
    );
    const buildBatchUrl = (items: ReadonlyArray<{ artboardId: string; versionId: string }>) =>
      `/api/boards/b1/compiled-css?items=${items.map((i) => `${i.artboardId}:${i.versionId}`).join(',')}`;

    const batchPromise = fetchCompiledArtboardCssBatch({
      items: [
        { artboardId: 'a1', versionId: 'v1' },
        { artboardId: 'a2', versionId: 'v1' },
        { artboardId: 'a1', versionId: 'v1' },
      ],
      buildBatchUrl,
      cache,
      inFlight,
      fetchFn,
    });
    // Single-item caller joins the in-flight batch request instead of issuing a second HTTP call
    const singleJoin = fetchCompiledArtboardCss({
      artboardId: 'a1',
      versionId: 'v1',
      url: '/api/artboards/a1/compiled-css?v=v1',
      cache,
      inFlight,
      fetchFn,
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/boards/b1/compiled-css?items=a1:v1,a2:v1',
      expect.objectContaining({ credentials: 'same-origin' }),
    );

    resolveBatch!(
      new Response(
        JSON.stringify({
          results: {
            'a1:v1': { eligible: true, css: '.a1{}', hash: 'h1' },
            'a2:v1': { eligible: false, reason: 'has_script' },
          },
        }),
        { status: 200 },
      ),
    );

    const [batchMap, joined] = await Promise.all([batchPromise, singleJoin]);
    expect(batchMap.get('a1:v1')).toEqual({ status: 'ready', css: '.a1{}' });
    expect(batchMap.get('a2:v1')).toEqual({ status: 'fallback' });
    expect(joined).toEqual({ status: 'ready', css: '.a1{}' });
    expect(cache.has('a1:v1')).toBe(true);
    expect(cache.has('a2:v1')).toBe(false);
    expect(inFlight.size).toBe(0);

    // Failed batch falls back silently without caching
    const failRes = await fetchCompiledArtboardCssBatch({
      items: [{ artboardId: 'a3', versionId: 'v1' }],
      buildBatchUrl,
      cache,
      inFlight,
      fetchFn: vi.fn(async () => new Response('boom', { status: 500 })),
    });
    expect(failRes.get('a3:v1')).toEqual({ status: 'fallback' });
    expect(cache.has('a3:v1')).toBe(false);
  });
});
