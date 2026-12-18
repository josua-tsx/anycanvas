import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetStore, StoredAsset, SupportedBinaryExt } from '../../src/server/asset-store.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  type ArtboardVersion,
  type Board,
  type BoardBrief,
  type BoardFont,
  type BoardReference,
  type Comment,
  type DesignSkill,
  MAX_ARTBOARD_HTML_BYTES,
  MAX_BINARY_ASSET_BYTES,
  MAX_DESIGN_MD_BYTES,
  type TweakControl,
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
  let data: T = undefined as T;
  if (text.length > 0) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = text as unknown as T;
    }
  }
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
    expect(created.data.board.designSkillId).toBe('neutral');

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
    const secondRefresh = await api<{ board: Board }>(`/api/boards/${board.id}/design-md/refresh`, {
      method: 'POST',
      body: {},
    });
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
      const devNullRes = await api<{ error: string }>(`/api/boards/${board.id}/design-md/refresh`, {
        method: 'POST',
        body: { path: '/dev/null' },
      });
      expect(devNullRes.status).toBe(422);
      await assertPreserved();
    }

    // Unreadable file
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const unreadable = join(tempDir, 'unreadable.md');
      writeFileSync(unreadable, '# Secret', 'utf8');
      chmodSync(unreadable, 0o000);
      try {
        const permRes = await api<{ error: string }>(`/api/boards/${board.id}/design-md/refresh`, {
          method: 'POST',
          body: { path: unreadable },
        });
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

  it('supports v2.0 presets, token import, multimodal references (with degraded PDF fallback), custom fonts, audit, and renderer injection/close (AC-1..AC-6, AC-8, AC-12)', async () => {
    const presetsRes = await api<{ skills: DesignSkill[] }>('/api/design-skills');
    expect(presetsRes.status).toBe(200);
    expect(presetsRes.data.skills).toHaveLength(7);
    expect(presetsRes.data.skills.map((p) => p.id)).toEqual([
      'neutral',
      'apple-hig',
      'precision-saas',
      'editorial-swiss',
      'warm-craft',
      'bold-brutalist',
      'mobile-native',
    ]);

    const created = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: { name: 'V2 Quality Board' },
    });
    const boardId = created.data.board.id;

    // Legacy removed preset rejects with 404
    const legacyApply = await api<{ error: string }>(
      `/api/boards/${boardId}/design-skills/editorial-print/apply`,
      { method: 'POST' },
    );
    expect(legacyApply.status).toBe(404);

    // Apply Output-Type blueprint (empty body defaults to replace)
    const applyRes = await api<{ board: Board }>(
      `/api/boards/${boardId}/design-skills/precision-saas/apply`,
      { method: 'POST' },
    );
    expect(applyRes.status).toBe(200);
    expect(applyRes.data.board.tokensCss).toContain('--space-unit');
    expect(applyRes.data.board.designMd).toContain('Precision SaaS');
    expect(applyRes.data.board.designSkillId).toBe('precision-saas');

    const badPreset = await api<{ error: string }>(
      `/api/boards/${boardId}/design-skills/nonexistent/apply`,
      { method: 'POST' },
    );
    expect(badPreset.status).toBe(404);

    // Import tokens (W3C JSON + localPath + reject invalid)
    const tokenImportRes = await api<{ board: Board; importedCount: number }>(
      `/api/boards/${boardId}/design-tokens/import`,
      {
        method: 'POST',
        body: {
          format: 'json',
          content: JSON.stringify({
            brand: { accent: { $value: '#0f766e', $type: 'color' } },
          }),
        },
      },
    );
    expect(tokenImportRes.status).toBe(200);
    expect(tokenImportRes.data.importedCount).toBe(1);
    expect(tokenImportRes.data.board.tokensCss).toContain('--brand-accent: #0f766e;');
    expect(tokenImportRes.data.board.tokensCss).toContain('--space-unit');

    const badImport = await api<{ error: string }>(`/api/boards/${boardId}/design-tokens/import`, {
      method: 'POST',
      body: { format: 'json', content: '{bad' },
    });
    expect(badImport.status).toBe(400);

    const localCssPath = join(tempDir, 'tokens.css');
    writeFileSync(localCssPath, ':root { --local-surface: #fafaf9; }', 'utf8');
    const localImport = await api<{ board: Board }>(`/api/boards/${boardId}/design-tokens/import`, {
      method: 'POST',
      body: { localPath: localCssPath },
    });
    expect(localImport.status).toBe(200);
    expect(localImport.data.board.tokensCss).toContain('--local-surface: #fafaf9;');

    // Attach image + doc references
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const imgRef = await api<{ reference: BoardReference }>(`/api/boards/${boardId}/references`, {
      method: 'POST',
      body: { filename: 'inspo.png', role: 'inspiration', dataUrl: tinyPng },
    });
    expect(imgRef.status).toBe(201);
    expect(imgRef.data.reference.kind).toBe('image');
    expect(imgRef.data.reference.status).toBe('ready');

    const docRef = await api<{ reference: BoardReference }>(`/api/boards/${boardId}/references`, {
      method: 'POST',
      body: { filename: 'copy.md', role: 'spec', text: '# Product Copy\nReal metrics.' },
    });
    expect(docRef.status).toBe(201);
    expect(docRef.data.reference.kind).toBe('doc');

    const listRefs = await api<{ references: BoardReference[] }>(
      `/api/boards/${boardId}/references`,
    );
    expect(listRefs.data.references).toHaveLength(2);

    // Reject spoofed image bytes
    const spoofedImg = await api<{ error: string }>(`/api/boards/${boardId}/references`, {
      method: 'POST',
      body: {
        filename: 'spoof.png',
        dataUrl: `data:image/png;base64,${Buffer.from('not-a-png').toString('base64')}`,
      },
    });
    expect(spoofedImg.status).toBe(400);

    // REST POST /api/boards/:boardId/references ignores localPath and never reads disk files
    const localFile = join(tempDir, 'rest-ignored.png');
    writeFileSync(
      localFile,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );
    const localPathIgnored = await api<{ error: string }>(`/api/boards/${boardId}/references`, {
      method: 'POST',
      body: {
        filename: 'rest-ignored.png',
        localPath: localFile,
      },
    });
    expect(localPathIgnored.status).toBe(400);
    expect(
      (await api<{ references: BoardReference[] }>(`/api/boards/${boardId}/references`)).data
        .references,
    ).toHaveLength(2);

    // Custom font upload (using bundled OFL woff2 fixture) + reject invalid font
    const woff2Buf = readFileSync(
      join(
        process.cwd(),
        'node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
      ),
    );
    const fontRes = await api<{ font: BoardFont }>(`/api/boards/${boardId}/fonts`, {
      method: 'POST',
      body: {
        filename: 'brand.woff2',
        family: 'Brand Serif',
        weight: '400',
        style: 'normal',
        dataUrl: `data:application/octet-stream;base64,${woff2Buf.toString('base64')}`,
      },
    });
    expect(fontRes.status).toBe(201);
    expect(fontRes.data.font.family).toBe('Brand Serif');

    const badFont = await api<{ error: string }>(`/api/boards/${boardId}/fonts`, {
      method: 'POST',
      body: {
        filename: 'fake.woff2',
        family: 'Fake Font',
        dataUrl: `data:font/woff2;base64,${Buffer.from('<html>not font</html>').toString('base64')}`,
      },
    });
    expect(badFont.status).toBe(400);

    // Audit endpoint
    const artRes = await api<{ artboard: Artboard }>(`/api/boards/${boardId}/artboards`, {
      method: 'POST',
      body: {
        title: 'Sloppy',
        html: '<p style="color:#d1d5db;background:#ffffff">Lorem ipsum</p>',
      },
    });
    const auditRes = await api<{ audit: ArtboardAuditReport }>(
      `/api/artboards/${artRes.data.artboard.id}/audit`,
    );
    expect(auditRes.status).toBe(200);
    expect(auditRes.data.audit.score).toBeLessThan(80);
    expect(auditRes.data.audit.issues.some((i) => i.ruleId === 'LOREM_IPSUM')).toBe(true);

    // Delete reference & font
    const delRef = await api<{ deleted: boolean }>(`/api/references/${docRef.data.reference.id}`, {
      method: 'DELETE',
    });
    expect(delRef.status).toBe(200);
    const delFont = await api<{ deleted: boolean }>(`/api/fonts/${fontRes.data.font.id}`, {
      method: 'DELETE',
    });
    expect(delFont.status).toBe(200);

    // Injectable ScreenshotRenderer stub: degraded PDF persistence + server.close() calls renderer.close()
    let rendererClosed = false;
    const stubRenderer: ScreenshotRenderer = {
      isAvailable: async () => false,
      captureHtml: async () => ({ mode: 'static_fallback', fallbackReason: 'stub unavailable' }),
      renderPdfPages: async () => {
        throw new Error('Chromium unavailable');
      },
      close: async () => {
        rendererClosed = true;
      },
    };
    const subDir = mkdtempSync(join(tmpdir(), 'oc-stub-renderer-'));
    const stubServer = await startCanvasServer({
      port: 0,
      dbPath: join(subDir, 'canvas.db'),
      assetsDir: join(subDir, 'assets'),
      screenshotRenderer: stubRenderer,
    });

    // Minimal valid single-page PDF
    const minPdfBody =
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n5 0 obj\n<< /Length 44 >>\nstream\nBT /F1 18 Tf 72 700 Td (Stub Degraded PDF) Tj ET\nendstream\nendobj\ntrailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF';
    const bRes = await fetch(`${stubServer.url}/api/boards`, {
      method: 'POST',
      headers: { Origin: stubServer.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Stub PDF Board' }),
    });
    const { board: stubBoard } = (await bRes.json()) as { board: Board };

    const pdfUploadRes = await fetch(`${stubServer.url}/api/boards/${stubBoard.id}/references`, {
      method: 'POST',
      headers: { Origin: stubServer.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'guide.pdf',
        role: 'brand',
        dataUrl: `data:application/pdf;base64,${Buffer.from(minPdfBody, 'latin1').toString('base64')}`,
      }),
    });
    expect(pdfUploadRes.status).toBe(201);
    const { reference: pdfRef } = (await pdfUploadRes.json()) as { reference: BoardReference };
    expect(pdfRef.status).toBe('degraded');
    expect(pdfRef.extractedText).toContain('Stub Degraded PDF');
    expect(pdfRef.previewAssetKeys).toEqual([]);

    await stubServer.close();
    expect(rendererClosed).toBe(true);
    rmSync(subDir, { recursive: true, force: true });
  });

  it('supports Merge vs Replace blueprint apply, codebase scan dryRun/commit, and decided-artboard promotion over REST (AC-2..AC-5)', async () => {
    const { mkdirSync } = await import('node:fs');
    const created = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: {
        name: 'Source-First REST',
        designMd: '# Existing System\n\n## Colors\n- Brand `#0f766e`',
        tokensCss: ':root {\n  --brand-primary: #0f766e;\n  --space-unit: 4px;\n}',
      },
    });
    const boardId = created.data.board.id;

    // 1. Merge blueprint preserves existing color tokens & ## Colors, upserts --space-unit, appends missing sections
    const mergeApply = await api<{ board: Board }>(
      `/api/boards/${boardId}/design-skills/mobile-native/apply`,
      { method: 'POST', body: { mode: 'merge' } },
    );
    expect(mergeApply.status).toBe(200);
    expect(mergeApply.data.board.tokensCss).toContain('--brand-primary: #0f766e;');
    expect(mergeApply.data.board.tokensCss).toContain('--space-unit: 8px;');
    expect(mergeApply.data.board.tokensCss).toContain('--touch-target-min: 44px;');
    expect(mergeApply.data.board.designMd).toContain('## Colors\n- Brand `#0f766e`');
    expect(mergeApply.data.board.designMd).toContain('## Structure & Viewport');

    // Replace mode replaces designMd and tokensCss cleanly
    const replaceApply = await api<{ board: Board }>(
      `/api/boards/${boardId}/design-skills/apple-hig/apply`,
      { method: 'POST', body: { mode: 'replace' } },
    );
    expect(replaceApply.status).toBe(200);
    expect(replaceApply.data.board.tokensCss).not.toContain('--brand-primary');
    expect(replaceApply.data.board.designMd).toContain('Apple HIG');
    expect(replaceApply.data.board.designSkillId).toBe('apple-hig');

    // 2. Codebase scan endpoint: dryRun: true default leaves board unchanged; dryRun: false commits
    const scanDir = join(tempDir, 'scan-app');
    mkdirSync(scanDir, { recursive: true });
    writeFileSync(
      join(scanDir, 'DESIGN.md'),
      '# Scanned Repo\n\n## Brand\n- Mint `#10b981`',
      'utf8',
    );
    writeFileSync(join(scanDir, 'tokens.css'), ':root { --mint-brand: #10b981; }', 'utf8');

    const dryScan = await api<{
      scan: { tokenCount: number; tokensCss: string; designMd: string };
      board: Board;
    }>(`/api/boards/${boardId}/design-system/scan`, {
      method: 'POST',
      body: { rootPath: scanDir },
    });
    expect(dryScan.status).toBe(200);
    expect(dryScan.data.scan.tokenCount).toBe(1);
    expect(dryScan.data.board.tokensCss).not.toContain('--mint-brand');

    const commitScan = await api<{
      scan: { tokenCount: number };
      board: Board;
    }>(`/api/boards/${boardId}/design-system/scan`, {
      method: 'POST',
      body: { rootPath: scanDir, dryRun: false, mode: 'merge' },
    });
    expect(commitScan.status).toBe(200);
    expect(commitScan.data.board.tokensCss).toContain('--mint-brand: #10b981;');
    expect(commitScan.data.board.tokensCss).toContain('--space-unit: 8px;');

    const badScan = await api<{ code: string }>(`/api/boards/${boardId}/design-system/scan`, {
      method: 'POST',
      body: { rootPath: join(tempDir, 'no-such-dir') },
    });
    expect(badScan.status).toBe(422);
    expect(badScan.data.code).toBe('PATH_NOT_FOUND');

    // 3. Decided artboard promotion: dryRun preview, commit, cross-board 400, delete reset
    const artRes = await api<{ artboard: Artboard }>(`/api/boards/${boardId}/artboards`, {
      method: 'POST',
      body: {
        title: 'Approved Hero',
        html: '<style>:root { --hero-accent: #f59e0b; }</style><main><h1>Approved</h1></main>',
        tokensCss: ':root { --card-pad: 20px; }',
      },
    });
    const artId = artRes.data.artboard.id;

    const previewDecided = await api<{
      board: Board;
      promotedPreview: { designMd: string; tokensCss: string; tokenCount: number } | null;
    }>(`/api/boards/${boardId}/decided-artboard`, {
      method: 'POST',
      body: { artboardId: artId, promoteSystem: true, dryRun: true },
    });
    expect(previewDecided.status).toBe(200);
    expect(previewDecided.data.promotedPreview?.tokenCount).toBeGreaterThanOrEqual(2);
    expect(previewDecided.data.board.decidedArtboardId).toBeNull();

    const commitDecided = await api<{
      board: Board;
      promotedPreview: { designMd: string; tokensCss: string; tokenCount: number } | null;
    }>(`/api/boards/${boardId}/decided-artboard`, {
      method: 'POST',
      body: { artboardId: artId, promoteSystem: true, mode: 'merge', dryRun: false },
    });
    expect(commitDecided.status).toBe(200);
    expect(commitDecided.data.board.decidedArtboardId).toBe(artId);
    expect(commitDecided.data.board.tokensCss).toContain('--hero-accent: #f59e0b;');
    expect(commitDecided.data.board.tokensCss).toContain('--card-pad: 20px;');

    const badDecided = await api<{ code: string }>(`/api/boards/${boardId}/decided-artboard`, {
      method: 'POST',
      body: { artboardId: 'unknown-artboard-id' },
    });
    expect(badDecided.status).toBe(400);

    // Deleting decided artboard clears board.decidedArtboardId
    const delArt = await api<{ deleted: boolean }>(`/api/artboards/${artId}`, { method: 'DELETE' });
    expect(delArt.status).toBe(200);
    const boardAfterDel = await api<{ board: Board }>(`/api/boards/${boardId}`);
    expect(boardAfterDel.data.board.decidedArtboardId).toBeNull();
  });

  it('persists POST /api/assets exclusively through injected AssetStore with magic-byte validation (AC-4)', async () => {
    const putCalls: Array<{ bytes: Uint8Array; mimeType: string; ext: SupportedBinaryExt }> = [];
    const memory = new Map<string, { bytes: Uint8Array; mimeType: string }>();
    const spyStore: AssetStore = {
      async put(bytes, mimeType, ext): Promise<StoredAsset> {
        putCalls.push({ bytes, mimeType, ext });
        const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
        const assetKey = `${hash}.${ext}`;
        memory.set(assetKey, { bytes, mimeType });
        return {
          assetKey,
          url: `/oc-assets/${assetKey}`,
          mimeType,
          bytes: bytes.byteLength,
        };
      },
      async get(assetKey) {
        return memory.get(assetKey) ?? null;
      },
      async delete(assetKey) {
        return memory.delete(assetKey);
      },
      getUrl(assetKey) {
        return `/oc-assets/${assetKey}`;
      },
    };

    const customServer = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'spy-asset-store.db'),
      assetStore: spyStore,
    });

    try {
      const tinyPng =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

      const firstRes = await fetch(`${customServer.url}/api/assets`, {
        method: 'POST',
        headers: { Origin: customServer.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: tinyPng }),
      });
      expect(firstRes.status).toBe(201);
      const firstBody = (await firstRes.json()) as {
        asset: { filename: string; url: string; filePath: string; mimeType: string; bytes: number };
      };
      expect(firstBody.asset.filename).toMatch(/^[a-f0-9]{24}\.png$/);
      expect(firstBody.asset.url).toBe(`/oc-assets/${firstBody.asset.filename}`);
      expect(firstBody.asset.filePath).toBe(firstBody.asset.url);
      expect(firstBody.asset.mimeType).toBe('image/png');
      expect(firstBody.asset.bytes).toBeGreaterThan(0);
      expect(putCalls).toHaveLength(1);

      const secondRes = await fetch(`${customServer.url}/api/assets`, {
        method: 'POST',
        headers: { Origin: customServer.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: tinyPng }),
      });
      expect(secondRes.status).toBe(201);
      const secondBody = (await secondRes.json()) as {
        asset: { filename: string; url: string };
      };
      expect(secondBody.asset.filename).toBe(firstBody.asset.filename);
      expect(putCalls).toHaveLength(2);

      // Malformed dataUrl rejects with 400 INVALID_ASSET without calling AssetStore.put
      const malformedRes = await fetch(`${customServer.url}/api/assets`, {
        method: 'POST',
        headers: { Origin: customServer.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: 'not-a-data-url' }),
      });
      expect(malformedRes.status).toBe(400);
      expect(((await malformedRes.json()) as { code: string }).code).toBe('INVALID_ASSET');
      expect(putCalls).toHaveLength(2);

      // Non-image MIME rejects with 400 INVALID_ASSET without calling AssetStore.put
      const nonImageRes = await fetch(`${customServer.url}/api/assets`, {
        method: 'POST',
        headers: { Origin: customServer.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: 'data:text/plain;base64,SGVsbG8=' }),
      });
      expect(nonImageRes.status).toBe(400);
      expect(((await nonImageRes.json()) as { code: string }).code).toBe('INVALID_ASSET');
      expect(putCalls).toHaveLength(2);

      // Spoofed PNG magic bytes reject with 400 INVALID_ASSET without calling AssetStore.put
      const spoofedRes = await fetch(`${customServer.url}/api/assets`, {
        method: 'POST',
        headers: { Origin: customServer.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl: `data:image/png;base64,${Buffer.from('not-a-real-png').toString('base64')}`,
        }),
      });
      expect(spoofedRes.status).toBe(400);
      expect(((await spoofedRes.json()) as { code: string }).code).toBe('INVALID_ASSET');
      expect(putCalls).toHaveLength(2);
    } finally {
      await customServer.close();
    }
  });

  it('enforces route-aware JSON body caps (1 MB standard, 16 MB upload, chunked) and 10 MB binary limit (AC-5)', async () => {
    // 1. Standard JSON route > 1 MB rejects with 413 PAYLOAD_TOO_LARGE even when only extra fields exceed 1 MB
    const beforeBoards = await api<{ boards: Board[] }>('/api/boards');
    const oversizedStandard = await api<{ code: string }>('/api/boards', {
      method: 'POST',
      body: { name: 'Too Big', padding: 'x'.repeat(1024 * 1024 + 256) },
    });
    expect(oversizedStandard.status).toBe(413);
    expect(oversizedStandard.data.code).toBe('PAYLOAD_TOO_LARGE');

    // 2. Chunked request without Content-Length exceeding 1 MB also rejects with 413 PAYLOAD_TOO_LARGE
    const chunkedResult = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const url = new URL('/api/boards', handle.url);
      const req = httpRequest(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: {
            Origin: handle.url,
            'Content-Type': 'application/json',
            'Transfer-Encoding': 'chunked',
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.write('{"name":"Chunked","padding":"');
      const chunk = 'a'.repeat(128 * 1024);
      for (let i = 0; i < 9; i += 1) {
        req.write(chunk);
      }
      req.end('"}');
    });
    expect(chunkedResult.status).toBe(413);
    expect((JSON.parse(chunkedResult.body) as { code: string }).code).toBe('PAYLOAD_TOO_LARGE');

    const afterBoards = await api<{ boards: Board[] }>('/api/boards');
    expect(afterBoards.data.boards).toHaveLength(beforeBoards.data.boards.length);

    // 3. Valid HTML payload up to 512 KB still succeeds
    const createdBoard = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: { name: 'Payload Bounds' },
    });
    expect(createdBoard.status).toBe(201);
    const boardId = createdBoard.data.board.id;

    const validLargeHtml = `<section>${'a'.repeat(MAX_ARTBOARD_HTML_BYTES - 100)}</section>`;
    const htmlRes = await api<{ artboard: Artboard }>(`/api/boards/${boardId}/artboards`, {
      method: 'POST',
      body: { title: 'Half MB HTML', html: validLargeHtml },
    });
    expect(htmlRes.status).toBe(201);

    // 4. Upload route > 16 MB raw JSON rejects with 413 PAYLOAD_TOO_LARGE even when dataUrl itself is tiny
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const oversizedUploadJson = await api<{ code: string }>('/api/assets', {
      method: 'POST',
      body: { dataUrl: tinyPng, padding: 'A'.repeat(16 * 1024 * 1024 + 512) },
    });
    expect(oversizedUploadJson.status).toBe(413);
    expect(oversizedUploadJson.data.code).toBe('PAYLOAD_TOO_LARGE');

    // 5. Upload route <= 16 MB JSON but base64 decoding > 10 MB rejects with 413 PAYLOAD_TOO_LARGE
    const over10MbBase64 = 'A'.repeat(Math.ceil((MAX_BINARY_ASSET_BYTES + 1) / 3) * 4);
    const over10MbRes = await api<{ code: string }>('/api/assets', {
      method: 'POST',
      body: { dataUrl: `data:image/png;base64,${over10MbBase64}` },
    });
    expect(over10MbRes.status).toBe(413);
    expect(over10MbRes.data.code).toBe('PAYLOAD_TOO_LARGE');

    // 6. Valid 10 MB binary PNG upload (~13.4 MB base64 JSON) succeeds with 201
    const exact10MbPng = Buffer.alloc(MAX_BINARY_ASSET_BYTES, 0);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(exact10MbPng, 0);
    const exact10MbRes = await api<{ asset: { filename: string; bytes: number } }>('/api/assets', {
      method: 'POST',
      body: { dataUrl: `data:image/png;base64,${exact10MbPng.toString('base64')}` },
    });
    expect(exact10MbRes.status).toBe(201);
    expect(exact10MbRes.data.asset.bytes).toBe(MAX_BINARY_ASSET_BYTES);
  });

  it('returns stable ISO-8601 startedAt timestamp on GET /api/health (AC-7)', async () => {
    const first = await api<{ status: string; port: number; startedAt: string }>('/api/health');
    expect(first.status).toBe(200);
    expect(first.data.status).toBe('ok');
    expect(first.data.port).toBe(handle.port);
    expect(first.data.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Number.isNaN(Date.parse(first.data.startedAt))).toBe(false);

    await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));

    const second = await api<{ status: string; port: number; startedAt: string }>('/api/health');
    expect(second.status).toBe(200);
    expect(second.data.startedAt).toBe(first.data.startedAt);
  });

  it('supports extended comment tags/regions, board briefs REST CRUD, and GET /api/agent-activity', async () => {
    const created = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: { name: 'Briefs & Activity REST' },
    });
    const boardId = created.data.board.id;

    const artRes = await api<{ artboard: Artboard }>(`/api/boards/${boardId}/artboards`, {
      method: 'POST',
      body: { title: 'Landing', html: '<main>Landing</main>' },
    });
    const artboardId = artRes.data.artboard.id;

    // Extended comment POST with tag + wPct + hPct
    const commentRes = await api<{ comment: Comment }>(`/api/artboards/${artboardId}/comments`, {
      method: 'POST',
      body: {
        selector: 'main',
        elementSnippet: 'Landing',
        xPct: 10,
        yPct: 15,
        wPct: 40,
        hPct: 25,
        tag: 'copy',
        body: 'Shorten headline',
      },
    });
    expect(commentRes.status).toBe(201);
    expect(commentRes.data.comment.tag).toBe('copy');
    expect(commentRes.data.comment.wPct).toBe(40);
    expect(commentRes.data.comment.hPct).toBe(25);

    // Invalid comment tag -> 400
    const badComment = await api<{ code: string }>(`/api/artboards/${artboardId}/comments`, {
      method: 'POST',
      body: {
        selector: 'main',
        elementSnippet: 'Landing',
        xPct: 10,
        yPct: 15,
        tag: 'invalid',
        body: 'Nope',
      },
    });
    expect(badComment.status).toBe(400);

    // Retired Briefs REST endpoints return 404 (AC-3)
    const createBrief = await api<{ brief: BoardBrief }>(`/api/boards/${boardId}/briefs`, {
      method: 'POST',
      body: {
        intent: 'explore',
        fidelity: 'wireframe',
        prompt: 'Explore 3 hero compositions',
        targetArtboardIds: [artboardId],
      },
    });
    expect(createBrief.status).toBe(404);

    const listBriefs = await api<{ briefs: BoardBrief[] }>(`/api/boards/${boardId}/briefs`);
    expect(listBriefs.status).toBe(404);

    const patchBrief = await api<{ brief: BoardBrief }>('/api/briefs/nonexistent-brief', {
      method: 'PATCH',
      body: { status: 'done' },
    });
    expect(patchBrief.status).toBe(404);

    const delBrief = await api<{ deleted: boolean }>('/api/briefs/nonexistent-brief', {
      method: 'DELETE',
    });
    expect(delBrief.status).toBe(404);

    // GET /api/agent-activity initial idle snapshot
    const activityRes = await api<{
      activity: { status: string; activeCount: number; artboardId: string | null };
    }>('/api/agent-activity');
    expect(activityRes.status).toBe(200);
    expect(activityRes.data.activity.status).toBe('idle');
    expect(activityRes.data.activity.activeCount).toBe(0);
    expect(activityRes.data.activity.artboardId).toBeNull();
  });

  it('persists tweakControls via REST, exports tweaks in /export.html and handoff.zip manifest, and rejects >512KB HTML', async () => {
    const boardRes = await api<{ board: Board }>('/api/boards', {
      method: 'POST',
      body: { name: 'REST Tweaks Board' },
    });
    const board = boardRes.data.board;

    const controls: TweakControl[] = [
      {
        id: 'gap',
        label: 'Section Gap',
        kind: 'slider',
        target: { type: 'css-var', name: '--gap' },
        min: 8,
        max: 48,
        step: 4,
        unit: 'px',
        value: '24px',
        defaultValue: '16px',
      },
      {
        id: 'density',
        label: 'Density',
        kind: 'select',
        target: { type: 'data-attr', name: 'data-density' },
        options: [
          { label: 'Compact', value: 'compact' },
          { label: 'Comfortable', value: 'comfortable' },
        ],
        value: 'compact',
        defaultValue: 'comfortable',
      },
    ];

    // Invalid tweakControls returns 400 VALIDATION_ERROR
    const badCreate = await api<{ error: string; code: string }>(
      `/api/boards/${board.id}/artboards`,
      {
        method: 'POST',
        body: {
          title: 'Bad',
          html: '<main>Bad</main>',
          tweakControls: [
            { ...controls[1]!, target: { type: 'data-attr', name: 'data-open-canvas-id' } },
          ],
        },
      },
    );
    expect(badCreate.status).toBe(400);
    expect(badCreate.data.code).toBe('VALIDATION_ERROR');

    const created = await api<{ artboard: Artboard }>(`/api/boards/${board.id}/artboards`, {
      method: 'POST',
      body: {
        title: 'Pricing',
        html: '<main>Pricing</main>',
        tweakControls: controls,
      },
    });
    expect(created.status).toBe(201);
    const artboard = created.data.artboard;
    expect(artboard.tweakControls).toEqual(controls);

    // Versionless tweak save preserves currentVersionId
    const patched = await api<{ artboard: Artboard }>(`/api/artboards/${artboard.id}`, {
      method: 'PATCH',
      body: {
        tokensCss: ':root { --gap: 32px; }',
        tweakControls: controls,
      },
    });
    expect(patched.status).toBe(200);
    expect(patched.data.artboard.currentVersionId).toBe(artboard.currentVersionId);

    // > 512KB HTML returns 413 PAYLOAD_TOO_LARGE
    const oversize = await api<{ error: string; code: string }>(`/api/artboards/${artboard.id}`, {
      method: 'PATCH',
      body: {
        html: 'x'.repeat(MAX_ARTBOARD_HTML_BYTES + 1),
      },
    });
    expect(oversize.status).toBe(413);
    expect(oversize.data.code).toBe('PAYLOAD_TOO_LARGE');

    // /export.html includes artboard-tweak-defaults and data-density="compact"
    const exportRes = await fetch(`${handle.url}/api/artboards/${artboard.id}/export.html`);
    expect(exportRes.status).toBe(200);
    const exportHtml = await exportRes.text();
    expect(exportHtml).toContain('data-open-canvas-layer="artboard-tweak-defaults"');
    expect(exportHtml).toContain('data-density="compact"');
    expect(exportHtml).not.toContain('data-open-canvas-layer="preview-nav-guard"');

    // handoff.zip manifest.json includes tweakControls
    const zipRes = await fetch(`${handle.url}/api/boards/${board.id}/handoff.zip`);
    expect(zipRes.status).toBe(200);
    const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
    const unzipped = unzipSync(zipBytes);
    const manifest = JSON.parse(strFromU8(unzipped['manifest.json']!)) as {
      artboards: Array<{ id: string; tweakControls: TweakControl[] }>;
    };
    expect(manifest.artboards[0]?.tweakControls).toEqual(controls);
  });
});
