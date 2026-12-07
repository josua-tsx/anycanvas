import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, Flow } from '../../src/shared/types.js';

let tempDir = '';
let handle: CanvasServerHandle;

async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { Origin: handle.url };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const res = await fetch(`${handle.url}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body,
  });
  const text = await res.text();
  const data = text.length > 0 ? (JSON.parse(text) as T) : (undefined as T);
  return { status: res.status, data };
}

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-flows-rest-'));
  handle = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
});

afterEach(async () => {
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('REST flow routes, prototypeStartArtboardId & handoff.zip', () => {
  it('supports flow CRUD, board prototypeStartArtboardId, validation errors, and handoff.zip filtering (AC-6, AC-8)', async () => {
    const { data: bRes } = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: { name: 'Prototype REST' },
    });
    const board = bRes.board;

    const { data: a1Res } = await api<{ artboard: Artboard }>(`/api/boards/${board.id}/artboards`, {
      method: 'POST',
      body: { title: 'Home', html: '<button id="go">Go</button>' },
    });
    const { data: a2Res } = await api<{ artboard: Artboard }>(`/api/boards/${board.id}/artboards`, {
      method: 'POST',
      body: { title: 'Cart', html: '<div>Cart</div>' },
    });
    const { data: a3Res } = await api<{ artboard: Artboard }>(`/api/boards/${board.id}/artboards`, {
      method: 'POST',
      body: { title: 'Done', html: '<div>Done</div>' },
    });
    const a1 = a1Res.artboard;
    const a2 = a2Res.artboard;
    const a3 = a3Res.artboard;

    // Pin prototypeStartArtboardId
    const pinRes = await api<{ board: Board }>(`/api/boards/${board.id}`, {
      method: 'PATCH',
      body: { prototypeStartArtboardId: a1.id },
    });
    expect(pinRes.status).toBe(200);
    expect(pinRes.data.board.prototypeStartArtboardId).toBe(a1.id);

    // Invalid prototypeStartArtboardId
    const badPin = await api<{ code: string }>(`/api/boards/${board.id}`, {
      method: 'PATCH',
      body: { prototypeStartArtboardId: 'non-existent' },
    });
    expect(badPin.status).toBe(400);
    expect(badPin.data.code).toBe('VALIDATION_ERROR');

    // Create flows
    const create1 = await api<{ flow: Flow }>(`/api/boards/${board.id}/flows`, {
      method: 'POST',
      body: {
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: '#go',
        label: 'Go to Cart',
        transition: 'slide-left',
      },
    });
    expect(create1.status).toBe(201);
    expect(create1.data.flow.transition).toBe('slide-left');

    const create2 = await api<{ flow: Flow }>(`/api/boards/${board.id}/flows`, {
      method: 'POST',
      body: {
        fromArtboardId: a2.id,
        toArtboardId: a3.id,
        label: 'Finish',
      },
    });
    expect(create2.status).toBe(201);
    expect(create2.data.flow.transition).toBe('fade');

    // Self-loop rejected with 400
    const selfLoop = await api<{ code: string }>(`/api/boards/${board.id}/flows`, {
      method: 'POST',
      body: { fromArtboardId: a1.id, toArtboardId: a1.id },
    });
    expect(selfLoop.status).toBe(400);
    expect(selfLoop.data.code).toBe('VALIDATION_ERROR');

    // List flows
    const listRes = await api<{ flows: Flow[] }>(`/api/boards/${board.id}/flows`);
    expect(listRes.status).toBe(200);
    expect(listRes.data.flows).toHaveLength(2);

    // Patch flow
    const patchRes = await api<{ flow: Flow }>(`/api/flows/${create1.data.flow.id}`, {
      method: 'PATCH',
      body: { label: 'Updated Cart', transition: 'instant' },
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.data.flow.label).toBe('Updated Cart');
    expect(patchRes.data.flow.transition).toBe('instant');

    // Handoff zip subset filters flows to both endpoints selected
    const zipRes = await fetch(
      `${handle.url}/api/boards/${board.id}/handoff.zip?artboardIds=${a1.id},${a2.id}`,
      { headers: { Origin: handle.url } },
    );
    expect(zipRes.status).toBe(200);
    const bytes = new Uint8Array(await zipRes.arrayBuffer());
    const files = unzipSync(bytes);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as {
      board: Board;
      flows: Flow[];
    };
    expect(manifest.board.prototypeStartArtboardId).toBe(a1.id);
    expect(manifest.flows.map((f) => f.id)).toEqual([create1.data.flow.id]);

    // Delete flow
    const delRes = await fetch(`${handle.url}/api/flows/${create1.data.flow.id}`, {
      method: 'DELETE',
      headers: { Origin: handle.url },
    });
    expect(delRes.status).toBe(204);
    const listAfter = await api<{ flows: Flow[] }>(`/api/boards/${board.id}/flows`);
    expect(listAfter.data.flows.map((f) => f.id)).toEqual([create2.data.flow.id]);
  });
});
