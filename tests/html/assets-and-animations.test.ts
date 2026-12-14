import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { AssetError, decodeBase64DataUrl } from '../../src/server/assets.js';
import { ANIMATION_PAUSE_CSS, buildArtboardSrcdoc } from '../../src/shared/html-runtime.js';
import { MAX_BINARY_ASSET_BYTES } from '../../src/shared/types.js';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Local binary image asset store and base64 data URL decoder', () => {
  let assetsDir = '';

  beforeEach(() => {
    assetsDir = mkdtempSync(join(tmpdir(), 'open-canvas-assets-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(assetsDir, { recursive: true, force: true });
  });

  it('decodes base64 data URLs, SHA-256 deduplicates, and reads back valid PNG assets via LocalDiskAssetStore', async () => {
    const assetStore = new LocalDiskAssetStore(assetsDir);
    const decoded = decodeBase64DataUrl(TINY_PNG_DATA_URL);
    expect(decoded.mime).toBe('image/png');
    expect(decoded.bytes.byteLength).toBeGreaterThan(0);

    const first = await assetStore.put(decoded.bytes, decoded.mime, 'png');
    const second = await assetStore.put(decoded.bytes, decoded.mime, 'png');

    expect(first.assetKey).toMatch(/^[a-f0-9]{24}\.png$/);
    expect(first.url).toBe(`/oc-assets/${first.assetKey}`);
    expect(first.mimeType).toBe('image/png');
    expect(first.bytes).toBe(decoded.bytes.byteLength);
    expect(second.assetKey).toBe(first.assetKey);

    const readBack = await assetStore.get(first.assetKey);
    expect(readBack).not.toBeNull();
    expect(readBack?.mimeType).toBe('image/png');
    expect(readBack?.bytes.byteLength).toBe(first.bytes);
  });

  it('rejects malformed payloads and unsafe asset filenames', async () => {
    const assetStore = new LocalDiskAssetStore(assetsDir);

    expect(() => decodeBase64DataUrl('not-an-image')).toThrow(AssetError);
    try {
      decodeBase64DataUrl('data:image/png;base64,');
      expect.unreachable('Expected AssetError');
    } catch (err) {
      expect(err).toBeInstanceOf(AssetError);
      expect((err as AssetError).code).toBe('INVALID_ASSET');
      expect((err as AssetError).status).toBe(400);
    }

    expect(await assetStore.get('../secret.png')).toBeNull();
    expect(await assetStore.get('not-a-hash.svg')).toBeNull();
    expect(await assetStore.get('abcdef0123456789abcdef01.png')).toBeNull();
  });

  it('enforces pre-decode base64 byte cap before Buffer.from while allowing exact 10 MB binaries (AC-5)', () => {
    // Exact MAX_BINARY_ASSET_BYTES (10 MB) must succeed (10,485,760 bytes = 13,981,016 base64 chars with '==' padding)
    const exactBytes = Buffer.alloc(MAX_BINARY_ASSET_BYTES, 0x41);
    const exactDataUrl = `data:application/octet-stream;base64,${exactBytes.toString('base64')}`;
    const decodedExact = decodeBase64DataUrl(exactDataUrl);
    expect(decodedExact.bytes.byteLength).toBe(MAX_BINARY_ASSET_BYTES);

    // 10 MB + 1 byte must reject with 413 PAYLOAD_TOO_LARGE BEFORE allocating via Buffer.from
    const oversizedBase64 = 'A'.repeat(Math.ceil((MAX_BINARY_ASSET_BYTES + 1) / 3) * 4);
    const oversizedDataUrl = `data:application/octet-stream;base64,${oversizedBase64}`;
    const bufferFromSpy = vi.spyOn(Buffer, 'from');

    try {
      decodeBase64DataUrl(oversizedDataUrl);
      expect.unreachable('Expected PAYLOAD_TOO_LARGE');
    } catch (err) {
      expect(err).toBeInstanceOf(AssetError);
      expect((err as AssetError).code).toBe('PAYLOAD_TOO_LARGE');
      expect((err as AssetError).status).toBe(413);
    }
    expect(bufferFromSpy).not.toHaveBeenCalled();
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
    expect(pausedHtml).toContain('data-open-canvas-layer="animation-control-js"');
    expect(pausedHtml).toContain('__ocSetAnimationsPaused');

    const defaultHtml = buildArtboardSrcdoc({
      artboardId: 'art-1',
      html: '<div class="animate-pulse">Hello</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(defaultHtml).toMatch(/<style data-open-canvas-layer="animation-control">\s*<\/style>/);
    expect(defaultHtml).not.toContain('animation-play-state: paused');
    expect(defaultHtml).not.toContain('data-open-canvas-layer="animation-control-js"');
  });
});
