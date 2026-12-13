import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  fetchArtboardPngExport,
  getInvitePreview,
  listBoardVersions,
  onUnauthorized,
  shouldFallbackToClientPngExport,
  updateBoard,
} from '../../src/client/lib/api.js';

describe('api client stale-server handling (Track 1 AC-7)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('throws STALE_SERVER on 404 HTML/plain-text or JSON lacking structured code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('404 Not Found', { status: 404 })),
    );

    await expect(updateBoard('b1', { prototypeStartArtboardId: 'a1' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      code: 'STALE_SERVER',
      message: 'Local server may be outdated — restart Open Canvas',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })),
    );

    await expect(updateBoard('b1', { prototypeStartArtboardId: 'a1' })).rejects.toMatchObject({
      status: 404,
      code: 'STALE_SERVER',
    });
  });

  it('preserves structured StoreError NOT_FOUND 404 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'Board not found', code: 'NOT_FOUND' }), {
            status: 404,
          }),
      ),
    );

    try {
      await updateBoard('missing', { prototypeStartArtboardId: null });
      throw new Error('Expected ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(404);
      expect((err as ApiError).code).toBe('NOT_FOUND');
      expect((err as ApiError).message).toBe('Board not found');
    }
  });
});

describe('api client v5 helpers: listBoardVersions & fetchArtboardPngExport (AC-3, AC-8)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches board versions with optional limit query parameter', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            versions: [
              {
                id: 'v1',
                artboardId: 'a1',
                artboardTitle: 'Home',
                versionNumber: 2,
                note: null,
                source: {},
                createdAt: '2026-12-13T00:00:00.000Z',
              },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const list1 = await listBoardVersions('b1');
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/boards/b1/versions', expect.any(Object));
    expect(list1).toHaveLength(1);
    expect(list1[0]?.artboardTitle).toBe('Home');

    await listBoardVersions('b1', 50);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/boards/b1/versions?limit=50',
      expect.any(Object),
    );
  });

  it('returns PNG blob and parsed filename on 200', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(pngBytes, {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Content-Disposition': 'attachment; filename="hero-screen.png"',
            },
          }),
      ),
    );

    const res = await fetchArtboardPngExport('a1');
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('expected ok');
    expect(res.filename).toBe('hero-screen.png');
    expect(res.blob.size).toBe(4);
  });

  it('handles 403 PLAN_REQUIRED, 429 RATE_LIMITED with Retry-After, 503 VISION_UNAVAILABLE, and 401 unauthorized', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'Pro plan required', code: 'PLAN_REQUIRED' }), {
            status: 403,
          }),
      ),
    );
    const res403 = await fetchArtboardPngExport('a1');
    expect(res403).toEqual({
      ok: false,
      status: 403,
      code: 'PLAN_REQUIRED',
      message: 'Pro plan required',
    });
    expect(
      shouldFallbackToClientPngExport(res403 as Exclude<typeof res403, { ok: true }>, false),
    ).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'Slow down', code: 'RATE_LIMITED' }), {
            status: 429,
            headers: { 'Retry-After': '42' },
          }),
      ),
    );
    const res429 = await fetchArtboardPngExport('a1');
    expect(res429).toEqual({
      ok: false,
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSec: 42,
      message: 'Slow down',
    });
    expect(
      shouldFallbackToClientPngExport(res429 as Exclude<typeof res429, { ok: true }>, false),
    ).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'No Chromium', code: 'VISION_UNAVAILABLE' }), {
            status: 503,
          }),
      ),
    );
    const res503 = await fetchArtboardPngExport('a1');
    expect(res503).toEqual({
      ok: false,
      status: 503,
      code: 'VISION_UNAVAILABLE',
      message: 'No Chromium',
    });
    expect(
      shouldFallbackToClientPngExport(res503 as Exclude<typeof res503, { ok: true }>, false),
    ).toBe(true);
    expect(
      shouldFallbackToClientPngExport(res503 as Exclude<typeof res503, { ok: true }>, true),
    ).toBe(false);

    const onUnauth = vi.fn();
    const unsub = onUnauthorized(onUnauth);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'Unauthorized', code: 'UNAUTHORIZED' }), {
            status: 401,
          }),
      ),
    );
    const res401 = await fetchArtboardPngExport('a1');
    unsub();
    expect(onUnauth).toHaveBeenCalledTimes(1);
    expect(res401.ok).toBe(false);
    if (res401.ok) throw new Error('expected failure');
    expect(res401.status).toBe(401);
  });

  it('preserves extra error JSON fields like workspaceName on 410 INVITE_EXPIRED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: 'This invite is no longer valid',
              code: 'INVITE_EXPIRED',
              workspaceName: 'Studio North',
            }),
            { status: 410 },
          ),
      ),
    );

    try {
      await getInvitePreview('tok_expired');
      throw new Error('Expected ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(410);
      expect(apiErr.code).toBe('INVITE_EXPIRED');
      expect(apiErr.details?.workspaceName).toBe('Studio North');
    }
  });
});
