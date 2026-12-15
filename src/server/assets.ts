import type { Hono } from 'hono';
import { MAX_BINARY_ASSET_BYTES } from '../shared/types.js';
import {
  type AssetStore,
  LocalDiskAssetStore,
  type SupportedBinaryExt,
  validateBinaryMagicBytes,
} from './asset-store.js';

export const MAX_IMAGE_ASSET_BYTES = MAX_BINARY_ASSET_BYTES;

export type AssetErrorCode =
  | 'INVALID_ASSET'
  | 'CORRUPT_IMAGE'
  | 'PAYLOAD_TOO_LARGE'
  | 'ASSET_STORAGE_ERROR';

export class AssetError extends Error {
  readonly code: AssetErrorCode;
  readonly status: number;

  constructor(code: AssetErrorCode, message: string) {
    super(message);
    this.name = 'AssetError';
    this.code = code;
    this.status = code === 'PAYLOAD_TOO_LARGE' ? 413 : code === 'ASSET_STORAGE_ERROR' ? 502 : 400;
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

const IMAGE_EXT_FOR_MIME: Record<string, SupportedBinaryExt> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

const SVG_TEXT_DATA_URL_RE = /^data:image\/svg\+xml(?:;(?:charset=[^;,]+|utf8))?,(.*)$/is;

/**
 * Decodes an embedded `data:image/*` URI (base64 raster/SVG or URL-encoded/UTF-8 SVG)
 * and validates its binary magic bytes / SVG signature.
 */
export function decodeImageDataUrl(
  dataUrl: string,
  options: { maxBytes?: number } = {},
): { mime: string; ext: SupportedBinaryExt; bytes: Uint8Array } {
  const maxBytes = options.maxBytes ?? MAX_BINARY_ASSET_BYTES;
  const trimmed = dataUrl.trim();
  if (GENERIC_DATA_URL_RE.test(trimmed)) {
    const { mime, bytes } = decodeBase64DataUrl(trimmed, { maxBytes });
    const ext = IMAGE_EXT_FOR_MIME[mime];
    if (!ext) {
      throw new AssetError('INVALID_ASSET', `Unsupported image MIME type: ${mime}`);
    }
    validateBinaryMagicBytes(bytes, ext);
    return { mime: ext === 'jpg' ? 'image/jpeg' : mime, ext, bytes };
  }

  const svgMatch = SVG_TEXT_DATA_URL_RE.exec(trimmed);
  if (!svgMatch) {
    throw new AssetError('INVALID_ASSET', 'Unsupported or malformed data:image URI');
  }
  const rawPayload = svgMatch[1] ?? '';
  if (Buffer.byteLength(rawPayload, 'utf8') > maxBytes * 3) {
    throw new AssetError('PAYLOAD_TOO_LARGE', `SVG data URI exceeds ${maxBytes} bytes`);
  }
  let decoded = rawPayload;
  try {
    decoded = decodeURIComponent(rawPayload);
  } catch {
    decoded = rawPayload;
  }
  const bytes = new TextEncoder().encode(decoded);
  if (bytes.byteLength > maxBytes) {
    throw new AssetError('PAYLOAD_TOO_LARGE', `SVG data URI exceeds ${maxBytes} bytes`);
  }
  validateBinaryMagicBytes(bytes, 'svg');
  return { mime: 'image/svg+xml', ext: 'svg', bytes };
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
    let asset: { bytes: Uint8Array; mimeType: string } | null;
    try {
      asset = await assetStore.get(filename);
    } catch (err) {
      if (err instanceof AssetError) {
        return new Response(err.message, { status: err.status });
      }
      throw err;
    }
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
        ...(asset.mimeType === 'image/svg+xml'
          ? { 'Content-Security-Policy': "default-src 'none'; sandbox" }
          : {}),
      },
    });
  };

  app.get('/oc-assets/:filename', (c) => serve(c.req.param('filename'), false));
  app.on('HEAD', '/oc-assets/:filename', (c) => serve(c.req.param('filename'), true));
}
