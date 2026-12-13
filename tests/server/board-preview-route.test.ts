import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startCanvasServer } from '../../src/server/server.js';

describe('GET /api/boards/:boardId/preview', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it('returns null for empty boards, first artboard by creation order, then decided artboard once set', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-preview-route-'));
    const server = await startCanvasServer({
      dbPath: join(dir, 'canvas.db'),
      port: 0,
      host: '127.0.0.1',
    });
    const store = server.store;
    cleanups.push(async () => {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const board = await store.createBoard({
      name: 'Preview Board',
      tokensCss: ':root { --bg: #fff; }',
    });
    const emptyRes = await fetch(`${server.url}/api/boards/${board.id}/preview`);
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ preview: null });

    const a1 = await store.createArtboard({
      boardId: board.id,
      title: 'First Screen',
      html: '<div>First</div>',
    });
    const a2 = await store.createArtboard({
      boardId: board.id,
      title: 'Second Screen',
      html: '<div>Second</div>',
    });

    const firstRes = await fetch(`${server.url}/api/boards/${board.id}/preview`);
    expect(firstRes.status).toBe(200);
    const firstJson = (await firstRes.json()) as {
      preview: { artboard: { id: string; title: string }; boardTokensCss: string } | null;
    };
    expect(firstJson.preview?.artboard.id).toBe(a1.id);
    expect(firstJson.preview?.boardTokensCss).toContain('--bg: #fff');

    await store.updateBoard(board.id, { decidedArtboardId: a2.id });
    const decidedRes = await fetch(`${server.url}/api/boards/${board.id}/preview`);
    expect(decidedRes.status).toBe(200);
    const decidedJson = (await decidedRes.json()) as {
      preview: { artboard: { id: string } } | null;
    };
    expect(decidedJson.preview?.artboard.id).toBe(a2.id);

    const missingRes = await fetch(`${server.url}/api/boards/missing-id/preview`);
    expect(missingRes.status).toBe(404);

    // Cross-workspace isolation: a board owned by another workspace returns 404
    const foreign = await store.createBoard({
      name: 'Foreign Workspace Board',
      workspaceId: 'other-ws-123',
    });
    const foreignRes = await fetch(`${server.url}/api/boards/${foreign.id}/preview`);
    expect(foreignRes.status).toBe(404);
  });
});
