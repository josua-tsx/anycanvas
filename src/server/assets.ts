import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hono } from 'hono';

import {
  LocalDiskAssetStore,
  MIME_FOR_ASSET_EXT,
  SAFE_ANY_ASSET_FILENAME_RE,
  validateBinaryMagicBytes,
  type AssetStore,
  type SupportedBinaryExt,
} from './asset-store.js';

export const MAX_IMAGE_ASSET_BYTES = 10 * 1024 * 1024;

export type AssetErrorCode = 'INVALID_ASSET' | 'PAYLOAD_TOO_LARGE';

export class AssetError extends Error {
  readonly code: AssetErrorCode;
  readonly status: number;

  constructor(code: AssetErrorCode, message: string) {
    super(message);
    this.name = 'AssetError';
    this.code = code;
    this.status = code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
  }
}

export interface SavedImageAsset {
  filename: string;
  url: string;
  filePath: string;
  mimeType: string;
  bytes: number;
}

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;

const EXT_FOR_MIME: Record<string, SupportedBinaryExt> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Decodes a base64 image data URL, validates magic bytes, deduplicates by SHA-256 content hash,
 * and writes it to `assetsDir`.
 */
export function saveImageAsset(
  assetsDir: string,
  input: { dataUrl: unknown },
): SavedImageAsset {
  if (typeof input.dataUrl !== 'string') {
    throw new AssetError('INVALID_ASSET', 'dataUrl must be a base64 image data URL string');
  }
  const match = DATA_URL_RE.exec(input.dataUrl.trim());
  if (!match) {
    throw new AssetError(
      'INVALID_ASSET',
      'Image must be a base64 data URL (png, jpeg, webp, or gif)',
    );
  }
  const mimeType = match[1]!.toLowerCase();
  const base64Body = match[2]!.replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');
  const ext: SupportedBinaryExt = EXT_FOR_MIME[mimeType] ?? 'png';
  validateBinaryMagicBytes(buffer, ext);

  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 24);
  const filename = `${hash}.${ext}`;
  const filePath = join(assetsDir, filename);

  mkdirSync(assetsDir, { recursive: true });
  if (!existsSync(filePath)) {
    writeFileSync(filePath, buffer);
  }

  return {
    filename,
    url: `/oc-assets/${filename}`,
    filePath,
    mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
    bytes: buffer.byteLength,
  };
}

/**
 * Safely reads a saved binary asset by validated hash filename.
 */
export function readImageAsset(
  assetsDir: string,
  filename: string,
): { bytes: Buffer; mimeType: string } | null {
  const match = SAFE_ANY_ASSET_FILENAME_RE.exec(filename);
  if (!match) {
    return null;
  }
  const fullPath = join(assetsDir, filename);
  if (!existsSync(fullPath)) {
    return null;
  }
  const ext = match[1]!.toLowerCase();
  const bytes = readFileSync(fullPath);
  return {
    bytes,
    mimeType: MIME_FOR_ASSET_EXT[ext] ?? 'application/octet-stream',
  };
}

/**
 * Mounts `/oc-assets/:filename` static binary serving with CORS headers
 * for opaque-origin sandboxed artboard iframes.
 */
export function mountAssetRoutes(app: Hono, assetsDirOrStore: string | AssetStore): void {
  const assetStore =
    typeof assetsDirOrStore === 'string'
      ? new LocalDiskAssetStore(assetsDirOrStore)
      : assetsDirOrStore;

  const serve = async (filename: string, isHead: boolean): Promise<Response> => {
    const asset = await assetStore.get(filename);
    if (!asset) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response(isHead ? null : new Uint8Array(asset.bytes), {
      status: 200,
      headers: {
        'Content-Type': asset.mimeType,
        'Content-Length': String(asset.bytes.byteLength),
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  };

  app.get('/oc-assets/:filename', (c) => serve(c.req.param('filename'), false));
  app.on('HEAD', '/oc-assets/:filename', (c) => serve(c.req.param('filename'), true));
}
