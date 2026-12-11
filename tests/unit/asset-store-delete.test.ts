import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeAssetKey, LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { S3AssetStore } from '../../src/server/s3-asset-store.js';

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

describe('AssetStore.delete', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-asset-delete-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('deletes local disk assets and returns false idempotently when missing or invalid', async () => {
    const store = new LocalDiskAssetStore(tempDir);
    const stored = await store.put(VALID_PNG, 'image/png', 'png');
    expect(await store.get(stored.assetKey)).not.toBeNull();

    expect(await store.delete(stored.assetKey)).toBe(true);
    expect(await store.get(stored.assetKey)).toBeNull();
    expect(await store.delete(stored.assetKey)).toBe(false);
    expect(await store.delete('../escape.png')).toBe(false);
  });

  it('signs SigV4 DELETE on S3AssetStore, treats 404 as idempotent false, and retries once on 5xx', async () => {
    const assetKey = computeAssetKey(VALID_PNG, 'png');
    const calls: Array<{ method: string; url: string; auth: string | null }> = [];
    let attempt = 0;

    const store = new S3AssetStore(
      {
        endpoint: 'https://r2.example.com',
        bucket: 'oc-bucket',
        region: 'auto',
        accessKeyId: 'AKID_TEST',
        secretAccessKey: 'SECRET_TEST',
      },
      {
        retryDelayMs: 0,
        fetchImpl: async (input, init) => {
          attempt += 1;
          const headers = new Headers(init?.headers);
          calls.push({
            method: init?.method ?? 'GET',
            url: String(input),
            auth: headers.get('authorization'),
          });
          if (attempt === 1) {
            return new Response(null, { status: 503 });
          }
          if (attempt === 2) {
            return new Response(null, { status: 204 });
          }
          return new Response(null, { status: 404 });
        },
      },
    );

    expect(await store.delete(assetKey)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.method).toBe('DELETE');
    expect(calls[0]?.url).toBe(`https://r2.example.com/oc-bucket/oc-assets/${assetKey}`);
    expect(calls[0]?.auth).toContain('AWS4-HMAC-SHA256');

    expect(await store.delete(assetKey)).toBe(false);
    expect(await store.delete('../escape.png')).toBe(false);
  });
});
