import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startCanvasServer, type CanvasServerHandle } from '../../src/server/server.js';
import {
  MAX_ARTBOARD_HTML_BYTES,
  MAX_DESIGN_MD_BYTES,
  type Artboard,
  type ArtboardVersion,
  type Board,
} from '../../src/shared/types.js';

let tempDir = '';
let handle: CanvasServerHandle;

async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    Origin: handle.url,
  };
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
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-rest-'));
  handle = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
});

afterEach(async () => {
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('REST API CRUD, versioning, and linked DESIGN.md reads', () => {
  it('supports Board CRUD and cascade delete via REST (FR-1, FR-2)', async () => {
    const created = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: {
        name: 'Marketing Site',
        designMd: '# Brand\nUse Indigo',
        tokensCss: ':root { --primary: #4f46e5; }',
      },
    });
    expect(created.status).toBe(201);
    const boardId = created.data.board.id;
    expect(created.data.board.name).toBe('Marketing Site');

    const listed = await api<{ boards: Board[] }>('/api/boards');
    expect(listed.status).toBe(200);
    expect(listed.data.boards).toHaveLength(1);

    const fetched = await api<{ board: Board }>(`/api/boards/${boardId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.data.board.designMd).toBe('# Brand\nUse Indigo');

    const updated = await api<{ board: Board }>(`/api/boards/${boardId}`, {
      method: 'PATCH',
      body: {
        name: 'Product Launch',
        tokensCss: ':root { --primary: #0ea5e9; }',
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.data.board.name).toBe('Product Launch');
    expect(updated.data.board.tokensCss).toBe(':root { --primary: #0ea5e9; }');

    const artboardRes = await api<{ artboard: Artboard }>(`/api/boards/${boardId}/artboards`, {
      method: 'POST',
      body: { title: 'Hero', html: '<div>Hero</div>' },
    });
    expect(artboardRes.status).toBe(201);
    const artboardId = artboardRes.data.artboard.id;

    const deleted = await api<{ deleted: boolean }>(`/api/boards/${boardId}`, {
      method: 'DELETE',
    });
    expect(deleted.status).toBe(200);
    expect(deleted.data.deleted).toBe(true);

    const afterDelete = await api<{ error: string }>(`/api/boards/${boardId}`);
    expect(afterDelete.status).toBe(404);
    expect(await handle.store.listArtboards(boardId)).toEqual([]);
    expect(await handle.store.listArtboardVersions(artboardId)).toEqual([]);
  });

  it('supports Artboard CRUD, layout updates, payload validation, and version revert (FR-12)', async () => {
    const {
      data: { board },
    } = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: { name: 'App Screens' },
    });

    const created = await api<{ artboard: Artboard }>(`/api/boards/${board.id}/artboards`, {
      method: 'POST',
      body: {
        title: 'Dashboard',
        html: '<div>v1</div>',
        source: { agent: 'antigravity', model: 'gemini' },
      },
    });
    expect(created.status).toBe(201);
    const artboardId = created.data.artboard.id;
    const v1Id = created.data.artboard.currentVersionId;

    const updated = await api<{ artboard: Artboard }>(`/api/artboards/${artboardId}`, {
      method: 'PATCH',
      body: {
        html: '<div>v2</div>',
        note: 'Second iteration',
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.data.artboard.html).toBe('<div>v2</div>');
    expect(updated.data.artboard.currentVersionId).not.toBe(v1Id);

    const layout = await api<{ artboard: Artboard }>(`/api/artboards/${artboardId}/layout`, {
      method: 'PATCH',
      body: { x: 120, y: 80, viewportPreset: 'mobile' },
    });
    expect(layout.status).toBe(200);
    expect(layout.data.artboard.x).toBe(120);
    expect(layout.data.artboard.y).toBe(80);
    expect(layout.data.artboard.viewportPreset).toBe('mobile');
    expect(layout.data.artboard.width).toBe(390);

    const versions = await api<{ versions: ArtboardVersion[] }>(
      `/api/artboards/${artboardId}/versions`,
    );
    expect(versions.status).toBe(200);
    expect(versions.data.versions.map((v) => v.versionNumber)).toEqual([1, 2]);

    const reverted = await api<{ artboard: Artboard }>(`/api/artboards/${artboardId}/revert`, {
      method: 'POST',
      body: { versionId: v1Id },
    });
    expect(reverted.status).toBe(200);
    expect(reverted.data.artboard.html).toBe('<div>v1</div>');

    const versionsAfterRevert = await api<{ versions: ArtboardVersion[] }>(
      `/api/artboards/${artboardId}/versions`,
    );
    expect(versionsAfterRevert.data.versions).toHaveLength(3);
    expect(versionsAfterRevert.data.versions[2]?.note).toContain('v1');

    const unknownRevert = await api<{ error: string }>(`/api/artboards/${artboardId}/revert`, {
      method: 'POST',
      body: { versionId: 'non-existent-version' },
    });
    expect(unknownRevert.status).toBe(404);

    const oversized = await api<{ error: string }>(`/api/artboards/${artboardId}`, {
      method: 'PATCH',
      body: { html: 'a'.repeat(MAX_ARTBOARD_HTML_BYTES + 1) },
    });
    expect(oversized.status).toBe(413);

    const missingArtboard = await api<{ error: string }>('/api/artboards/missing-id');
    expect(missingArtboard.status).toBe(404);
  });

  it('refreshes linked DESIGN.md from regular UTF-8 files up to 256 KB and rejects invalid paths without mutating board state (FR-3)', async () => {
    const {
      data: { board },
    } = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: {
        name: 'Design Sync Board',
        designMd: '# Initial Cached Design',
      },
    });

    const designFile = join(tempDir, 'DESIGN.md');
    const exactLimitContent = 'x'.repeat(MAX_DESIGN_MD_BYTES);
    writeFileSync(designFile, exactLimitContent, 'utf8');

    const okRefresh = await api<{ board: Board }>(`/api/boards/${board.id}/design-md/refresh`, {
      method: 'POST',
      body: { path: designFile },
    });
    expect(okRefresh.status).toBe(200);
    expect(okRefresh.data.board.designMd).toBe(exactLimitContent);
    expect(okRefresh.data.board.linkedDesignMdPath).toBe(designFile);

    // Update file on disk and refresh using stored linkedDesignMdPath (no body path)
    writeFileSync(designFile, '# Updated From Disk', 'utf8');
    const secondRefresh = await api<{ board: Board }>(
      `/api/boards/${board.id}/design-md/refresh`,
      { method: 'POST', body: {} },
    );
    expect(secondRefresh.status).toBe(200);
    expect(secondRefresh.data.board.designMd).toBe('# Updated From Disk');

    const assertPreserved = async () => {
      const current = await handle.store.getBoard(board.id);
      expect(current?.designMd).toBe('# Updated From Disk');
      expect(current?.linkedDesignMdPath).toBe(designFile);
    };

    // Missing file
    const missingRes = await api<{ error: string; code: string }>(
      `/api/boards/${board.id}/design-md/refresh`,
      {
        method: 'POST',
        body: { path: join(tempDir, 'does-not-exist.md') },
      },
    );
    expect(missingRes.status).toBe(422);
    expect(missingRes.data.error).toBeTruthy();
    await assertPreserved();

    // Non-regular directory
    const dirPath = join(tempDir, 'subdir');
    mkdirSync(dirPath);
    const dirRes = await api<{ error: string }>(`/api/boards/${board.id}/design-md/refresh`, {
      method: 'POST',
      body: { path: dirPath },
    });
    expect(dirRes.status).toBe(422);
    await assertPreserved();

    // Non-regular device (/dev/null on POSIX)
    if (process.platform !== 'win32') {
      const devNullRes = await api<{ error: string }>(
        `/api/boards/${board.id}/design-md/refresh`,
        {
          method: 'POST',
          body: { path: '/dev/null' },
        },
      );
      expect(devNullRes.status).toBe(422);
      await assertPreserved();
    }

    // Unreadable file
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const unreadable = join(tempDir, 'unreadable.md');
      writeFileSync(unreadable, '# Secret', 'utf8');
      chmodSync(unreadable, 0o000);
      try {
        const permRes = await api<{ error: string }>(
          `/api/boards/${board.id}/design-md/refresh`,
          {
            method: 'POST',
            body: { path: unreadable },
          },
        );
        expect(permRes.status).toBe(422);
        await assertPreserved();
      } finally {
        chmodSync(unreadable, 0o644);
      }
    }

    // Non-UTF-8 file
    const binaryFile = join(tempDir, 'binary.md');
    writeFileSync(binaryFile, Buffer.from([0xff, 0xfe, 0x00, 0x80]));
    const utf8Res = await api<{ error: string }>(`/api/boards/${board.id}/design-md/refresh`, {
      method: 'POST',
      body: { path: binaryFile },
    });
    expect(utf8Res.status).toBe(422);
    await assertPreserved();

    // Oversized file (> 256 KB)
    const oversizedFile = join(tempDir, 'oversized.md');
    writeFileSync(oversizedFile, 'y'.repeat(MAX_DESIGN_MD_BYTES + 1), 'utf8');
    const sizeRes = await api<{ error: string }>(`/api/boards/${board.id}/design-md/refresh`, {
      method: 'POST',
      body: { path: oversizedFile },
    });
    expect(sizeRes.status).toBe(413);
    await assertPreserved();
  });
});
