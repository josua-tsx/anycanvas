import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHandoffBundle,
  buildHandoffPayload,
  MAX_HANDOFF_PREVIEWS,
} from '../../src/server/handoff.js';
import { buildHandoffZip } from '../../src/server/handoff-zip.js';
import { createCanvasApp } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';

let tempDir = '';
let store: SqliteCanvasStore;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-zip-'));
  store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
});

afterEach(() => {
  store.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Handoff .zip archive builder & endpoint (FR-13)', () => {
  it('builds a valid .zip with DESIGN.md, tokens.css, disambiguated <slug>.html files, and manifest.json', async () => {
    const board = await store.createBoard({
      name: 'SaaS Marketing',
      designMd: '# SaaS Design System\nPrimary: Indigo',
      tokensCss: ':root { --brand: #4f46e5; }',
    });

    const hero1 = await store.createArtboard({
      boardId: board.id,
      title: 'Hero Section',
      html: '<section>Hero Variant A</section>',
      source: { agent: 'antigravity', model: 'gemini' },
    });
    await store.createArtboard({
      boardId: board.id,
      title: 'Hero Section',
      html: '<section>Hero Variant B</section>',
      source: { agent: 'cursor', model: 'claude' },
    });
    const pricing = await store.createArtboard({
      boardId: board.id,
      title: 'Pricing / Plans',
      html: '<section>Pricing Grid</section>',
    });

    const comment = await store.createComment({
      artboardId: hero1.id,
      selector: 'section',
      elementSnippet: 'Hero Variant A',
      xPct: 50,
      yPct: 50,
      body: 'Increase contrast',
    });
    await store.resolveComment(comment.id);

    const payload = await buildHandoffPayload(store, { boardId: board.id });
    const zipBytes = buildHandoffZip(payload);
    const files = unzipSync(zipBytes);

    expect(strFromU8(files['DESIGN.md']!)).toBe('# SaaS Design System\nPrimary: Indigo');
    expect(strFromU8(files['tokens.css']!)).toBe(':root { --brand: #4f46e5; }');
    expect(strFromU8(files['pricing-plans.html']!)).toBe('<section>Pricing Grid</section>');

    const [firstHero, secondHero] = payload.artboards.filter((a) => a.title === 'Hero Section');
    const secondHeroShortId = secondHero!.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    expect(strFromU8(files['hero-section.html']!)).toBe(firstHero!.html);
    expect(strFromU8(files[`hero-section-${secondHeroShortId}.html`]!)).toBe(secondHero!.html);

    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as {
      board: { id: string; name: string };
      artboards: Array<{ id: string; title: string; filename: string; versionNumber: number }>;
      resolvedComments: Array<{ id: string }>;
    };
    expect(manifest.board.id).toBe(board.id);
    expect(manifest.artboards.map((a) => a.filename).sort()).toEqual(
      ['hero-section.html', `hero-section-${secondHeroShortId}.html`, 'pricing-plans.html'].sort(),
    );
    expect(manifest.resolvedComments.map((c) => c.id)).toEqual([comment.id]);

    // Also verify GET /api/boards/:boardId/handoff.zip
    const app = createCanvasApp({
      store,
      screenshotRenderer: {
        isAvailable: async () => false,
        captureHtml: async () => {
          throw new Error('unused');
        },
        renderPdfPages: async () => [],
        close: async () => {},
      },
    });
    const res = await app.request(`/api/boards/${board.id}/handoff.zip?artboardIds=${pricing.id}`, {
      method: 'GET',
      headers: {
        Host: '127.0.0.1:4321',
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('attachment;');
    expect(res.headers.get('content-disposition')).toContain('.zip');

    const downloaded = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(downloaded).sort()).toEqual([
      'DESIGN.md',
      'HANDOFF.md',
      'NOTES.md',
      'manifest.json',
      'pricing-plans.html',
      'tokens.css',
    ]);
  });

  it('records preview reasons under disabled renderer, 9-screen cap, and concurrent revision change', async () => {
    const board = await store.createBoard({ name: 'Preview Coverage' });
    const screens: Awaited<ReturnType<typeof store.createArtboard>>[] = [];
    for (let i = 0; i < MAX_HANDOFF_PREVIEWS + 1; i += 1) {
      screens.push(
        await store.createArtboard({
          boardId: board.id,
          title: `Screen ${i + 1}`,
          x: i * 400,
          y: 0,
          html: `<main>Screen ${i + 1}</main>`,
          status: 'decided',
        }),
      );
    }

    // 1. Disabled renderer marks every artboard with preview.reason
    const disabledBundle = await buildHandoffBundle(
      store,
      { boardId: board.id, includePreviews: true },
      {
        screenshotRenderer: {
          isAvailable: async () => false,
          captureHtml: async () => ({ mode: 'static_fallback', fallbackReason: 'disabled' }),
          renderPdfPages: async () => [],
          close: async () => {},
        },
      },
    );
    expect(disabledBundle.payload.artboards.every((a) => Boolean(a.preview?.reason))).toBe(true);
    expect(disabledBundle.payload.artboards.every((a) => !a.preview?.filename)).toBe(true);

    // 2. 9 screens: first 8 get preview.filename, 9th gets preview.reason
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const capBundle = await buildHandoffBundle(
      store,
      { boardId: board.id, includePreviews: true },
      {
        screenshotRenderer: {
          isAvailable: async () => true,
          captureHtml: async () => ({
            mode: 'chromium',
            imageBytes: pngBytes,
            mimeType: 'image/png',
          }),
          renderPdfPages: async () => [],
          close: async () => {},
        },
      },
    );
    expect(capBundle.payload.artboards.slice(0, 8).every((a) => Boolean(a.preview?.filename))).toBe(
      true,
    );
    expect(capBundle.payload.artboards[8]?.preview?.filename).toBeUndefined();
    expect(capBundle.payload.artboards[8]?.preview?.reason).toMatch(/cap/i);

    const zipFiles = unzipSync(
      buildHandoffZip(capBundle.payload, {
        assetBytes: capBundle.assetBytes,
        previewImages: capBundle.previewImages,
      }),
    );
    const manifest = JSON.parse(strFromU8(zipFiles['manifest.json']!)) as {
      artboards: Array<{
        id: string;
        role: string;
        versionId: string;
        width: number;
        height: number;
        viewportPreset: string;
        preview?: { filename?: string; reason?: string };
      }>;
    };
    expect(manifest.artboards[8]?.preview?.reason).toMatch(/cap/i);
    expect(manifest.artboards[0]?.role).toBe('target');
    expect(manifest.artboards[0]?.versionId).toBe(screens[0]!.currentVersionId);

    // 3. Concurrent edit during capture skips stale preview with refresh warning
    let mutated = false;
    const staleBundle = await buildHandoffBundle(
      store,
      { boardId: board.id, artboardIds: [screens[0]!.id], includePreviews: true },
      {
        screenshotRenderer: {
          isAvailable: async () => true,
          captureHtml: async () => {
            if (!mutated) {
              mutated = true;
              await store.updateArtboardLayout(screens[0]!.id, { width: 1024 });
            }
            return {
              mode: 'chromium',
              imageBytes: pngBytes,
              mimeType: 'image/png',
            };
          },
          renderPdfPages: async () => [],
          close: async () => {},
        },
      },
    );
    expect(staleBundle.payload.artboards[0]?.preview?.filename).toBeUndefined();
    expect(staleBundle.payload.artboards[0]?.preview?.reason).toMatch(
      /changed during preview capture/i,
    );
    expect(staleBundle.payload.warnings.some((w) => /stale preview/i.test(w))).toBe(true);
  });
});
