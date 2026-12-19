import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import type { ToolMode } from '../lib/iframe-bridge.js';

export const DEFAULT_COMPILED_CSS_TIMEOUT_MS = 1200;

export type CompiledCssEntry = { status: 'ready'; css: string } | { status: 'fallback' };

export interface BatchCompiledCssItem {
  artboardId: string;
  versionId: string;
}

const MAX_SEEDED_CACHE_ENTRIES = 256;
const seededCompiledCssCache = new Map<string, CompiledCssEntry>();

/**
 * Seeds the client compiled-CSS cache from a WS push payload so the canvas can
 * render with precompiled Tailwind CSS without issuing a `/compiled-css` round-trip.
 */
export function seedCompiledArtboardCss(artboardId: string, versionId: string, css: string): void {
  const key = `${artboardId}:${versionId}`;
  if (seededCompiledCssCache.has(key)) {
    seededCompiledCssCache.delete(key);
  }
  seededCompiledCssCache.set(key, { status: 'ready', css });
  while (seededCompiledCssCache.size > MAX_SEEDED_CACHE_ENTRIES) {
    const oldestKey = seededCompiledCssCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    seededCompiledCssCache.delete(oldestKey);
  }
}

export function getSeededCompiledArtboardCss(
  artboardId: string,
  versionId: string,
): CompiledCssEntry | undefined {
  const key = `${artboardId}:${versionId}`;
  const hit = seededCompiledCssCache.get(key);
  if (!hit) {
    return undefined;
  }
  seededCompiledCssCache.delete(key);
  seededCompiledCssCache.set(key, hit);
  return hit;
}

export function clearSeededCompiledArtboardCss(): void {
  seededCompiledCssCache.clear();
}

export interface SettledArtboardCss {
  versionId: string;
  status: 'ready' | 'fallback';
  css?: string;
}

export interface FetchCompiledCssOptions {
  artboardId: string;
  versionId: string;
  url: string;
  cache: Map<string, CompiledCssEntry>;
  inFlight: Map<string, Promise<CompiledCssEntry>>;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface FetchCompiledCssBatchOptions {
  items: readonly BatchCompiledCssItem[];
  buildBatchUrl: (items: readonly BatchCompiledCssItem[]) => string;
  cache: Map<string, CompiledCssEntry>;
  inFlight: Map<string, Promise<CompiledCssEntry>>;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface ShouldFetchCompiledCssOptions {
  artboardId: string;
  versionId: string;
  isLive: boolean;
  hasPreviewHtml: boolean;
  toolMode: ToolMode;
  runtimeLatched: ReadonlySet<string>;
  cache: ReadonlyMap<string, CompiledCssEntry>;
  settledByArtboard: ReadonlyMap<string, SettledArtboardCss>;
}

/** Determine whether a live artboard still needs a compiled-CSS fetch for this version. */
export function shouldFetchCompiledArtboardCss(options: ShouldFetchCompiledCssOptions): boolean {
  const {
    artboardId,
    versionId,
    isLive,
    hasPreviewHtml,
    toolMode,
    runtimeLatched,
    cache,
    settledByArtboard,
  } = options;
  if (!isLive || hasPreviewHtml || toolMode === 'interact') {
    return false;
  }
  const key = `${artboardId}:${versionId}`;
  if (runtimeLatched.has(key) || cache.has(key)) {
    return false;
  }
  return settledByArtboard.get(artboardId)?.versionId !== versionId;
}

export async function fetchCompiledArtboardCss(
  options: FetchCompiledCssOptions,
): Promise<CompiledCssEntry> {
  const {
    artboardId,
    versionId,
    url,
    cache,
    inFlight,
    timeoutMs = DEFAULT_COMPILED_CSS_TIMEOUT_MS,
    fetchFn = fetch,
  } = options;
  const key = `${artboardId}:${versionId}`;
  const cached = cache.get(key);
  if (cached) {
    return cached;
  }
  const existing = inFlight.get(key);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<CompiledCssEntry> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!res.ok) {
        return { status: 'fallback' };
      }
      const data = (await res.json()) as { eligible?: boolean; css?: string };
      if (data?.eligible === true && typeof data.css === 'string') {
        const entry: CompiledCssEntry = { status: 'ready', css: data.css };
        cache.set(key, entry);
        return entry;
      }
      return { status: 'fallback' };
    } catch {
      return { status: 'fallback' };
    } finally {
      clearTimeout(timer);
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

export async function fetchCompiledArtboardCssBatch(
  options: FetchCompiledCssBatchOptions,
): Promise<Map<string, CompiledCssEntry>> {
  const {
    items,
    buildBatchUrl,
    cache,
    inFlight,
    timeoutMs = DEFAULT_COMPILED_CSS_TIMEOUT_MS,
    fetchFn = fetch,
  } = options;

  const out = new Map<string, CompiledCssEntry>();
  const pendingPromises = new Map<string, Promise<CompiledCssEntry>>();
  const missing: Array<{ key: string; artboardId: string; versionId: string }> = [];
  const seen = new Set<string>();

  for (const item of items) {
    const key = `${item.artboardId}:${item.versionId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const cached = cache.get(key);
    if (cached) {
      out.set(key, cached);
      continue;
    }
    const existing = inFlight.get(key);
    if (existing) {
      pendingPromises.set(key, existing);
      continue;
    }
    missing.push({ key, artboardId: item.artboardId, versionId: item.versionId });
  }

  if (missing.length > 0) {
    const url = buildBatchUrl(
      missing.map(({ artboardId, versionId }) => ({ artboardId, versionId })),
    );
    const batchPromise = (async (): Promise<Map<string, CompiledCssEntry>> => {
      const results = new Map<string, CompiledCssEntry>();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchFn(url, {
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!res.ok) {
          for (const m of missing) {
            results.set(m.key, { status: 'fallback' });
          }
          return results;
        }
        const data = (await res.json()) as {
          results?: Record<string, { eligible?: boolean; css?: string }>;
        };
        const payload = data?.results;
        for (const m of missing) {
          const itemData = payload?.[m.key];
          if (itemData?.eligible === true && typeof itemData.css === 'string') {
            const entry: CompiledCssEntry = { status: 'ready', css: itemData.css };
            cache.set(m.key, entry);
            results.set(m.key, entry);
          } else {
            results.set(m.key, { status: 'fallback' });
          }
        }
        return results;
      } catch {
        for (const m of missing) {
          results.set(m.key, { status: 'fallback' });
        }
        return results;
      } finally {
        clearTimeout(timer);
      }
    })();

    for (const m of missing) {
      const itemPromise = batchPromise
        .then((map) => map.get(m.key) ?? { status: 'fallback' as const })
        .finally(() => {
          if (inFlight.get(m.key) === itemPromise) {
            inFlight.delete(m.key);
          }
        });
      inFlight.set(m.key, itemPromise);
      pendingPromises.set(m.key, itemPromise);
    }
  }

  if (pendingPromises.size > 0) {
    const settled = await Promise.all(
      Array.from(
        pendingPromises.entries(),
        async ([key, promise]) => [key, await promise] as const,
      ),
    );
    for (const [key, entry] of settled) {
      out.set(key, entry);
    }
  }

  return out;
}

export interface ResolveArtboardCssStateOptions {
  artboardId: string;
  versionId: string;
  isMounted: boolean;
  hasPreviewHtml: boolean;
  toolMode: ToolMode;
  fetchedEntry: CompiledCssEntry | undefined;
  settledByArtboard: Map<string, SettledArtboardCss>;
  runtimeLatched: Set<string>;
}

export function resolveArtboardCssState(options: ResolveArtboardCssStateOptions): {
  hydrated: boolean;
  pending: boolean;
  precompiledCss: string | undefined;
} {
  const {
    artboardId,
    versionId,
    isMounted,
    hasPreviewHtml,
    toolMode,
    fetchedEntry,
    settledByArtboard,
    runtimeLatched,
  } = options;

  if (!isMounted) {
    return { hydrated: false, pending: false, precompiledCss: undefined };
  }

  const key = `${artboardId}:${versionId}`;
  if (toolMode === 'interact') {
    runtimeLatched.add(key);
  }

  const forceFallback = hasPreviewHtml || toolMode === 'interact' || runtimeLatched.has(key);
  if (forceFallback) {
    const settled: SettledArtboardCss = { versionId, status: 'fallback', css: undefined };
    settledByArtboard.set(artboardId, settled);
    return { hydrated: true, pending: false, precompiledCss: undefined };
  }

  if (fetchedEntry) {
    const settled: SettledArtboardCss =
      fetchedEntry.status === 'ready'
        ? { versionId, status: 'ready', css: fetchedEntry.css }
        : { versionId, status: 'fallback', css: undefined };
    settledByArtboard.set(artboardId, settled);
    return { hydrated: true, pending: false, precompiledCss: settled.css };
  }

  const previous = settledByArtboard.get(artboardId);
  if (previous) {
    return { hydrated: true, pending: true, precompiledCss: previous.css };
  }

  return { hydrated: false, pending: false, precompiledCss: undefined };
}

export interface UseCompiledArtboardCssOptions {
  artboards: readonly Artboard[];
  liveArtboardIds: ReadonlySet<string>;
  mountedArtboardIds: ReadonlySet<string>;
  toolMode: ToolMode;
  previewHtmlByArtboardId: Record<string, string>;
  buildUrl: (artboardId: string, versionId: string) => string;
  buildBatchUrl?: (items: readonly BatchCompiledCssItem[]) => string;
  timeoutMs?: number;
}

export function useCompiledArtboardCss(options: UseCompiledArtboardCssOptions) {
  const {
    artboards,
    liveArtboardIds,
    mountedArtboardIds,
    toolMode,
    previewHtmlByArtboardId,
    buildUrl,
    buildBatchUrl,
    timeoutMs = DEFAULT_COMPILED_CSS_TIMEOUT_MS,
  } = options;

  const cacheRef = useRef<Map<string, CompiledCssEntry>>(new Map());
  const inFlightRef = useRef<Map<string, Promise<CompiledCssEntry>>>(new Map());
  const settledByArtboardRef = useRef<Map<string, SettledArtboardCss>>(new Map());
  const runtimeLatchedRef = useRef<Set<string>>(new Set());
  const [settleTick, setSettleTick] = useState(0);

  // Prune evicted artboards and stale version latches
  useEffect(() => {
    const liveVersionKeys = new Set<string>();
    for (const art of artboards) {
      if (liveArtboardIds.has(art.id)) {
        liveVersionKeys.add(`${art.id}:${art.currentVersionId}`);
      }
    }
    for (const key of runtimeLatchedRef.current) {
      if (!liveVersionKeys.has(key)) {
        runtimeLatchedRef.current.delete(key);
      }
    }
    for (const id of settledByArtboardRef.current.keys()) {
      if (!liveArtboardIds.has(id)) {
        settledByArtboardRef.current.delete(id);
      }
    }
  }, [artboards, liveArtboardIds]);

  // Fetch compiled CSS for live artboards that need it
  useEffect(() => {
    let cancelled = false;
    const pending: BatchCompiledCssItem[] = [];
    for (const art of artboards) {
      const key = `${art.id}:${art.currentVersionId}`;
      if (!cacheRef.current.has(key)) {
        const seeded = getSeededCompiledArtboardCss(art.id, art.currentVersionId);
        if (seeded) {
          cacheRef.current.set(key, seeded);
        }
      }
      if (
        !shouldFetchCompiledArtboardCss({
          artboardId: art.id,
          versionId: art.currentVersionId,
          isLive: liveArtboardIds.has(art.id),
          hasPreviewHtml: previewHtmlByArtboardId[art.id] !== undefined,
          toolMode,
          runtimeLatched: runtimeLatchedRef.current,
          cache: cacheRef.current,
          settledByArtboard: settledByArtboardRef.current,
        })
      ) {
        continue;
      }
      pending.push({ artboardId: art.id, versionId: art.currentVersionId });
    }
    if (pending.length === 0) {
      return;
    }

    if (pending.length >= 2 && buildBatchUrl) {
      void fetchCompiledArtboardCssBatch({
        items: pending,
        buildBatchUrl,
        cache: cacheRef.current,
        inFlight: inFlightRef.current,
        timeoutMs,
      }).then((entries) => {
        if (cancelled) {
          return;
        }
        for (const item of pending) {
          const entry = entries.get(`${item.artboardId}:${item.versionId}`);
          if (entry?.status === 'fallback') {
            settledByArtboardRef.current.set(item.artboardId, {
              versionId: item.versionId,
              status: 'fallback',
              css: undefined,
            });
          }
        }
        setSettleTick((t) => t + 1);
      });
    } else {
      for (const item of pending) {
        const url = buildUrl(item.artboardId, item.versionId);
        void fetchCompiledArtboardCss({
          artboardId: item.artboardId,
          versionId: item.versionId,
          url,
          cache: cacheRef.current,
          inFlight: inFlightRef.current,
          timeoutMs,
        }).then((entry) => {
          if (cancelled) {
            return;
          }
          // Store transient fallback in settledByArtboardRef via tick so entering/updating artboards settle
          if (entry.status === 'fallback') {
            settledByArtboardRef.current.set(item.artboardId, {
              versionId: item.versionId,
              status: 'fallback',
              css: undefined,
            });
          }
          setSettleTick((t) => t + 1);
        });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [
    artboards,
    liveArtboardIds,
    toolMode,
    previewHtmlByArtboardId,
    buildUrl,
    buildBatchUrl,
    timeoutMs,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: settleTick triggers recomputation when async CSS settles
  return useMemo(() => {
    const hydratedArtboardIds = new Set<string>();
    const pendingCssArtboardIds = new Set<string>();
    const precompiledCssByArtboardId: Record<string, string | undefined> = {};

    for (const art of artboards) {
      if (!liveArtboardIds.has(art.id)) {
        continue;
      }
      const key = `${art.id}:${art.currentVersionId}`;
      let cached = cacheRef.current.get(key);
      if (!cached) {
        const seeded = getSeededCompiledArtboardCss(art.id, art.currentVersionId);
        if (seeded) {
          cacheRef.current.set(key, seeded);
          cached = seeded;
        }
      }
      const previouslySettled = settledByArtboardRef.current.get(art.id);
      const fetchedEntry =
        cached ??
        (previouslySettled && previouslySettled.versionId === art.currentVersionId
          ? previouslySettled.status === 'ready' && previouslySettled.css !== undefined
            ? { status: 'ready' as const, css: previouslySettled.css }
            : { status: 'fallback' as const }
          : undefined);

      const state = resolveArtboardCssState({
        artboardId: art.id,
        versionId: art.currentVersionId,
        isMounted: mountedArtboardIds.has(art.id),
        hasPreviewHtml: previewHtmlByArtboardId[art.id] !== undefined,
        toolMode,
        fetchedEntry,
        settledByArtboard: settledByArtboardRef.current,
        runtimeLatched: runtimeLatchedRef.current,
      });

      if (state.hydrated) {
        hydratedArtboardIds.add(art.id);
        precompiledCssByArtboardId[art.id] = state.precompiledCss;
        if (state.pending) {
          pendingCssArtboardIds.add(art.id);
        }
      }
    }

    return { hydratedArtboardIds, pendingCssArtboardIds, precompiledCssByArtboardId };
  }, [
    artboards,
    liveArtboardIds,
    mountedArtboardIds,
    toolMode,
    previewHtmlByArtboardId,
    settleTick,
  ]);
}
