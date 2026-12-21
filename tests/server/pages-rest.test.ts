import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { S3AssetStore } from '../../src/server/s3-asset-store.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type {
  Artboard,
  Board,
  BoardNote,
  BoardPage,
  BoardSection,
  StoreWsMessage,
  WsServerMessage,
} from '../../src/shared/types.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';
const PNG_1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]);

function toDataUrl(buf: Buffer, mime: string): string {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function connectWs(
  port: number,
  boardId: string,
): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  const url = `ws://127.0.0.1:${port}/ws?boardId=${encodeURIComponent(boardId)}`;
  const messages: WsServerMessage[] = [];

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        Origin: `http://127.0.0.1:${port}`,
      },
    });
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as WsServerMessage);
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitForEvent(
  messages: WsServerMessage[],
  type: string,
  timeoutMs = 1500,
): Promise<StoreWsMessage> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const found = messages.find(
      (m): m is StoreWsMessage => m.type === 'store:event' && m.event.type === type,
    );
    if (found) {
      return found;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(
    `Timed out waiting for WS event "${type}" (got: ${messages.map((m) => (m.type === 'store:event' ? m.event.type : m.type)).join(', ')})`,
  );
}

async function cloudReq(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          Host: HOST,
          Origin: ORIGIN,
          ...headers,
          ...(payload !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          if (text.startsWith('{') || text.startsWith('[')) {
            json = JSON.parse(text) as Record<string, unknown>;
          }
          resolve({
            status: res.statusCode ?? 0,
            json,
          });
        });
      },
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

describe('Pages REST API, WS sync, RBAC, and Cloud GC (AC-1, AC-2)', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  it('supports CRUD, reorder, last-page reject, pageId scoping, Move to page, cascade delete, dangling pointer clear, and WS events', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pages-rest-'));
    const server = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });
    handles.push(server);

    const bRes = await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Pages REST Board' }),
    });
    const { board } = (await bRes.json()) as { board: Board };

    const listInitRes = await fetch(`${server.url}/api/boards/${board.id}/pages`);
    expect(listInitRes.status).toBe(200);
    const { pages: initialPages } = (await listInitRes.json()) as { pages: BoardPage[] };
    expect(initialPages).toHaveLength(1);
    const page1 = initialPages[0]!;
    expect(page1.name).toBe('Page 1');

    // Deleting last remaining page -> 400 VALIDATION_ERROR
    const delLastRes = await fetch(`${server.url}/api/pages/${page1.id}`, {
      method: 'DELETE',
      headers: { Origin: server.url },
    });
    expect(delLastRes.status).toBe(400);
    const delLastBody = (await delLastRes.json()) as { code: string };
    expect(delLastBody.code).toBe('VALIDATION_ERROR');

    // Origin check blocks cross-origin POST
    const badOrigin = await fetch(`${server.url}/api/boards/${board.id}/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ name: 'Evil' }),
    });
    expect(badOrigin.status).toBe(403);

    const ws = await connectWs(server.port, board.id);
    try {
      // Create Page 2
      const createP2 = await fetch(`${server.url}/api/boards/${board.id}/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ name: 'Checkout' }),
      });
      expect(createP2.status).toBe(201);
      const { page: page2 } = (await createP2.json()) as { page: BoardPage };
      expect(page2.name).toBe('Checkout');
      expect(page2.position).toBe(1);
      await waitForEvent(ws.messages, 'page:created');

      // Rename Page 2
      const patchP2 = await fetch(`${server.url}/api/pages/${page2.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ name: 'Checkout Flow' }),
      });
      expect(patchP2.status).toBe(200);
      const { page: renamedP2 } = (await patchP2.json()) as { page: BoardPage };
      expect(renamedP2.name).toBe('Checkout Flow');
      await waitForEvent(ws.messages, 'page:updated');

      // Reorder pages
      const reorderRes = await fetch(`${server.url}/api/boards/${board.id}/pages/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ pageIds: [page2.id, page1.id] }),
      });
      expect(reorderRes.status).toBe(200);
      const { pages: reordered } = (await reorderRes.json()) as { pages: BoardPage[] };
      expect(reordered.map((p) => p.id)).toEqual([page2.id, page1.id]);

      // Create artboard, note, section scoped to page2
      const art1Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Cart', html: '<div>Cart</div>', pageId: page2.id }),
      });
      expect(art1Res.status).toBe(201);
      const { artboard: art1 } = (await art1Res.json()) as { artboard: Artboard };
      expect(art1.pageId).toBe(page2.id);

      const art2Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Landing', html: '<div>Landing</div>', pageId: page1.id }),
      });
      expect(art2Res.status).toBe(201);
      const { artboard: art2 } = (await art2Res.json()) as { artboard: Artboard };
      expect(art2.pageId).toBe(page1.id);

      const noteRes = await fetch(`${server.url}/api/boards/${board.id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Note', body: 'On P2', x: 10, y: 10, pageId: page2.id }),
      });
      expect(noteRes.status).toBe(201);
      const { note } = (await noteRes.json()) as { note: BoardNote };
      expect(note.pageId).toBe(page2.id);

      const secRes = await fetch(`${server.url}/api/boards/${board.id}/sections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Sec P2', x: 0, y: 0, pageId: page2.id }),
      });
      expect(secRes.status).toBe(201);
      const { section } = (await secRes.json()) as { section: BoardSection };
      expect(section.pageId).toBe(page2.id);

      // Move art2 from page1 -> page2 via PATCH /api/artboards/:artboardId
      const moveRes = await fetch(`${server.url}/api/artboards/${art2.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ pageId: page2.id }),
      });
      expect(moveRes.status).toBe(200);
      const { artboard: movedArt2 } = (await moveRes.json()) as { artboard: Artboard };
      expect(movedArt2.pageId).toBe(page2.id);

      // Wire flow and set decided/prototypeStart pointers onto page2 screens
      const flowRes = await fetch(`${server.url}/api/boards/${board.id}/flows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ fromArtboardId: art1.id, toArtboardId: art2.id, label: 'Go' }),
      });
      expect(flowRes.status).toBe(201);

      const ptrRes = await fetch(`${server.url}/api/boards/${board.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({
          decidedArtboardId: art1.id,
          prototypeStartArtboardId: art2.id,
        }),
      });
      expect(ptrRes.status).toBe(200);

      // Delete page2 -> cascades artboards, sections, notes, flows & clears board pointers
      ws.messages.length = 0;
      const delP2 = await fetch(`${server.url}/api/pages/${page2.id}`, {
        method: 'DELETE',
        headers: { Origin: server.url },
      });
      expect(delP2.status).toBe(200);
      expect(await delP2.json()).toEqual({ deleted: true });

      await waitForEvent(ws.messages, 'page:deleted');
      await waitForEvent(ws.messages, 'board:changed');

      const [artsAfter, secsAfter, notesAfter, flowsAfter, boardAfter] = await Promise.all([
        fetch(`${server.url}/api/boards/${board.id}/artboards`).then((r) => r.json()),
        fetch(`${server.url}/api/boards/${board.id}/sections`).then((r) => r.json()),
        fetch(`${server.url}/api/boards/${board.id}/notes`).then((r) => r.json()),
        fetch(`${server.url}/api/boards/${board.id}/flows`).then((r) => r.json()),
        fetch(`${server.url}/api/boards/${board.id}`).then((r) => r.json()),
      ]);
      expect((artsAfter as { artboards: Artboard[] }).artboards).toHaveLength(0);
      expect((secsAfter as { sections: BoardSection[] }).sections).toHaveLength(0);
      expect((notesAfter as { notes: BoardNote[] }).notes).toHaveLength(0);
      expect((flowsAfter as { flows: unknown[] }).flows).toHaveLength(0);
      expect((boardAfter as { board: Board }).board.decidedArtboardId).toBeNull();
      expect((boardAfter as { board: Board }).board.prototypeStartArtboardId).toBeNull();
    } finally {
      ws.ws.close();
    }
  });

  it('triggers Cloud orphan asset & thumbnail GC on DELETE /api/pages/:pageId and enforces viewer RBAC', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pages-cloud-gc-'));
    const r2Objects = new Map<string, Uint8Array>();
    const deleteCalls: string[] = [];

    const mockS3 = new S3AssetStore(
      {
        endpoint: 'https://r2.example.com',
        bucket: 'oc-bucket',
        region: 'auto',
        accessKeyId: 'AKID_TEST',
        secretAccessKey: 'SECRET_TEST',
      },
      {
        retryDelayMs: 0,
        fetchImpl: async (input, init) => {
          const url = new URL(String(input));
          const key = url.pathname.split('/').pop() ?? '';
          const method = init?.method ?? 'GET';
          if (method === 'HEAD') {
            return new Response(null, { status: r2Objects.has(key) ? 200 : 404 });
          }
          if (method === 'PUT') {
            const buf = new Uint8Array(await new Response(init?.body).arrayBuffer());
            r2Objects.set(key, buf);
            return new Response(null, { status: 200 });
          }
          if (method === 'DELETE') {
            deleteCalls.push(key);
            const existed = r2Objects.delete(key);
            return new Response(null, { status: existed ? 204 : 404 });
          }
          return new Response(null, { status: 405 });
        },
      },
    );

    const s = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      assetStore: mockS3,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'owner@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(s);

    const owner = createCloudTestSession(s.authStore, {
      providerUserId: 'gh-owner',
      email: 'owner@example.com',
      name: 'Owner',
    });
    s.authStore.reconcileOwnerWorkspacePlans(owner.user.id, s.runtimeConfig.plans.proEmails);
    const viewer = createCloudTestSession(s.authStore, {
      providerUserId: 'gh-viewer',
      email: 'viewer@example.com',
      name: 'Viewer',
    });

    const teamRes = await cloudReq(s.port, 'POST', '/api/workspaces', owner.headers, {
      name: 'Design Team',
    });
    const teamId = String((teamRes.json.workspace as { id: string }).id);
    s.authStore.addWorkspaceMember({ workspaceId: teamId, userId: viewer.user.id, role: 'viewer' });
    await cloudReq(s.port, 'POST', `/api/workspaces/${teamId}/switch`, viewer.headers, {});

    const bRes = await cloudReq(s.port, 'POST', '/api/boards', owner.headers, {
      name: 'Cloud Pages Board',
    });
    const boardId = String((bRes.json.board as { id: string }).id);
    const pagesRes = await cloudReq(s.port, 'GET', `/api/boards/${boardId}/pages`, viewer.headers);
    expect(pagesRes.status).toBe(200);
    const page1Id = String(((pagesRes.json.pages as BoardPage[])[0] as BoardPage).id);

    // Viewer cannot create/update/reorder/delete pages
    const viewerCreate = await cloudReq(
      s.port,
      'POST',
      `/api/boards/${boardId}/pages`,
      viewer.headers,
      { name: 'Nope' },
    );
    expect(viewerCreate.status).toBe(403);
    expect(viewerCreate.json.code).toBe('FORBIDDEN');

    const p2Res = await cloudReq(s.port, 'POST', `/api/boards/${boardId}/pages`, owner.headers, {
      name: 'Temp Page',
    });
    expect(p2Res.status).toBe(201);
    const page2Id = String((p2Res.json.page as BoardPage).id);

    expect(
      (
        await cloudReq(s.port, 'PATCH', `/api/pages/${page2Id}`, viewer.headers, {
          name: 'Viewer Edit',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await cloudReq(s.port, 'PUT', `/api/boards/${boardId}/pages/reorder`, viewer.headers, {
          pageIds: [page2Id, page1Id],
        })
      ).status,
    ).toBe(403);
    expect((await cloudReq(s.port, 'DELETE', `/api/pages/${page2Id}`, viewer.headers)).status).toBe(
      403,
    );

    // Upload two assets: key1 used only on page2, key2 used on page1
    const up1 = await cloudReq(s.port, 'POST', '/api/assets', owner.headers, {
      dataUrl: toDataUrl(PNG_1, 'image/png'),
    });
    const key1 = String((up1.json.asset as { filename: string }).filename);
    const up2 = await cloudReq(s.port, 'POST', '/api/assets', owner.headers, {
      dataUrl: toDataUrl(PNG_2, 'image/png'),
    });
    const key2 = String((up2.json.asset as { filename: string }).filename);

    const artP1 = await cloudReq(
      s.port,
      'POST',
      `/api/boards/${boardId}/artboards`,
      owner.headers,
      { title: 'Keep', html: `<img src="/oc-assets/${key2}" />`, pageId: page1Id },
    );
    expect(artP1.status).toBe(201);

    const artP2 = await cloudReq(
      s.port,
      'POST',
      `/api/boards/${boardId}/artboards`,
      owner.headers,
      { title: 'Drop', html: `<img src="/oc-assets/${key1}" />`, pageId: page2Id },
    );
    expect(artP2.status).toBe(201);
    const artP2Id = String((artP2.json.artboard as { id: string }).id);

    // Insert a thumbnail row for artP2 and store object in mock S3
    const thumbKey = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png';
    r2Objects.set(thumbKey, new Uint8Array([1, 2, 3]));
    const db = (
      s.store as unknown as {
        getDatabase: () => { prepare: (sql: string) => { run: (...args: unknown[]) => void } };
      }
    ).getDatabase();
    db.prepare(
      `INSERT INTO artboard_thumbnails (artboard_id, render_hash, asset_key, width, height, bytes, updated_at)
       VALUES (?, 'hash1', ?, 390, 800, 3, ?)`,
    ).run(artP2Id, thumbKey, new Date().toISOString());

    // Delete page2 -> key1 & thumbKey deleted from S3, key2 preserved
    const delRes = await cloudReq(s.port, 'DELETE', `/api/pages/${page2Id}`, owner.headers);
    expect(delRes.status).toBe(200);
    expect(deleteCalls).toContain(key1);
    expect(deleteCalls).toContain(thumbKey);
    expect(r2Objects.has(key1)).toBe(false);
    expect(r2Objects.has(thumbKey)).toBe(false);
    expect(r2Objects.has(key2)).toBe(true);
  });
});
