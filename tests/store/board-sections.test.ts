import { describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import {
  DEFAULT_SECTION_HEIGHT,
  DEFAULT_SECTION_WIDTH,
  SECTION_COLORS,
  type StoreChangeEvent,
  StoreError,
} from '../../src/shared/types.js';

describe('SqliteCanvasStore board_sections', () => {
  it('supports CRUD, defaults, insertion ordering, idempotent id create, validation, post-commit events, and ON DELETE CASCADE', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((ev) => events.push(ev));

    try {
      const board = await store.createBoard({ name: 'Sections Board' });
      const otherBoard = await store.createBoard({ name: 'Other Board' });

      // Defaults: 640 x 520, SECTION_COLORS[0]
      const s1 = await store.createBoardSection({
        boardId: board.id,
        title: 'Spec A',
        x: 100,
        y: 120,
      });
      expect(s1.width).toBe(DEFAULT_SECTION_WIDTH);
      expect(s1.height).toBe(DEFAULT_SECTION_HEIGHT);
      expect(s1.color).toBe(SECTION_COLORS[0]);
      expect(await store.getBoardSection(s1.id)).toEqual(s1);

      // Explicit dimensions & color, including exact minimum 240 x 200
      const s2 = await store.createBoardSection({
        id: 'legacy-sec-1',
        boardId: board.id,
        title: 'Spec B',
        x: 800,
        y: 120,
        width: 240,
        height: 200,
        color: '#10b981',
      });
      expect(s2.id).toBe('legacy-sec-1');
      expect(s2.width).toBe(240);
      expect(s2.height).toBe(200);
      expect(s2.color).toBe('#10b981');

      // Idempotent create with same id on same board returns existing section without duplicate or extra event
      const eventCountBeforeRetry = events.length;
      const s2Retry = await store.createBoardSection({
        id: 'legacy-sec-1',
        boardId: board.id,
        title: 'Spec B Renamed Retry',
        x: 999,
        y: 999,
      });
      expect(s2Retry).toEqual(s2);
      expect(events.length).toBe(eventCountBeforeRetry);

      // Same id on a different board is rejected
      await expect(
        store.createBoardSection({
          id: 'legacy-sec-1',
          boardId: otherBoard.id,
          title: 'Cross-board collision',
          x: 0,
          y: 0,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

      // Same-millisecond creation preserves insertion order via (created_at ASC, rowid ASC)
      const listed = await store.listBoardSections(board.id);
      expect(listed.map((s) => s.id)).toEqual([s1.id, s2.id]);

      // Update
      const updated = await store.updateBoardSection(s1.id, {
        title: 'Spec A Updated',
        x: 140,
        y: 160,
        width: 720,
        height: 560,
        color: '#a855f7',
      });
      expect(updated.title).toBe('Spec A Updated');
      expect(updated.x).toBe(140);
      expect(updated.y).toBe(160);
      expect(updated.width).toBe(720);
      expect(updated.height).toBe(560);
      expect(updated.color).toBe('#a855f7');

      // Validation errors (and no events emitted on failed writes)
      const eventsBeforeErrors = events.length;
      await expect(
        store.createBoardSection({ boardId: board.id, title: '   ', x: 0, y: 0 }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.createBoardSection({
          boardId: board.id,
          title: 'Too Narrow',
          x: 0,
          y: 0,
          width: 239,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.createBoardSection({
          boardId: board.id,
          title: 'Too Short',
          x: 0,
          y: 0,
          height: 199,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.createBoardSection({
          boardId: board.id,
          title: 'Bad X',
          x: Number.NaN,
          y: 0,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.createBoardSection({
          boardId: board.id,
          title: 'Bad Color',
          x: 0,
          y: 0,
          color: 'red;position:fixed',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.createBoardSection({
          id: '   ',
          boardId: board.id,
          title: 'Blank ID',
          x: 0,
          y: 0,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.createBoardSection({
          boardId: 'missing-board',
          title: 'No Board',
          x: 0,
          y: 0,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      await expect(store.updateBoardSection(s1.id, { title: '' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      await expect(
        store.updateBoardSection(s1.id, { width: 200, height: 150 }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.updateBoardSection('missing-section', { title: 'Nope' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(store.deleteBoardSection('missing-section')).rejects.toBeInstanceOf(StoreError);
      expect(events.length).toBe(eventsBeforeErrors);

      // Delete
      await store.deleteBoardSection(s2.id);
      expect(await store.getBoardSection(s2.id)).toBeNull();
      expect((await store.listBoardSections(board.id)).map((s) => s.id)).toEqual([s1.id]);

      expect(events.map((e) => e.type)).toEqual([
        'board:changed',
        'board:changed',
        'section:created',
        'section:created',
        'section:updated',
        'section:deleted',
      ]);

      // ON DELETE CASCADE when board is deleted
      await store.deleteBoard(board.id);
      expect(await store.listBoardSections(board.id)).toEqual([]);
    } finally {
      unsubscribe();
      store.close();
    }
  });
});
