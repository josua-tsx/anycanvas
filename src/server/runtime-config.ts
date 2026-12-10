import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  type PublicRuntimeConfig,
  type RuntimeCapabilities,
  type RuntimeMode,
} from '../shared/types.js';

export class ConfigError extends Error {
  readonly code = 'CONFIG_ERROR' as const;

  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type AssetStoreKind = 'local' | 's3';

export interface S3AssetStoreConfig {
  readonly endpoint: string;
  readonly bucket: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export interface ServerRuntimeConfig {
  readonly mode: RuntimeMode;
  readonly host: string;
  readonly port: number;
  readonly dbPath: string;
  readonly publicOrigin: string | null;
  readonly allowedHosts: ReadonlySet<string>;
  readonly allowedOrigins: ReadonlySet<string>;
  readonly assetStoreKind: AssetStoreKind;
  readonly assetBaseUrl: string | null;
  readonly capabilities: RuntimeCapabilities;
  readonly s3?: S3AssetStoreConfig;
}

export interface ParseRuntimeConfigOptions {
  mode?: RuntimeMode;
  host?: string;
  port?: number;
  dbPath?: string;
  publicUrl?: string;
  trustedOrigins?: string[];
  assetStoreKind?: AssetStoreKind;
  assetPublicUrl?: string;
}

export const LOCAL_CAPABILITIES: RuntimeCapabilities = Object.freeze({
  localFs: true,
  chromiumVision: true,
  liveLocalhostSnapshot: true,
  cloudCsp: false,
});

export const CLOUD_CAPABILITIES: RuntimeCapabilities = Object.freeze({
  localFs: false,
  chromiumVision: false,
  liveLocalhostSnapshot: false,
  cloudCsp: true,
});

function parseStrictOrigin(raw: string, envName: string): URL {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ConfigError(`${envName} must not be empty.`);
  }
  if (trimmed.includes('*')) {
    throw new ConfigError(`${envName} must not contain wildcard characters ("*"): "${raw}".`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConfigError(`${envName} must be a valid http(s) origin URL: "${raw}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError(`${envName} must use http: or https: protocol: "${raw}".`);
  }
  if (parsed.username || parsed.password) {
    throw new ConfigError(`${envName} must not include credentials: "${raw}".`);
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new ConfigError(
      `${envName} must be an origin without path, query, or fragment: "${raw}".`,
    );
  }
  return parsed;
}

function parseS3Endpoint(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ConfigError('OPEN_CANVAS_S3_ENDPOINT must not be empty.');
  }
  if (trimmed.includes('*')) {
    throw new ConfigError(
      `OPEN_CANVAS_S3_ENDPOINT must not contain wildcard characters: "${raw}".`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConfigError(`OPEN_CANVAS_S3_ENDPOINT must be a valid http(s) URL: "${raw}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError(`OPEN_CANVAS_S3_ENDPOINT must use http: or https: protocol: "${raw}".`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ConfigError(
      `OPEN_CANVAS_S3_ENDPOINT must not include credentials, query, or fragment: "${raw}".`,
    );
  }
  return trimmed.replace(/\/+$/, '');
}

function parseRuntimePort(explicitPort?: number, envPort?: string): number {
  if (explicitPort !== undefined) {
    if (!Number.isInteger(explicitPort) || explicitPort < 0 || explicitPort > 65535) {
      throw new ConfigError(
        `Invalid port: ${explicitPort}. Expected an integer between 0 and 65535.`,
      );
    }
    return explicitPort;
  }
  if (envPort !== undefined && envPort.trim().length > 0) {
    const trimmed = envPort.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new ConfigError(`Invalid PORT environment variable: "${envPort}".`);
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
      throw new ConfigError(`Invalid PORT environment variable: "${envPort}" (out of range).`);
    }
    return parsed;
  }
  return DEFAULT_PORT;
}

function parseRuntimeMode(overrideMode?: RuntimeMode, envMode?: string): RuntimeMode {
  if (overrideMode !== undefined) {
    if (overrideMode !== 'local' && overrideMode !== 'cloud') {
      throw new ConfigError(
        `Invalid OPEN_CANVAS_MODE: "${String(overrideMode)}". Expected "local" or "cloud".`,
      );
    }
    return overrideMode;
  }
  const normalized = envMode?.trim().toLowerCase() ?? '';
  if (normalized === '' || normalized === 'local') {
    return 'local';
  }
  if (normalized === 'cloud') {
    return 'cloud';
  }
  throw new ConfigError(`Invalid OPEN_CANVAS_MODE: "${envMode}". Expected "local" or "cloud".`);
}

function parseAssetStoreKind(overrideKind?: AssetStoreKind, envKind?: string): AssetStoreKind {
  if (overrideKind !== undefined) {
    if (overrideKind !== 'local' && overrideKind !== 's3') {
      throw new ConfigError(
        `Invalid OPEN_CANVAS_ASSET_STORE: "${String(overrideKind)}". Expected "local" or "s3".`,
      );
    }
    return overrideKind;
  }
  const normalized = envKind?.trim().toLowerCase() ?? '';
  if (normalized === '' || normalized === 'local') {
    return 'local';
  }
  if (normalized === 's3') {
    return 's3';
  }
  throw new ConfigError(`Invalid OPEN_CANVAS_ASSET_STORE: "${envKind}". Expected "local" or "s3".`);
}

function parseS3Config(env: NodeJS.ProcessEnv): S3AssetStoreConfig {
  const rawEndpoint = env.OPEN_CANVAS_S3_ENDPOINT?.trim() ?? '';
  if (!rawEndpoint) {
    throw new ConfigError('OPEN_CANVAS_S3_ENDPOINT is required when OPEN_CANVAS_ASSET_STORE=s3.');
  }
  const endpoint = parseS3Endpoint(rawEndpoint);

  const bucket = env.OPEN_CANVAS_S3_BUCKET?.trim() ?? '';
  if (!bucket || /\s|\//.test(bucket)) {
    throw new ConfigError(
      'OPEN_CANVAS_S3_BUCKET is required and must not contain whitespace or "/".',
    );
  }

  const region = env.OPEN_CANVAS_S3_REGION?.trim() || 'auto';

  const accessKeyId = env.OPEN_CANVAS_S3_ACCESS_KEY_ID?.trim() ?? '';
  if (!accessKeyId) {
    throw new ConfigError(
      'OPEN_CANVAS_S3_ACCESS_KEY_ID is required when OPEN_CANVAS_ASSET_STORE=s3.',
    );
  }

  const secretAccessKey = env.OPEN_CANVAS_S3_SECRET_ACCESS_KEY?.trim() ?? '';
  if (!secretAccessKey) {
    throw new ConfigError(
      'OPEN_CANVAS_S3_SECRET_ACCESS_KEY is required when OPEN_CANVAS_ASSET_STORE=s3.',
    );
  }

  return Object.freeze({
    endpoint,
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
  });
}

/**
 * Parses and validates server runtime configuration from environment variables and explicit overrides.
 * Throws `ConfigError` before binding any socket when cloud or S3 settings are invalid.
 */
export function parseRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: ParseRuntimeConfigOptions = {},
): ServerRuntimeConfig {
  const mode = parseRuntimeMode(overrides.mode, env.OPEN_CANVAS_MODE);
  const host =
    overrides.host ?? (env.HOST?.trim() || (mode === 'cloud' ? '0.0.0.0' : DEFAULT_HOST));
  const port = parseRuntimePort(overrides.port, env.PORT);
  const dbPath =
    overrides.dbPath ??
    (env.OPEN_CANVAS_DB_PATH?.trim() || join(homedir(), '.open-canvas', 'canvas.db'));

  const rawPublicUrl = overrides.publicUrl ?? env.OPEN_CANVAS_PUBLIC_URL?.trim() ?? '';
  let parsedPublicUrl: URL | null = null;
  if (mode === 'cloud') {
    if (!rawPublicUrl) {
      throw new ConfigError('OPEN_CANVAS_PUBLIC_URL is required when OPEN_CANVAS_MODE=cloud.');
    }
    parsedPublicUrl = parseStrictOrigin(rawPublicUrl, 'OPEN_CANVAS_PUBLIC_URL');
  } else if (rawPublicUrl.length > 0) {
    parsedPublicUrl = parseStrictOrigin(rawPublicUrl, 'OPEN_CANVAS_PUBLIC_URL');
  }

  const allowedHosts = new Set<string>();
  const allowedOrigins = new Set<string>();

  if (parsedPublicUrl) {
    allowedHosts.add(parsedPublicUrl.host.toLowerCase());
    allowedOrigins.add(parsedPublicUrl.origin);
  }

  const trustedEntries =
    overrides.trustedOrigins ??
    (env.OPEN_CANVAS_TRUSTED_ORIGINS
      ? env.OPEN_CANVAS_TRUSTED_ORIGINS.split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      : []);

  for (const entry of trustedEntries) {
    const parsed = parseStrictOrigin(entry, 'OPEN_CANVAS_TRUSTED_ORIGINS');
    allowedHosts.add(parsed.host.toLowerCase());
    allowedOrigins.add(parsed.origin);
  }

  const assetStoreKind = parseAssetStoreKind(overrides.assetStoreKind, env.OPEN_CANVAS_ASSET_STORE);

  const rawAssetPublicUrl =
    overrides.assetPublicUrl ?? env.OPEN_CANVAS_ASSET_PUBLIC_URL?.trim() ?? '';
  const assetBaseUrl =
    rawAssetPublicUrl.length > 0
      ? parseStrictOrigin(rawAssetPublicUrl, 'OPEN_CANVAS_ASSET_PUBLIC_URL').origin
      : null;

  const s3 = assetStoreKind === 's3' ? parseS3Config(env) : undefined;
  const capabilities = mode === 'cloud' ? CLOUD_CAPABILITIES : LOCAL_CAPABILITIES;

  return Object.freeze({
    mode,
    host,
    port,
    dbPath,
    publicOrigin: parsedPublicUrl ? parsedPublicUrl.origin : null,
    allowedHosts,
    allowedOrigins,
    assetStoreKind,
    assetBaseUrl,
    capabilities,
    ...(s3 ? { s3 } : {}),
  });
}

export function createDefaultLocalRuntimeConfig(
  overrides: ParseRuntimeConfigOptions = {},
): ServerRuntimeConfig {
  return parseRuntimeConfig({}, { mode: 'local', ...overrides });
}

export function toPublicRuntimeConfig(config: ServerRuntimeConfig): PublicRuntimeConfig {
  return {
    mode: config.mode,
    assetBaseUrl: config.assetBaseUrl,
    capabilities: { ...config.capabilities },
  };
}

export type RuntimeCapabilityKey = keyof RuntimeCapabilities;

export class CapabilityDisabledError extends Error {
  readonly code = 'CLOUD_CAPABILITY_DISABLED' as const;
  readonly status = 403 as const;
  readonly capability: RuntimeCapabilityKey;

  constructor(capability: RuntimeCapabilityKey, message: string) {
    super(message);
    this.name = 'CapabilityDisabledError';
    this.capability = capability;
  }
}

export function assertCapability(
  config: ServerRuntimeConfig,
  capability: RuntimeCapabilityKey,
  operation?: string,
): void {
  if (!config.capabilities[capability]) {
    const label = operation ?? capability;
    throw new CapabilityDisabledError(
      capability,
      `${label} is disabled in ${config.mode} mode (${capability} capability is unavailable).`,
    );
  }
}
