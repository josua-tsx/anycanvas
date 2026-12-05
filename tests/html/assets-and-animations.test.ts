import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AssetError,
  readImageAsset,
  saveImageAsset,
} from '../../src/server/assets.js';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import {
  ANIMATION_PAUSE_CSS,
  buildArtboardSrcdoc,
} from '../../src/shared/html-runtime.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Local binary image asset store', () => {
  let assetsDir = '';

  beforeEach(() => {
    assetsDir = mkdtempSync(join(tmpdir(), 'open-canvas-assets-'));
  });

  afterEach(() => {
    rmSync(assetsDir, { recursive: true, force: true });
  });

  it('saves, SHA-256 deduplicates, and reads back valid PNG assets', () => {
    const first = saveImageAsset(assetsDir, { dataUrl: TINY_PNG_DATA_URL });
    const second = saveImageAsset(assetsDir, { dataUrl: TINY_PNG_DATA_URL });

    expect(first.filename).toMatch(/^[a-f0-9]{24}\.png$/);
    expect(first.url).toBe(`/oc-assets/${first.filename}`);
    expect(first.mimeType).toBe('image/png');
    expect(first.bytes).toBeGreaterThan(0);
    expect(second.filename).toBe(first.filename);

    const readBack = readImageAsset(assetsDir, first.filename);
    expect(readBack).not.toBeNull();
    expect(readBack?.mimeType).toBe('image/png');
    expect(readBack?.bytes.byteLength).toBe(first.bytes);
  });

  it('rejects malformed payloads and unsafe asset filenames', () => {
    expect(() => saveImageAsset(assetsDir, { dataUrl: 'not-an-image' })).toThrow(AssetError);
    try {
      saveImageAsset(assetsDir, { dataUrl: 'data:text/plain;base64,SGVsbG8=' });
      expect.unreachable('Expected AssetError');
    } catch (err) {
      expect(err).toBeInstanceOf(AssetError);
      expect((err as AssetError).status).toBe(400);
    }

    expect(readImageAsset(assetsDir, '../secret.png')).toBeNull();
    expect(readImageAsset(assetsDir, 'not-a-hash.svg')).toBeNull();
    expect(readImageAsset(assetsDir, 'abcdef0123456789abcdef01.png')).toBeNull();
  });

  it('validates magic bytes for images, fonts, and PDFs in LocalDiskAssetStore and rejects spoofed headers', async () => {
    const assetStore = new LocalDiskAssetStore(assetsDir);

    const woff2Bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00]);
    const storedFont = await assetStore.put(woff2Bytes, 'font/woff2', 'woff2');
    expect(storedFont.assetKey).toMatch(/^[a-f0-9]{24}\.woff2$/);
    expect(assetStore.getUrl(storedFont.assetKey)).toBe(`/oc-assets/${storedFont.assetKey}`);
    const loadedFont = await assetStore.get(storedFont.assetKey);
    expect(loadedFont?.mimeType).toBe('font/woff2');

    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
    const storedPdf = await assetStore.put(pdfBytes, 'application/pdf', 'pdf');
    expect(storedPdf.assetKey).toMatch(/^[a-f0-9]{24}\.pdf$/);

    // Spoofed PNG bytes (actually plain text) must reject
    await expect(
      assetStore.put(new TextEncoder().encode('not really a png'), 'image/png', 'png'),
    ).rejects.toThrow(AssetError);

    // Spoofed WOFF2 bytes must reject even when dataUrl/mime claims woff2
    await expect(
      assetStore.put(new TextEncoder().encode('<html>fake</html>'), 'font/woff2', 'woff2'),
    ).rejects.toThrow(AssetError);
  });
});

describe('Artboard animation pause runtime control', () => {
  it('injects animation-pause CSS when pauseAnimations is true and leaves it empty by default', () => {
    const pausedHtml = buildArtboardSrcdoc({
      artboardId: 'art-1',
      html: '<div class="animate-pulse">Hello</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      pauseAnimations: true,
    });
    expect(pausedHtml).toMatch(
      /<style data-open-canvas-layer="animation-control">\s*\*,\s*\*::before,\s*\*::after \{ animation-play-state: paused !important;/,
    );
    expect(pausedHtml).toContain(ANIMATION_PAUSE_CSS);

    const defaultHtml = buildArtboardSrcdoc({
      artboardId: 'art-1',
      html: '<div class="animate-pulse">Hello</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(defaultHtml).toMatch(/<style data-open-canvas-layer="animation-control">\s*<\/style>/);
    expect(defaultHtml).not.toContain('animation-play-state: paused');
  });
});
