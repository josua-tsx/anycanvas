import type { Hono } from 'hono';
import { MAX_BINARY_ASSET_BYTES } from '../shared/types.js';
import { type AssetStore, LocalDiskAssetStore } from './asset-store.js';

export const MAX_IMAGE_ASSET_BYTES = MAX_BINARY_ASSET_BYTES;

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

const GENERIC_DATA_URL_RE = /^data:([^;,]+)?(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Decodes a generic base64 data URL (images, PDFs, fonts, docs) while enforcing
 * a pre-decode byte bound before `Buffer.from` allocates memory.
 */
export function decodeBase64DataUrl(
  dataUrl: unknown,
  options: { maxBytes?: number } = {},
): { mime: string; bytes: Uint8Array } {
  if (typeof dataUrl !== 'string') {
    throw new AssetError('INVALID_ASSET', 'Payload must be a valid base64 data URL');
  }
  const match = GENERIC_DATA_URL_RE.exec(dataUrl.trim());
  if (!match) {
    throw new AssetError('INVALID_ASSET', 'Payload must be a valid base64 data URL');
  }
  const mime = (match[1] ?? 'application/octet-stream').toLowerCase();
  const clean = (match[2] ?? '').replace(/\s+/g, '');
  const maxBytes = options.maxBytes ?? MAX_BINARY_ASSET_BYTES;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const estimatedBytes = Math.floor((clean.length * 3) / 4) - padding;

  if (estimatedBytes <= 0) {
    throw new AssetError('INVALID_ASSET', 'Decoded file payload is empty');
  }
  if (estimatedBytes > maxBytes) {
    throw new AssetError(
      'PAYLOAD_TOO_LARGE',
      `File exceeds ${maxBytes} bytes (estimated ${estimatedBytes} bytes)`,
    );
  }

  const buffer = Buffer.from(clean, 'base64');
  if (buffer.byteLength === 0) {
    throw new AssetError('INVALID_ASSET', 'Decoded file payload is empty');
  }
  if (buffer.byteLength > maxBytes) {
    throw new AssetError(
      'PAYLOAD_TOO_LARGE',
      `File exceeds ${maxBytes} bytes (got ${buffer.byteLength} bytes)`,
    );
  }
  return { mime, bytes: new Uint8Array(buffer) };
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
