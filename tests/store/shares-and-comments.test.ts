import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { StoreError } from '../../src/shared/types.js';

describe('board_shares & stakeholder comments store (AC-2, AC-3)', () => {
  let tempDir: string;
  let store: SqliteCanvasStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-shares-store-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('manages board_shares CRUD, token rotation, and cascade delete', async () => {
    const board = await store.createBoard({ name: 'Share Board' });
    expect(await store.getBoardShare(board.id)).toBeNull();
    await expect(store.rotateBoardShareToken(board.id)).rejects.toThrow(StoreError);

    const created = await store.upsertBoardShare(board.id, {
      enabled: false,
      defaultMode: 'prototype',
      allowComments: true,
    });
    expect(created.enabled).toBe(false);
    expect(created.defaultMode).toBe('prototype');
    expect(created.allowComments).toBe(true);
    expect(created.token.length).toBeGreaterThanOrEqual(32);

    const byToken = await store.getBoardShareByToken(created.token);
    expect(byToken?.id).toBe(created.id);

    const updated = await store.upsertBoardShare(board.id, { enabled: true });
    expect(updated.token).toBe(created.token);
    expect(updated.enabled).toBe(true);

    const rotated = await store.rotateBoardShareToken(board.id);
    expect(rotated.token).not.toBe(created.token);
    expect(await store.getBoardShareByToken(created.token)).toBeNull();
    expect((await store.getBoardShareByToken(rotated.token))?.id).toBe(created.id);

    await store.deleteBoard(board.id);
    expect(await store.getBoardShareByToken(rotated.token)).toBeNull();
  });

  it('enforces stakeholder comment attribution, field bounds, and maxOpenComments cap', async () => {
    const board = await store.createBoard({ name: 'Comment Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<div>Home</div>',
    });

    await expect(
      store.createComment({
        artboardId: artboard.id,
        selector: '#btn',
        elementSnippet: 'Save',
        xPct: 10,
        yPct: 10,
        body: 'Looks good',
        authorType: 'stakeholder',
        authorName: '   ',
      }),
    ).rejects.toThrow(StoreError);

    await expect(
      store.createComment({
        artboardId: artboard.id,
        selector: 'x'.repeat(513),
        elementSnippet: 'Save',
        xPct: 10,
        yPct: 10,
        body: 'Too long selector',
      }),
    ).rejects.toThrow(StoreError);

    const c1 = await store.createComment({
      artboardId: artboard.id,
      selector: '#btn',
      elementSnippet: 'Save',
      xPct: 10,
      yPct: 10,
      body: 'Make CTA brighter',
      authorType: 'stakeholder',
      authorName: '  Sarah  ',
      maxOpenComments: 1,
    });
    expect(c1.authorType).toBe('stakeholder');
    expect(c1.authorName).toBe('Sarah');

    await expect(
      store.createComment({
        artboardId: artboard.id,
        selector: '#btn',
        elementSnippet: 'Save',
        xPct: 20,
        yPct: 20,
        body: 'Second comment',
        authorType: 'stakeholder',
        authorName: 'Alex',
        maxOpenComments: 1,
      }),
    ).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });

    await store.resolveComment(c1.id);
    const c2 = await store.createComment({
      artboardId: artboard.id,
      selector: '#btn',
      elementSnippet: 'Save',
      xPct: 20,
      yPct: 20,
      body: 'Allowed after resolve',
      authorType: 'stakeholder',
      authorName: 'Alex',
      maxOpenComments: 1,
    });
    expect(c2.authorName).toBe('Alex');
  });
});
