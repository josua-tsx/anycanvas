import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AssetError,
  readImageAsset,
  saveImageAsset,
} from '../../src/server/assets.js';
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
