import { createHash, createHmac } from 'node:crypto';
import {
  type AssetStore,
  LocalDiskAssetStore,
  MIME_FOR_ASSET_EXT,
  SAFE_ANY_ASSET_FILENAME_RE,
  type StoredAsset,
  type SupportedBinaryExt,
  validateBinaryMagicBytes,
} from './asset-store.js';
import { AssetError } from './assets.js';
import type { S3AssetStoreConfig, ServerRuntimeConfig } from './runtime-config.js';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString();
  // YYYY-MM-DDTHH:MM:SS.sssZ -> YYYYMMDDTHHMMSSZ
  const dateStamp = iso.slice(0, 10).replaceAll('-', '');
  const timeStamp = iso.slice(11, 19).replaceAll(':', '');
  return {
    amzDate: `${dateStamp}T${timeStamp}Z`,
    dateStamp,
  };
}

function encodeRfc3986Path(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) =>
      encodeURIComponent(decodeURIComponent(segment)).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join('/');
}

interface SignS3Params {
  method: string;
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  headers?: Record<string, string>;
  payloadHash: string;
  now?: Date;
}

function signS3Request(params: SignS3Params): Record<string, string> {
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const service = 's3';

  // Build canonical headers (include host from url.host, but do not pass `host` in fetch headers).
  const signingHeaders: Record<string, string> = {
    host: params.url.host,
    'x-amz-content-sha256': params.payloadHash,
    'x-amz-date': amzDate,
  };
  const fetchHeaders: Record<string, string> = {
    'x-amz-content-sha256': params.payloadHash,
    'x-amz-date': amzDate,
  };

  if (params.headers) {
    for (const [key, value] of Object.entries(params.headers)) {
      const lower = key.toLowerCase();
      signingHeaders[lower] = value.trim();
      if (lower !== 'host') {
        fetchHeaders[lower] = value.trim();
      }
    }
  }

  const sortedKeys = Object.keys(signingHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${signingHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalUri = encodeRfc3986Path(params.url.pathname || '/');
  const canonicalQuery = '';
  const canonicalRequest = [
    params.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${params.region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, params.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = hmac(kSigning, stringToSign).toString('hex');

  fetchHeaders.authorization =
    `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetchHeaders;
}

export interface S3AssetStoreOptions {
  publicBaseUrl?: string | null;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * S3/R2-backed AssetStore using AWS Signature V4 over native `fetch` with
 * path-style URLs (`${endpoint}/${bucket}/oc-assets/<key>`), `HEAD` dedupe,
 * immutable cache headers, and `Content-Disposition: attachment` on SVGs.
 */
export class S3AssetStore implements AssetStore {
  private readonly endpoint: string;
  private readonly bucket: string;
  private readonly region: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly publicBaseUrl: string | null;
  private readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: S3AssetStoreConfig, options: S3AssetStoreOptions = {}) {
    this.endpoint = config.endpoint.replace(/\/+$/, '');
    this.bucket = config.bucket;
    this.region = config.region;
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
    const rawPublic = options.publicBaseUrl?.trim() ?? '';
    this.publicBaseUrl = rawPublic.length > 0 ? rawPublic.replace(/\/+$/, '') : null;
    this.retryDelayMs = options.retryDelayMs ?? 250;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getUrl(assetKey: string): string {
    return this.publicBaseUrl
      ? `${this.publicBaseUrl}/oc-assets/${assetKey}`
      : `/oc-assets/${assetKey}`;
  }

  private objectUrl(assetKey: string): URL {
    return new URL(`${this.endpoint}/${encodeURIComponent(this.bucket)}/oc-assets/${assetKey}`);
  }

  private async sendWithRetry(
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE',
    url: URL,
    extraHeaders?: Record<string, string>,
    body?: Uint8Array,
  ): Promise<Response> {
    const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256;
    let lastError: unknown;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0 && this.retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }

      const headers = signS3Request({
        method,
        url,
        region: this.region,
        accessKeyId: this.accessKeyId,
        secretAccessKey: this.secretAccessKey,
        headers: extraHeaders,
        payloadHash,
      });

      try {
        const res = await this.fetchImpl(url, {
          method,
          headers,
          ...(body ? { body: new Uint8Array(body) } : {}),
        });
        if (res.status >= 500 && res.status < 600 && attempt === 0) {
          await res.body?.cancel().catch(() => {});
          continue;
        }
        return res;
      } catch (err) {
        lastError = err;
      }
    }

    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new AssetError('ASSET_STORAGE_ERROR', `S3 ${method} failed: ${reason}`);
  }

  async put(bytes: Uint8Array, mimeType: string, ext: SupportedBinaryExt): Promise<StoredAsset> {
    validateBinaryMagicBytes(bytes, ext);
    const normalizedBytes = new Uint8Array(bytes);
    const hash = sha256Hex(normalizedBytes).slice(0, 24);
    const assetKey = `${hash}.${ext}`;
    const resolvedMime = MIME_FOR_ASSET_EXT[ext] ?? mimeType;
    const url = this.objectUrl(assetKey);

    const headRes = await this.sendWithRetry('HEAD', url);
    if (headRes.status === 200) {
      return {
        assetKey,
        url: this.getUrl(assetKey),
        mimeType: resolvedMime,
        bytes: normalizedBytes.byteLength,
      };
    }
    if (headRes.status !== 404) {
      throw new AssetError('ASSET_STORAGE_ERROR', `S3 HEAD failed with status ${headRes.status}`);
    }

    const putHeaders: Record<string, string> = {
      'content-type': resolvedMime,
      'cache-control': 'public, max-age=31536000, immutable',
    };
    if (ext === 'svg' || resolvedMime === 'image/svg+xml') {
      putHeaders['content-disposition'] = 'attachment';
    }

    const putRes = await this.sendWithRetry('PUT', url, putHeaders, normalizedBytes);
    if (!putRes.ok) {
      throw new AssetError('ASSET_STORAGE_ERROR', `S3 PUT failed with status ${putRes.status}`);
    }

    return {
      assetKey,
      url: this.getUrl(assetKey),
      mimeType: resolvedMime,
      bytes: normalizedBytes.byteLength,
    };
  }

  async get(assetKey: string): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    const match = SAFE_ANY_ASSET_FILENAME_RE.exec(assetKey);
    if (!match) {
      return null;
    }
    const url = this.objectUrl(assetKey);
    const res = await this.sendWithRetry('GET', url);
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new AssetError('ASSET_STORAGE_ERROR', `S3 GET failed with status ${res.status}`);
    }
    const ext = match[1]!.toLowerCase();
    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      bytes,
      mimeType:
        MIME_FOR_ASSET_EXT[ext] ?? res.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  async delete(assetKey: string): Promise<boolean> {
    if (!SAFE_ANY_ASSET_FILENAME_RE.test(assetKey)) {
      return false;
    }
    const url = this.objectUrl(assetKey);
    const res = await this.sendWithRetry('DELETE', url);
    if (res.status === 404) {
      return false;
    }
    if (res.status === 200 || res.status === 204 || res.ok) {
      return true;
    }
    throw new AssetError('ASSET_STORAGE_ERROR', `S3 DELETE failed with status ${res.status}`);
  }
}

export function createDefaultAssetStore(
  config: ServerRuntimeConfig,
  assetsDir: string,
): AssetStore {
  if (config.assetStoreKind === 's3' && config.s3) {
    return new S3AssetStore(config.s3, { publicBaseUrl: config.assetBaseUrl });
  }
  return new LocalDiskAssetStore(assetsDir);
}
