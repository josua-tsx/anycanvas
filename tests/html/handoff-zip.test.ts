import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildHandoffPayload } from '../../src/server/handoff.js';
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
});
