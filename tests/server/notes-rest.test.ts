import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Board, BoardNote } from '../../src/shared/types.js';

describe('Notes REST API', () => {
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

  it('creates, lists, updates, and deletes board notes with Origin enforcement', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-notes-rest-'));
    server = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });

    const bRes = await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Notes REST' }),
    });
    const { board } = (await bRes.json()) as { board: Board };

    // Origin check blocks cross-origin POST
    const badOrigin = await fetch(`${server.url}/api/boards/${board.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ x: 10, y: 20 }),
    });
    expect(badOrigin.status).toBe(403);

    const createRes = await fetch(`${server.url}/api/boards/${board.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        title: 'API Note',
        body: 'Check contrast',
        x: 40,
        y: 80,
        color: 'cream',
        fontSize: 'lg',
      }),
    });
    expect(createRes.status).toBe(201);
    const { note } = (await createRes.json()) as { note: BoardNote };
    expect(note.title).toBe('API Note');
    expect(note.color).toBe('cream');

    const listRes = await fetch(`${server.url}/api/boards/${board.id}/notes`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { notes: BoardNote[] };
    expect(listJson.notes).toHaveLength(1);

    const patchRes = await fetch(`${server.url}/api/notes/${note.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ width: 400, height: 260, color: 'sky' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { note: BoardNote };
    expect(patched.note.width).toBe(400);
    expect(patched.note.color).toBe('sky');

    const delRes = await fetch(`${server.url}/api/notes/${note.id}`, {
      method: 'DELETE',
      headers: { Origin: server.url },
    });
    expect(delRes.status).toBe(200);

    const afterList = (await (
      await fetch(`${server.url}/api/boards/${board.id}/notes`)
    ).json()) as {
      notes: BoardNote[];
    };
    expect(afterList.notes).toHaveLength(0);
  });
});
