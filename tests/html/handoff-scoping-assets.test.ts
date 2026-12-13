import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { decodeImageDataUrl } from '../../src/server/assets.js';
import { buildHandoffBundle, buildHandoffPayload } from '../../src/server/handoff.js';
import { buildHandoffZip } from '../../src/server/handoff-zip.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { HandoffStatusFilter } from '../../src/shared/types.js';

const TINY_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(TINY_PNG_BYTES).toString('base64')}`;
const SVG_DATA_URL =
  'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2216%22%20height%3D%2216%22%3E%3Ccircle%20cx%3D%228%22%20cy%3D%228%22%20r%3D%226%22%2F%3E%3C%2Fsvg%3E';

describe('Handoff scoping, validation, asset materialization & zip bundling (AC-4, AC-5)', () => {
  let tempDir = '';
  let store: SqliteCanvasStore;
  let assetStore: LocalDiskAssetStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-handoff-ac45-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
    assetStore = new LocalDiskAssetStore(join(tempDir, 'assets'));
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('enforces scope precedence, section-scoped 0-decided fallback, empty section warning, and validation errors (AC-4)', async () => {
    const board = await store.createBoard({ name: 'Scoped Board' });
    const otherBoard = await store.createBoard({ name: 'Other Board' });

    const secA = await store.createBoardSection({
      boardId: board.id,
      title: 'Spec A',
      x: 0,
      y: 0,
      width: 800,
      height: 700,
    });
    const secB = await store.createBoardSection({
      boardId: board.id,
      title: 'Spec B',
      x: 4000,
      y: 0,
      width: 800,
      height: 700,
    });
    const secEmpty = await store.createBoardSection({
      boardId: board.id,
      title: 'Empty Spec',
      x: 8000,
      y: 0,
      width: 800,
      height: 700,
    });
    const otherSec = await store.createBoardSection({
      boardId: otherBoard.id,
      title: 'Other Sec',
      x: 0,
      y: 0,
      width: 800,
      height: 700,
    });

    // 0 decided screens on board -> falls back to all drafts with warning
    const aDraft = await store.createArtboard({
      boardId: board.id,
      title: 'A Draft',
      html: '<main>A Draft</main>',
      sectionId: secA.id,
      status: 'draft',
    });
    const bDraft = await store.createArtboard({
      boardId: board.id,
      title: 'B Draft',
      html: '<main>B Draft</main>',
      sectionId: secB.id,
      status: 'draft',
    });

    const fallbackBoard = await buildHandoffPayload(store, { boardId: board.id });
    expect(fallbackBoard.scope).toEqual({
      mode: 'board',
      status: 'decided',
      fallbackToDrafts: true,
    });
    expect(fallbackBoard.artboards.map((a) => a.id).sort()).toEqual([aDraft.id, bDraft.id].sort());
    expect(fallbackBoard.warnings.some((w) => /fallback|draft/i.test(w))).toBe(true);

    // Mark aDecided decided in secA; secB still has 0 decided
    const aDecided = await store.createArtboard({
      boardId: board.id,
      title: 'A Decided',
      html: '<main>A Decided</main>',
      sectionId: secA.id,
      status: 'decided',
    });

    // Default board export now returns only decided screens
    const boardDecidedOnly = await buildHandoffPayload(store, { boardId: board.id });
    expect(boardDecidedOnly.scope.fallbackToDrafts).toBe(false);
    expect(boardDecidedOnly.artboards.map((a) => a.id)).toEqual([aDecided.id]);

    // sectionId = secA returns only decided screens in secA
    const secADecided = await buildHandoffPayload(store, { boardId: board.id, sectionId: secA.id });
    expect(secADecided.scope).toEqual({
      mode: 'section',
      sectionId: secA.id,
      sectionTitle: 'Spec A',
      status: 'decided',
      fallbackToDrafts: false,
    });
    expect(secADecided.artboards.map((a) => a.id)).toEqual([aDecided.id]);
    expect(secADecided.sections.map((s) => s.id)).toEqual([secA.id]);

    // sectionId = secB (0 decided in secB) falls back ONLY to drafts in secB (never leaking secA)
    const secBFallback = await buildHandoffPayload(store, {
      boardId: board.id,
      sectionId: secB.id,
    });
    expect(secBFallback.scope.fallbackToDrafts).toBe(true);
    expect(secBFallback.artboards.map((a) => a.id)).toEqual([bDraft.id]);
    expect(secBFallback.warnings.some((w) => /Spec B|draft/i.test(w))).toBe(true);

    // Empty section returns artboards: [] + warning
    const emptySecPayload = await buildHandoffPayload(store, {
      boardId: board.id,
      sectionId: secEmpty.id,
    });
    expect(emptySecPayload.artboards).toEqual([]);
    expect(emptySecPayload.warnings.length).toBeGreaterThan(0);

    // status: 'all' includes drafts + decided
    const allStatus = await buildHandoffPayload(store, { boardId: board.id, status: 'all' });
    expect(allStatus.artboards.map((a) => a.id).sort()).toEqual(
      [aDraft.id, bDraft.id, aDecided.id].sort(),
    );

    // Explicit artboardIds overrides default decided filtering
    const explicitSelection = await buildHandoffPayload(store, {
      boardId: board.id,
      artboardIds: [bDraft.id],
    });
    expect(explicitSelection.scope.mode).toBe('selection');
    expect(explicitSelection.artboards.map((a) => a.id)).toEqual([bDraft.id]);

    // Validation & Not Found errors
    await expect(
      buildHandoffPayload(store, {
        boardId: board.id,
        sectionId: secA.id,
        artboardIds: [aDecided.id],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      buildHandoffPayload(store, { boardId: board.id, artboardIds: [] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      buildHandoffPayload(store, {
        boardId: board.id,
        status: 'invalid' as HandoffStatusFilter,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      buildHandoffPayload(store, { boardId: board.id, sectionId: otherSec.id }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      buildHandoffPayload(store, { boardId: board.id, sectionId: 'missing-sec' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(buildHandoffPayload(store, { boardId: 'missing-board' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('includes notes/sections/checklist, materializes & deduplicates assets, warns on broken refs, and rewrites zip URLs (AC-5)', async () => {
    const uploaded = await assetStore.put(TINY_PNG_BYTES, 'image/png', 'png');
    const board = await store.createBoard({
      name: 'Assets Board',
      designMd: '# Design System',
      tokensCss: `:root { --bg-pattern: url("${SVG_DATA_URL}"); }`,
    });

    const sec = await store.createBoardSection({
      boardId: board.id,
      title: 'Checkout',
      x: 0,
      y: 0,
      width: 1400,
      height: 900,
    });
    await store.createBoardNote({
      boardId: board.id,
      title: 'Edge Case',
      body: 'Handle 3DS challenge modal',
      x: 50,
      y: 50,
    });

    const art = await store.createArtboard({
      boardId: board.id,
      title: 'Checkout Page',
      sectionId: sec.id,
      status: 'decided',
      html: `<main>
        <img src="${uploaded.url}" alt="Uploaded" />
        <img src="${TINY_PNG_DATA_URL}" alt="Dup 1" />
        <img src="/oc-assets/aaaaaaaaaaaaaaaaaaaaaaaa.png" alt="Missing upload" />
        <img src="data:image/png;base64,not_valid_base64!!!" alt="Malformed" />
      </main>`,
      tokensCss: `:root { --dup: url("${TINY_PNG_DATA_URL}"); }`,
    });

    const bundle = await buildHandoffBundle(store, { boardId: board.id }, { assetStore });

    const { payload } = bundle;
    expect(payload.notes).toHaveLength(1);
    expect(payload.notes[0]?.title).toBe('Edge Case');
    expect(payload.sections).toHaveLength(1);
    expect(payload.handoffChecklist.length).toBeGreaterThan(0);

    // Deduplicated: uploaded + TINY_PNG_DATA_URL share the same sha256, plus SVG_DATA_URL = 2 assets
    expect(payload.assets).toHaveLength(2);
    const pngAsset = payload.assets.find((a) => a.mimeType === 'image/png')!;
    const svgAsset = payload.assets.find((a) => a.mimeType === 'image/svg+xml')!;
    expect(pngAsset.url).toBe(uploaded.url);
    expect(pngAsset.filePath).toContain(uploaded.assetKey);
    expect(pngAsset.referencedBy).toContain(`artboard:${art.id}`);
    expect(svgAsset.sourceKind).toBe('data-uri');
    expect(svgAsset.url).toMatch(/^\/oc-assets\/[a-f0-9]+\.svg$/);

    // Replaced data:image/* URIs in exported tokensCss and artboard html
    expect(payload.tokensCss).toContain(svgAsset.url);
    expect(payload.tokensCss).not.toContain('data:image/svg+xml');
    expect(payload.artboards[0]?.html).not.toContain(TINY_PNG_DATA_URL);
    expect(payload.artboards[0]?.html).toContain(pngAsset.url);

    // Non-fatal warnings for missing /oc-assets/* and malformed data URI
    expect(payload.warnings.some((w) => w.includes('aaaaaaaaaaaaaaaaaaaaaaaa.png'))).toBe(true);
    expect(payload.warnings.some((w) => /malformed|invalid|data:image/i.test(w))).toBe(true);

    // .zip bundle rewrites /oc-assets/* -> ./assets/* and includes NOTES.md, HANDOFF.md, assets/*, previews/*
    const fakePreviewBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    payload.previews = [
      {
        artboardId: art.id,
        title: art.title,
        filename: 'previews/checkout-page.png',
        mimeType: 'image/png',
        bytes: fakePreviewBytes.byteLength,
      },
    ];
    const zipBytes = buildHandoffZip(payload, {
      assetBytes: bundle.assetBytes,
      previewImages: new Map([['previews/checkout-page.png', fakePreviewBytes]]),
    });
    const files = unzipSync(zipBytes);

    expect(strFromU8(files['NOTES.md']!)).toContain('Edge Case');
    expect(strFromU8(files['NOTES.md']!)).toContain('Handle 3DS challenge modal');
    expect(strFromU8(files['HANDOFF.md']!)).toContain('Checkout Page');
    expect(strFromU8(files['tokens.css']!)).toContain(`./assets/${svgAsset.filename}`);
    expect(strFromU8(files['checkout-page.html']!)).toContain(`./assets/${pngAsset.filename}`);
    expect(files[`assets/${pngAsset.filename}`]).toBeDefined();
    expect(files[`assets/${svgAsset.filename}`]).toBeDefined();
    expect(files['previews/checkout-page.png']).toEqual(fakePreviewBytes);

    // Unencoded UTF-8 SVG exceeding decoded maxBytes (even below maxBytes * 3) must reject
    const oversizedSvg = `<svg xmlns="http://www.w3.org/2000/svg">${'a'.repeat(80)}</svg>`;
    expect(() =>
      decodeImageDataUrl(`data:image/svg+xml,${oversizedSvg}`, { maxBytes: 64 }),
    ).toThrow(/exceeds 64 bytes/i);
  });

  it('resolves additive metadata, exact-source responsive references, conflicts, reading order, and empty-board contract', async () => {
    const board = await store.createBoard({ name: 'Smart Handoff Board' });

    // Empty board contract
    const emptyPayload = await buildHandoffPayload(store, { boardId: board.id });
    expect(emptyPayload.artboards).toEqual([]);
    expect(emptyPayload.scope.fallbackToDrafts).toBe(false);
    expect(emptyPayload.handoffChecklist).toEqual([]);
    expect(emptyPayload.warnings.some((w) => /0 artboards/i.test(w))).toBe(true);

    const secCore = await store.createBoardSection({
      boardId: board.id,
      title: 'Core',
      x: 0,
      y: 0,
      width: 2000,
      height: 900,
    });
    const secOther = await store.createBoardSection({
      boardId: board.id,
      title: 'Other',
      x: 3000,
      y: 0,
      width: 1000,
      height: 900,
    });

    const c14 = await store.createArtboard({
      boardId: board.id,
      title: 'C14',
      x: 3100,
      y: 100,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      html: '<main>C14</main>',
      status: 'decided',
    });
    const e01 = await store.createArtboard({
      boardId: board.id,
      title: 'E01',
      x: 600,
      y: 100,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      html: '<main>Empty State</main>',
      tokensCss: ':root { --gap: 16px; }',
      status: 'decided',
    });
    const o02 = await store.createArtboard({
      boardId: board.id,
      title: 'O02',
      x: 100,
      y: 100,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      html: '<main>Walkthrough</main>',
      status: 'decided',
    });
    // Matching tablet draft inside secCore
    const t01 = await store.createArtboard({
      boardId: board.id,
      title: 'T01',
      x: 1200,
      y: 100,
      width: 768,
      height: 1024,
      viewportPreset: 'tablet',
      html: '<main>Empty State</main>',
      tokensCss: ':root { --gap: 16px; }',
      status: 'draft',
    });
    // Matching mobile draft outside secCore (in secOther) to test section isolation
    const m01Outside = await store.createArtboard({
      boardId: board.id,
      title: 'M01 Outside',
      x: 3500,
      y: 100,
      width: 390,
      height: 844,
      viewportPreset: 'mobile',
      html: '<main>Empty State</main>',
      tokensCss: ':root { --gap: 16px; }',
      status: 'draft',
    });
    // Visually similar but non-matching draft
    const altDraft = await store.createArtboard({
      boardId: board.id,
      title: 'Alt',
      x: 100,
      y: 500,
      width: 768,
      height: 1024,
      viewportPreset: 'tablet',
      html: '<main>Different Empty State</main>',
      tokensCss: ':root { --gap: 16px; }',
      status: 'draft',
    });

    await store.updateBoard(board.id, { prototypeStartArtboardId: o02.id });

    // Board mode: Start pin first (o02), then reading order (e01, c14), then refs (m01Outside, t01)
    const boardPayload = await buildHandoffPayload(store, { boardId: board.id });
    expect(boardPayload.artboards.map((a) => `${a.id}:${a.role}`)).toEqual([
      `${o02.id}:target`,
      `${e01.id}:target`,
      `${c14.id}:target`,
      `${m01Outside.id}:responsive-reference`,
      `${t01.id}:responsive-reference`,
    ]);
    expect(boardPayload.artboards.find((a) => a.id === altDraft.id)).toBeUndefined();
    const t01Exported = boardPayload.artboards.find((a) => a.id === t01.id)!;
    expect(t01Exported.referenceFor).toEqual([e01.id]);
    expect(t01Exported.versionId).toBe(t01.currentVersionId);
    expect(t01Exported.width).toBe(768);
    expect(t01Exported.height).toBe(1024);
    expect(t01Exported.viewportPreset).toBe('tablet');
    expect(t01Exported.preview).toBeUndefined();

    // Section mode isolates to secCore (m01Outside must not leak)
    const secPayload = await buildHandoffPayload(store, {
      boardId: board.id,
      sectionId: secCore.id,
    });
    expect(secPayload.artboards.map((a) => a.id)).toEqual([o02.id, e01.id, t01.id]);

    // Selection mode preserves explicit order and attaches matching drafts
    const selPayload = await buildHandoffPayload(store, {
      boardId: board.id,
      artboardIds: [c14.id, e01.id],
    });
    expect(selPayload.artboards.map((a) => `${a.id}:${a.role}`)).toEqual([
      `${c14.id}:target`,
      `${e01.id}:target`,
      `${m01Outside.id}:responsive-reference`,
      `${t01.id}:responsive-reference`,
    ]);

    // Conflict: second tablet draft with identical source & viewport warns and skips
    await store.createArtboard({
      boardId: board.id,
      title: 'T01 Dup',
      x: 1300,
      y: 100,
      width: 768,
      height: 1024,
      viewportPreset: 'tablet',
      html: '<main>Empty State</main>',
      tokensCss: ':root { --gap: 16px; }',
      status: 'draft',
    });
    const conflictPayload = await buildHandoffPayload(store, {
      boardId: board.id,
      sectionId: secCore.id,
    });
    expect(conflictPayload.artboards.map((a) => a.id)).toEqual([o02.id, e01.id]);
    expect(conflictPayload.warnings.some((w) => /share that viewport/i.test(w))).toBe(true);
    expect(secOther.id).toBeTruthy();
  });
});
