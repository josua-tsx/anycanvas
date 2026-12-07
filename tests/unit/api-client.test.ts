import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, updateBoard } from '../../src/client/lib/api.js';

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
