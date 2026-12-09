import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board } from '../../src/shared/types.js';

describe('Artboard status REST API (AC-3)', () => {
  let tempDir = '';
  let server: CanvasServerHandle | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  it('supports multi-screen decided status, token promotion without clearing others, and validation', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-artboard-status-rest-'));
    server = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });

    const bRes = await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Status REST' }),
    });
    const { board } = (await bRes.json()) as { board: Board };

    const a1Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        title: 'Screen 1',
        html: '<style>:root { --accent: #0ea5e9; }</style><main>1</main>',
      }),
    });
    const { artboard: art1 } = (await a1Res.json()) as { artboard: Artboard };
    expect(art1.status).toBe('draft');

    const a2Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        title: 'Screen 2',
        html: '<style>:root { --surface: #ffffff; }</style><main>2</main>',
      }),
    });
    const { artboard: art2 } = (await a2Res.json()) as { artboard: Artboard };

    // Mark both decided
    const p1 = await fetch(`${server.url}/api/artboards/${art1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ status: 'decided' }),
    });
    expect(p1.status).toBe(200);
    expect(((await p1.json()) as { artboard: Artboard }).artboard.status).toBe('decided');

    const p2 = await fetch(`${server.url}/api/artboards/${art2.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ status: 'decided' }),
    });
    expect(p2.status).toBe(200);
    expect(((await p2.json()) as { artboard: Artboard }).artboard.status).toBe('decided');

    const listRes = await fetch(`${server.url}/api/boards/${board.id}/artboards`);
    const listJson = (await listRes.json()) as { artboards: Artboard[] };
    expect(listJson.artboards.map((a) => a.status)).toEqual(['decided', 'decided']);

    // Legacy promote via POST /api/boards/:boardId/decided-artboard does not unset art1.status
    const promoteRes = await fetch(`${server.url}/api/boards/${board.id}/decided-artboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ artboardId: art2.id, promoteSystem: true, mode: 'merge' }),
    });
    expect(promoteRes.status).toBe(200);
    const promoted = (await promoteRes.json()) as { board: Board };
    expect(promoted.board.decidedArtboardId).toBe(art2.id);
    expect(promoted.board.tokensCss).toContain('--surface: #ffffff');

    // Revert art2 back to draft -> clears board.decidedArtboardId while art1 remains decided
    const p2Draft = await fetch(`${server.url}/api/artboards/${art2.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ status: 'draft' }),
    });
    expect(p2Draft.status).toBe(200);
    expect(((await p2Draft.json()) as { artboard: Artboard }).artboard.status).toBe('draft');

    const boardAfter = (await (await fetch(`${server.url}/api/boards/${board.id}`)).json()) as {
      board: Board;
    };
    expect(boardAfter.board.decidedArtboardId).toBeNull();

    const listAfter = (await (
      await fetch(`${server.url}/api/boards/${board.id}/artboards`)
    ).json()) as { artboards: Artboard[] };
    expect(listAfter.artboards.find((a) => a.id === art1.id)?.status).toBe('decided');
    expect(listAfter.artboards.find((a) => a.id === art2.id)?.status).toBe('draft');

    // Validation & 404
    const badStatus = await fetch(`${server.url}/api/artboards/${art1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ status: 'invalid' }),
    });
    expect(badStatus.status).toBe(400);

    const missingArt = await fetch(`${server.url}/api/artboards/missing-id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ status: 'decided' }),
    });
    expect(missingArt.status).toBe(404);
  });
});
