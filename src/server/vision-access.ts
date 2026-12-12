import { type AssetStore, SAFE_ANY_ASSET_FILENAME_RE } from './asset-store.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import type { InlineCaptureAsset } from './screenshot-renderer.js';
import { VIRTUAL_VISION_ORIGIN } from './vision/chromium-engine.js';

export const MAX_INLINE_CAPTURE_ASSET_BYTES = 5 * 1024 * 1024;
export const MAX_INLINE_CAPTURE_TOTAL_BYTES = 12 * 1024 * 1024;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrites configured `assetBaseUrl` and `publicOrigin` `/oc-assets/*` URLs to
 * `VIRTUAL_VISION_ORIGIN` so the sidecar serves them from inline memory.
 * Untrusted third-party origins are left untouched and never fetched.
 */
export function rewriteConfiguredAssetOriginsForVision(
  html: string,
  runtimeConfig?: Pick<ServerRuntimeConfig, 'assetBaseUrl' | 'publicOrigin'>,
): string {
  if (!runtimeConfig) {
    return html;
  }
  const origins = [runtimeConfig.assetBaseUrl, runtimeConfig.publicOrigin]
    .filter((origin): origin is string => typeof origin === 'string' && origin.trim().length > 0)
    .map((origin) => origin.trim().replace(/\/+$/, ''));

  let out = html;
  for (const origin of new Set(origins)) {
    const re = new RegExp(`${escapeRegExp(origin)}(/oc-assets/)`, 'gi');
    out = out.replace(re, `${VIRTUAL_VISION_ORIGIN}$1`);
  }
  return out;
}

/**
 * Rewrites configured asset origins to `VIRTUAL_VISION_ORIGIN`, deduplicates
 * referenced `/oc-assets/<key>` files, and resolves them from `assetStore`
 * within per-asset (5 MiB) and total raw (12 MiB) inline capture ceilings.
 */
export async function collectInlineCaptureAssets(
  html: string,
  assetStore: AssetStore,
  runtimeConfig?: Pick<ServerRuntimeConfig, 'assetBaseUrl' | 'publicOrigin'>,
): Promise<{ html: string; assets: Record<string, InlineCaptureAsset> }> {
  const rewrittenHtml = rewriteConfiguredAssetOriginsForVision(html, runtimeConfig);
  const virtualAssetRe = new RegExp(
    `${escapeRegExp(VIRTUAL_VISION_ORIGIN)}/oc-assets/([^"'\\s)]+)`,
    'gi',
  );

  const uniqueKeys: string[] = [];
  const seenKeys = new Set<string>();
  for (const match of rewrittenHtml.matchAll(virtualAssetRe)) {
    const rawKey = match[1]?.trim() ?? '';
    if (!rawKey || !SAFE_ANY_ASSET_FILENAME_RE.test(rawKey) || seenKeys.has(rawKey)) {
      continue;
    }
    seenKeys.add(rawKey);
    uniqueKeys.push(rawKey);
  }

  const assets: Record<string, InlineCaptureAsset> = {};
  let totalBytes = 0;

  for (const key of uniqueKeys) {
    const loaded = await assetStore.get(key);
    if (!loaded) {
      continue;
    }
    const byteLength = loaded.bytes.byteLength;
    if (byteLength === 0 || byteLength > MAX_INLINE_CAPTURE_ASSET_BYTES) {
      continue;
    }
    if (totalBytes + byteLength > MAX_INLINE_CAPTURE_TOTAL_BYTES) {
      continue;
    }
    totalBytes += byteLength;
    assets[key] = {
      mimeType: loaded.mimeType,
      base64: Buffer.from(loaded.bytes).toString('base64'),
    };
  }

  return { html: rewrittenHtml, assets };
}
