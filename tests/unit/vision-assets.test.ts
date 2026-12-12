import { describe, expect, it } from 'vitest';
import type { AssetStore, StoredAsset, SupportedBinaryExt } from '../../src/server/asset-store.js';
import { VIRTUAL_VISION_ORIGIN } from '../../src/server/vision/chromium-engine.js';
import {
  collectInlineCaptureAssets,
  MAX_INLINE_CAPTURE_ASSET_BYTES,
  MAX_INLINE_CAPTURE_TOTAL_BYTES,
  rewriteConfiguredAssetOriginsForVision,
} from '../../src/server/vision-access.js';

function createMemoryAssetStore(entries: Record<string, { bytes: Uint8Array; mimeType: string }>) {
  const getCalls: string[] = [];
  const store: AssetStore = {
    async put(bytes: Uint8Array, mimeType: string, ext: SupportedBinaryExt): Promise<StoredAsset> {
      return {
        assetKey: `dummy.${ext}`,
        url: `/oc-assets/dummy.${ext}`,
        mimeType,
        bytes: bytes.byteLength,
      };
    },
    async get(assetKey: string) {
      getCalls.push(assetKey);
      return entries[assetKey] ?? null;
    },
    async delete() {
      return false;
    },
    getUrl(assetKey: string) {
      return `/oc-assets/${assetKey}`;
    },
  };
  return { store, getCalls };
}

describe('collectInlineCaptureAssets & origin rewriting (AC-4)', () => {
  it('rewrites configured assetBaseUrl and publicOrigin /oc-assets/* URLs while ignoring untrusted origins', () => {
    const rawHtml = [
      '<img src="https://assets.example.com/oc-assets/img-r2-1234.png" />',
      '<div style="background:url(\'https://app.example.com/oc-assets/bg-pub-5678.jpg\')"></div>',
      '<img src="https://evil.example/oc-assets/evil-9999.png" />',
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/local-1111.webp" />`,
    ].join('\n');

    const rewritten = rewriteConfiguredAssetOriginsForVision(rawHtml, {
      assetBaseUrl: 'https://assets.example.com/',
      publicOrigin: 'https://app.example.com',
    });

    expect(rewritten).toContain(`${VIRTUAL_VISION_ORIGIN}/oc-assets/img-r2-1234.png`);
    expect(rewritten).toContain(`${VIRTUAL_VISION_ORIGIN}/oc-assets/bg-pub-5678.jpg`);
    expect(rewritten).toContain(`${VIRTUAL_VISION_ORIGIN}/oc-assets/local-1111.webp`);
    expect(rewritten).toContain('https://evil.example/oc-assets/evil-9999.png');
  });

  it('deduplicates keys, skips missing or invalid keys, and enforces 5 MiB per-asset and 12 MiB total caps', async () => {
    const validPng = new Uint8Array([137, 80, 78, 71]);
    const validJpg = new Uint8Array(4 * 1024 * 1024); // 4 MiB
    const validWebp = new Uint8Array(4 * 1024 * 1024); // 4 MiB
    const validGif = new Uint8Array(4 * 1024 * 1024); // 4 MiB (cumulative 12 MiB + 4B > 12 MiB)
    const oversized = new Uint8Array(MAX_INLINE_CAPTURE_ASSET_BYTES + 1);

    const keyA = 'aaaa111122223333.png';
    const keyB = 'bbbb111122223333.jpg';
    const keyC = 'cccc111122223333.webp';
    const keyD = 'dddd111122223333.gif';
    const keyBig = 'eeee111122223333.png';
    const keyMissing = 'ffff111122223333.png';

    const { store, getCalls } = createMemoryAssetStore({
      [keyA]: { bytes: validPng, mimeType: 'image/png' },
      [keyB]: { bytes: validJpg, mimeType: 'image/jpeg' },
      [keyC]: { bytes: validWebp, mimeType: 'image/webp' },
      [keyD]: { bytes: validGif, mimeType: 'image/gif' },
      [keyBig]: { bytes: oversized, mimeType: 'image/png' },
    });

    const html = [
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/${keyA}" />`,
      `<img src="https://assets.example.com/oc-assets/${keyA}" />`, // duplicate via assetBaseUrl
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/${keyMissing}" />`,
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/../etc/passwd" />`,
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/not-hex-key.png" />`,
      `<img src="https://evil.example/oc-assets/${keyA}" />`, // untrusted domain
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/${keyBig}" />`, // > 5 MiB
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/${keyB}" />`, // 4 MiB
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/${keyC}" />`, // 4 MiB
      `<img src="${VIRTUAL_VISION_ORIGIN}/oc-assets/${keyD}" />`, // pushes > 12 MiB
    ].join('\n');

    const result = await collectInlineCaptureAssets(html, store, {
      assetBaseUrl: 'https://assets.example.com',
      publicOrigin: 'https://app.example.com',
    });

    // Each valid unique key is fetched exactly once; invalid keys and untrusted origins are never fetched
    expect(getCalls).toEqual([keyA, keyMissing, keyBig, keyB, keyC, keyD]);

    expect(Object.keys(result.assets)).toEqual([keyA, keyB, keyC]);
    expect(result.assets[keyA]).toEqual({
      mimeType: 'image/png',
      base64: Buffer.from(validPng).toString('base64'),
    });

    const totalRawBytes = Object.values(result.assets).reduce(
      (sum, entry) => sum + Buffer.from(entry.base64, 'base64').byteLength,
      0,
    );
    expect(totalRawBytes).toBeLessThanOrEqual(MAX_INLINE_CAPTURE_TOTAL_BYTES);
  });
});
