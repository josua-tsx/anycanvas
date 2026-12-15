import { describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { StoreError } from '../../src/shared/types.js';

describe('createArtboardsBatch store (AC-2, AC-3)', () => {
  it('rolls back quota overflow and ignores reused keys near maxArtboards', async () => {
    const store = new SqliteCanvasStore(':memory:');
    try {
      const board = await store.createBoard({ name: 'Quota Batch' });
      await store.createArtboardsBatch({
        boardId: board.id,
        screens: [{ title: 'Home', html: '<main>Home</main>', idempotencyKey: 'home' }],
        maxArtboards: 2,
      });

      await expect(
        store.createArtboardsBatch({
          boardId: board.id,
          screens: [
            { title: 'A', html: '<main>A</main>' },
            { title: 'B', html: '<main>B</main>' },
          ],
          maxArtboards: 2,
        }),
      ).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' } satisfies Partial<StoreError>);
      expect(await store.listArtboards(board.id)).toHaveLength(1);

      const reused = await store.createArtboardsBatch({
        boardId: board.id,
        screens: [
          { title: 'Home', html: '<main>Home</main>', idempotencyKey: 'home' },
          { title: 'Cart', html: '<main>Cart</main>', idempotencyKey: 'cart' },
        ],
        maxArtboards: 2,
      });
      expect(reused.artboards).toHaveLength(2);
      expect(reused.reusedArtboardIds).toHaveLength(1);
      expect(await store.listArtboards(board.id)).toHaveLength(2);
    } finally {
      store.close();
    }
  });
});
