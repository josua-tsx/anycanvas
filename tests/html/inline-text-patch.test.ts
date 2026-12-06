import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyInlineTextPatch, InlineTextPatchError } from '../../src/server/inline-text-patch.js';
import { createCanvasApp } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { Artboard } from '../../src/shared/types.js';

describe('parse5 inline text patching (FR-10)', () => {
  it('patches static text inside a body fragment by nodePath while preserving surrounding HTML', () => {
    const html = `<section class="hero p-8">
  <h1 id="headline" class="text-4xl font-bold">Launch Faster</h1>
  <p class="subtitle">Build <strong>real</strong> prototypes.</p>
</section>`;

    const patched = applyInlineTextPatch(html, {
      nodePath: [0, 0],
      selector: '#headline',
      oldText: 'Launch Faster',
      newText: 'Ship Designs & Specs <Today>',
    });

    expect(patched).toContain(
      '<h1 id="headline" class="text-4xl font-bold">Ship Designs &amp; Specs &lt;Today&gt;</h1>',
    );
    expect(patched).toContain('<p class="subtitle">Build <strong>real</strong> prototypes.</p>');
  });

  it('patches static text inside a full HTML document preserving doctype, head styles, and scripts', () => {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>:root { --brand: #4f46e5; }</style>
</head>
<body class="p-6">
  <header>
    <button class="cta primary">Get Started</button>
  </header>
  <script>console.log('keep me');</script>
</body>
</html>`;

    const patched = applyInlineTextPatch(html, {
      nodePath: [0, 0],
      selector: 'header > button.cta',
      oldText: 'Get Started',
      newText: 'Start Free Trial',
    });

    expect(patched.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(patched).toContain('<style>:root { --brand: #4f46e5; }</style>');
    expect(patched).toContain('<button class="cta primary">Start Free Trial</button>');
    expect(patched).toContain("console.log('keep me');");
  });

  it('falls back to CSS selector matching when nodePath is absent or shifted', () => {
    const html = `<div><span>Static</span></div><section><p data-testid="copy">Old Copy</p></section>`;

    const patched = applyInlineTextPatch(html, {
      nodePath: [99, 99],
      selector: 'section > p[data-testid="copy"]',
      oldText: 'Old Copy',
      newText: 'New Copy',
    });

    expect(patched).toBe(
      `<div><span>Static</span></div><section><p data-testid="copy">New Copy</p></section>`,
    );
  });

  it('supports body > ... :nth-of-type selectors and fragment <style>-shifted nodePaths', () => {
    const html = `<style>:root { --brand: #e85d04; }</style>
<div><p>First card</p></div>
<div><p>Second card copy</p></div>`;

    // Inside iframe srcdoc, <style> was extracted to <head>, so nodePath skips <style> ([1, 0])
    const patchedByNth = applyInlineTextPatch(html, {
      nodePath: [99, 0],
      selector: 'body > div:nth-of-type(2) > p:nth-of-type(1)',
      oldText: 'Second card copy',
      newText: 'Updated second card',
    });
    expect(patchedByNth).toContain('<div><p>Updated second card</p></div>');

    const patchedByShiftedPath = applyInlineTextPatch(html, {
      nodePath: [1, 0],
      selector: 'body > div:nth-of-type(2) > p',
      oldText: 'Second card copy',
      newText: 'Path shifted edit',
    });
    expect(patchedByShiftedPath).toContain('<div><p>Path shifted edit</p></div>');
  });

  it('patches direct text inside elements containing icons without destroying child markup', () => {
    const html = `<nav><button class="cta"><i data-lucide="arrow-right"></i> Get Started</button></nav>`;

    const patched = applyInlineTextPatch(html, {
      nodePath: [0, 0],
      selector: 'body > nav > button.cta',
      oldText: 'Get Started',
      newText: 'Launch Now',
    });

    expect(patched).toBe(
      `<nav><button class="cta"><i data-lucide="arrow-right"></i> Launch Now</button></nav>`,
    );
  });

  it('rejects dynamically JS-generated nodes and mismatched text without mutating source HTML', () => {
    const html = `<!DOCTYPE html>
<html>
<body>
  <div id="root"></div>
  <script>
    document.getElementById('root').innerHTML = '<p id="dyn">Dynamic Copy</p>';
  </script>
</body>
</html>`;

    expect(() =>
      applyInlineTextPatch(html, {
        nodePath: [0, 0],
        selector: '#dyn',
        oldText: 'Dynamic Copy',
        newText: 'Edited Copy',
      }),
    ).toThrowError(InlineTextPatchError);

    try {
      applyInlineTextPatch(html, {
        nodePath: [0, 0],
        selector: '#dyn',
        oldText: 'Dynamic Copy',
        newText: 'Edited Copy',
      });
    } catch (err) {
      expect(err).toBeInstanceOf(InlineTextPatchError);
      expect((err as InlineTextPatchError).code).toBe('DYNAMIC_NODE');
    }

    expect(() =>
      applyInlineTextPatch('<p id="static">Actual Text</p>', {
        nodePath: [0],
        selector: '#static',
        oldText: 'Wrong Old Text',
        newText: 'Updated',
      }),
    ).toThrowError(InlineTextPatchError);
  });
});

describe('POST /api/artboards/:artboardId/inline-text-patch', () => {
  let tempDir = '';
  let store: SqliteCanvasStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-patch-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates a new immutable version on valid patch and rejects dynamic nodes with 422', async () => {
    const app = createCanvasApp({ store });
    const board = await store.createBoard({ name: 'Patch Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Hero',
      html: '<main><h1>Original Title</h1><div id="mount"></div></main>',
    });

    const okRes = await app.request(`/api/artboards/${artboard.id}/inline-text-patch`, {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:4321',
        Origin: 'http://127.0.0.1:4321',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        nodePath: [0, 0],
        selector: 'h1',
        oldText: 'Original Title',
        newText: 'Edited Title',
      }),
    });

    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { artboard: Artboard };
    expect(okJson.artboard.html).toBe('<main><h1>Edited Title</h1><div id="mount"></div></main>');
    expect(okJson.artboard.currentVersionId).not.toBe(artboard.currentVersionId);

    const versions = await store.listArtboardVersions(artboard.id);
    expect(versions).toHaveLength(2);
    expect(versions[1]?.note).toBe('Inline text edit');

    const failRes = await app.request(`/api/artboards/${artboard.id}/inline-text-patch`, {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:4321',
        Origin: 'http://127.0.0.1:4321',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        nodePath: [0, 1, 0],
        selector: '#js-generated',
        oldText: 'Injected by JS',
        newText: 'Should Fail',
      }),
    });

    expect(failRes.status).toBe(422);
    const failJson = (await failRes.json()) as { error: string; code: string };
    expect(failJson.code).toBe('DYNAMIC_NODE');
    expect(await store.listArtboardVersions(artboard.id)).toHaveLength(2);
  });
});
