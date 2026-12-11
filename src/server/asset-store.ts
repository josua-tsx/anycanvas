import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_BINARY_ASSET_BYTES } from '../shared/types.js';
import { AssetError } from './assets.js';

export type SupportedBinaryExt =
  | 'png'
  | 'jpg'
  | 'webp'
  | 'gif'
  | 'svg'
  | 'woff2'
  | 'ttf'
  | 'otf'
  | 'pdf';

export interface StoredAsset {
  assetKey: string;
  url: string;
  mimeType: string;
  bytes: number;
}

export interface AssetStore {
  put(bytes: Uint8Array, mimeType: string, ext: SupportedBinaryExt): Promise<StoredAsset>;
  get(assetKey: string): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
  delete(assetKey: string): Promise<boolean>;
  getUrl(assetKey: string): string;
  getFilePath?(assetKey: string): string | undefined;
}

export const SAFE_ANY_ASSET_FILENAME_RE =
  /^[a-f0-9]{16,64}\.(png|jpe?g|webp|gif|svg|woff2|ttf|otf|pdf)$/i;

export const MIME_FOR_ASSET_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  pdf: 'application/pdf',
};

function hasPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.byteLength < prefix.length) {
    return false;
  }
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) {
      return false;
    }
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.byteLength < offset + text.length) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/**
 * Verifies file magic bytes for supported image, font, and PDF binaries rather
 * than trusting caller-supplied MIME strings alone (AC-3, AC-4, AC-6).
 */
export function validateBinaryMagicBytes(bytes: Uint8Array, ext: SupportedBinaryExt): void {
  if (bytes.byteLength === 0) {
    throw new AssetError('INVALID_ASSET', 'Binary payload is empty');
  }
  if (bytes.byteLength > MAX_BINARY_ASSET_BYTES) {
    throw new AssetError(
      'PAYLOAD_TOO_LARGE',
      `Asset exceeds ${MAX_BINARY_ASSET_BYTES} bytes (got ${bytes.byteLength} bytes)`,
    );
  }

  switch (ext) {
    case 'png':
      if (!hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        throw new AssetError('INVALID_ASSET', 'Invalid PNG file signature');
      }
      return;
    case 'jpg':
      if (!hasPrefix(bytes, [0xff, 0xd8, 0xff])) {
        throw new AssetError('INVALID_ASSET', 'Invalid JPEG file signature');
      }
      return;
    case 'webp':
      if (!asciiAt(bytes, 0, 'RIFF') || !asciiAt(bytes, 8, 'WEBP')) {
        throw new AssetError('INVALID_ASSET', 'Invalid WebP file signature');
      }
      return;
    case 'gif':
      if (!asciiAt(bytes, 0, 'GIF87a') && !asciiAt(bytes, 0, 'GIF89a')) {
        throw new AssetError('INVALID_ASSET', 'Invalid GIF file signature');
      }
      return;
    case 'svg': {
      const head = Buffer.from(bytes.subarray(0, Math.min(bytes.byteLength, 512))).toString('utf8');
      if (!/<svg[\s>]/i.test(head)) {
        throw new AssetError('INVALID_ASSET', 'Invalid SVG file signature');
      }
      return;
    }
    case 'woff2':
      if (!asciiAt(bytes, 0, 'wOF2')) {
        throw new AssetError('INVALID_ASSET', 'Invalid WOFF2 font signature');
      }
      return;
    case 'ttf':
      if (
        !hasPrefix(bytes, [0x00, 0x01, 0x00, 0x00]) &&
        !asciiAt(bytes, 0, 'true') &&
        !asciiAt(bytes, 0, 'typ1')
      ) {
        throw new AssetError('INVALID_ASSET', 'Invalid TTF font signature');
      }
      return;
    case 'otf':
      if (!asciiAt(bytes, 0, 'OTTO')) {
        throw new AssetError('INVALID_ASSET', 'Invalid OTF font signature');
      }
      return;
    case 'pdf': {
      // Allow optional leading whitespace before %PDF-
      const head = Buffer.from(bytes.subarray(0, Math.min(bytes.byteLength, 32))).toString(
        'latin1',
      );
      if (!/^\s*%PDF-/.test(head)) {
        throw new AssetError('INVALID_ASSET', 'Invalid PDF file signature');
      }
      return;
    }
  }
}

export function computeAssetKey(bytes: Uint8Array, ext: SupportedBinaryExt): string {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
  return `${hash}.${ext}`;
}

export class LocalDiskAssetStore implements AssetStore {
  constructor(readonly assetsDir: string) {}

  async put(bytes: Uint8Array, mimeType: string, ext: SupportedBinaryExt): Promise<StoredAsset> {
    validateBinaryMagicBytes(bytes, ext);
    const assetKey = computeAssetKey(bytes, ext);
    const filePath = join(this.assetsDir, assetKey);
    mkdirSync(this.assetsDir, { recursive: true });
    if (!existsSync(filePath)) {
      writeFileSync(filePath, bytes);
    }
    return {
      assetKey,
      url: this.getUrl(assetKey),
      mimeType: MIME_FOR_ASSET_EXT[ext] ?? mimeType,
      bytes: bytes.byteLength,
    };
  }

  async get(assetKey: string): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    const match = SAFE_ANY_ASSET_FILENAME_RE.exec(assetKey);
    if (!match) {
      return null;
    }
    const fullPath = join(this.assetsDir, assetKey);
    if (!existsSync(fullPath)) {
      return null;
    }
    const ext = match[1]!.toLowerCase();
    return {
      bytes: new Uint8Array(readFileSync(fullPath)),
      mimeType: MIME_FOR_ASSET_EXT[ext] ?? 'application/octet-stream',
    };
  }

  async delete(assetKey: string): Promise<boolean> {
    if (!SAFE_ANY_ASSET_FILENAME_RE.test(assetKey)) {
      return false;
    }
    const fullPath = join(this.assetsDir, assetKey);
    try {
      unlinkSync(fullPath);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw err;
    }
  }

  getUrl(assetKey: string): string {
    return `/oc-assets/${assetKey}`;
  }

  getFilePath(assetKey: string): string | undefined {
    return SAFE_ANY_ASSET_FILENAME_RE.test(assetKey) ? join(this.assetsDir, assetKey) : undefined;
  }
}
