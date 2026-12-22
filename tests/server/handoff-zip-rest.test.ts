import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

const TINY_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
);

describe('GET /api/boards/:boardId/handoff.zip scoping & previews (AC-4, AC-5, AC-6)', () => {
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

  it('supports sectionId, status, preview PNG bundling, and 400/404 validation', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-zip-rest-'));
    const mockRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => ({
        mode: 'chromium',
        imageBytes: TINY_PNG_BYTES,
        mimeType: 'image/png',
        domMetrics: {
          horizontalOverflowPx: 0,
          clippedSelectors: [],
          lowContrastSelectors: [],
          brokenImages: [],
          runtimeErrors: [],
        },
      }),
      renderPdfPages: async () => [],
      close: async () => {},
    };
    server = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'canvas.db'),
      assetsDir: join(tempDir, 'assets'),
      screenshotRenderer: mockRenderer,
    });

    const board = await server.store.createBoard({ name: 'Zip Scoped' });
    const sec = await server.store.createBoardSection({
      boardId: board.id,
      title: 'Billing',
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
    const decided = await server.store.createArtboard({
      boardId: board.id,
      title: 'Invoices',
      html: '<main>Invoices</main>',
      sectionId: sec.id,
      status: 'decided',
    });
    await server.store.createArtboard({
      boardId: board.id,
      title: 'Draft Invoice',
      html: '<main>Draft</main>',
      sectionId: sec.id,
      status: 'draft',
    });

    const res = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?sectionId=${encodeURIComponent(sec.id)}`,
    );
    expect(res.status).toBe(200);
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(files['invoices.html']).toBeDefined();
    expect(files['draft-invoice.html']).toBeUndefined();
    expect(files['previews/invoices.png']).toEqual(TINY_PNG_BYTES);
    expect(strFromU8(files['HANDOFF.md']!)).toContain('Invoices');

    // Conflicting sectionId + artboardIds -> 400
    const conflict = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?sectionId=${sec.id}&artboardIds=${decided.id}`,
    );
    expect(conflict.status).toBe(400);

    // Empty artboardIds= -> 400
    const emptyIds = await fetch(`${server.url}/api/boards/${board.id}/handoff.zip?artboardIds=`);
    expect(emptyIds.status).toBe(400);

    // Invalid status -> 400
    const badStatus = await fetch(`${server.url}/api/boards/${board.id}/handoff.zip?status=bad`);
    expect(badStatus.status).toBe(400);

    // Unknown sectionId -> 404
    const missingSec = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?sectionId=missing`,
    );
    expect(missingSec.status).toBe(404);
  });

  it('supports pageId scoping and rejects conflicting pageId selectors with 400 VALIDATION_ERROR', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-zip-page-'));
    server = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'canvas.db'),
      assetsDir: join(tempDir, 'assets'),
    });

    const board = await server.store.createBoard({ name: 'Multi-Page Zip' });
    const page1 = (await server.store.listBoardPages(board.id))[0]!;
    const page2 = await server.store.createBoardPage({ boardId: board.id, name: 'Settings' });
    const sec1 = await server.store.createBoardSection({
      boardId: board.id,
      pageId: page1.id,
      title: 'Core',
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
    const a1 = await server.store.createArtboard({
      boardId: board.id,
      pageId: page1.id,
      title: 'Home',
      html: '<main>Home</main>',
      status: 'decided',
    });
    await server.store.createArtboard({
      boardId: board.id,
      pageId: page2.id,
      title: 'Account',
      html: '<main>Account</main>',
      status: 'decided',
    });

    const p1Res = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?pageId=${encodeURIComponent(page1.id)}`,
    );
    expect(p1Res.status).toBe(200);
    const p1Files = unzipSync(new Uint8Array(await p1Res.arrayBuffer()));
    expect(p1Files['home.html']).toBeDefined();
    expect(p1Files['account.html']).toBeUndefined();

    // Conflicting pageId + sectionId -> 400 VALIDATION_ERROR
    const pageAndSec = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?pageId=${page1.id}&sectionId=${sec1.id}`,
    );
    expect(pageAndSec.status).toBe(400);
    expect(((await pageAndSec.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

    // Conflicting pageId + artboardIds -> 400 VALIDATION_ERROR
    const pageAndArt = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?pageId=${page1.id}&artboardIds=${a1.id}`,
    );
    expect(pageAndArt.status).toBe(400);
    expect(((await pageAndArt.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

    // Unknown pageId -> 404
    const missingPage = await fetch(
      `${server.url}/api/boards/${board.id}/handoff.zip?pageId=missing-page`,
    );
    expect(missingPage.status).toBe(404);
  });
});
