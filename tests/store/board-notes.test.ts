import { describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { StoreChangeEvent } from '../../src/shared/types.js';

describe('SqliteCanvasStore board_notes', () => {
  it('supports CRUD, insertion ordering (created_at, rowid), post-commit events, and ON DELETE CASCADE', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((ev) => events.push(ev));

    try {
      const board = await store.createBoard({ name: 'Notes Board' });

      const n1 = await store.createBoardNote({
        boardId: board.id,
        title: 'Hero Rationale',
        body: 'Keep CTA above fold.',
        x: 100,
        y: 120,
      });
      expect(n1.width).toBe(320);
      expect(n1.height).toBe(210);
      expect(n1.color).toBe('paper');
      expect(n1.fontSize).toBe('md');

      const n2 = await store.createBoardNote({
        boardId: board.id,
        title: 'Spacing Note',
        body: '24px card padding',
        x: 460,
        y: 120,
        width: 280,
        height: 180,
        color: 'sky',
        fontSize: 'lg',
      });
      expect(n2.color).toBe('sky');
      expect(n2.fontSize).toBe('lg');

      // Same-millisecond creation preserves insertion order via (created_at ASC, rowid ASC)
      const listed = await store.listBoardNotes(board.id);
      expect(listed.map((n) => n.id)).toEqual([n1.id, n2.id]);

      const updated = await store.updateBoardNote(n1.id, {
        title: 'Updated Rationale',
        width: 360,
        height: 240,
        color: 'mint',
        fontSize: 'sm',
      });
      expect(updated.title).toBe('Updated Rationale');
      expect(updated.width).toBe(360);
      expect(updated.height).toBe(240);
      expect(updated.color).toBe('mint');
      expect(updated.fontSize).toBe('sm');

      // Minimum width/height clamped or rejected? Store enforces >= 220 x 140
      await expect(store.updateBoardNote(n1.id, { width: 100, height: 80 })).rejects.toThrow();

      await store.deleteBoardNote(n2.id);
      expect((await store.listBoardNotes(board.id)).map((n) => n.id)).toEqual([n1.id]);

      expect(events.map((e) => e.type)).toEqual([
        'board:changed',
        'note:created',
        'note:created',
        'note:updated',
        'note:deleted',
      ]);

      // ON DELETE CASCADE when board is deleted
      await store.deleteBoard(board.id);
      expect(await store.listBoardNotes(board.id)).toEqual([]);
    } finally {
      unsubscribe();
      store.close();
    }
  });
});
