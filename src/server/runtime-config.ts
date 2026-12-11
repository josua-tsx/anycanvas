import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  type OAuthProvider,
  type PublicRuntimeConfig,
  type RuntimeCapabilities,
  type RuntimeMode,
} from '../shared/types.js';

export const DEFAULT_MAX_BOARDS_PER_WORKSPACE = 20;
export const DEFAULT_MAX_ARTBOARDS_PER_BOARD = 50;
export const DEFAULT_MAX_ASSET_BYTES_PER_WORKSPACE = 209_715_200; // 200 MiB
export const DEFAULT_MAX_PATS_PER_USER = 20;
export const DEFAULT_RATE_LIMIT_AUTH_PER_MIN = 20;
export const DEFAULT_RATE_LIMIT_WRITES_PER_MIN = 120;
export const DEFAULT_GUEST_TTL_HOURS = 24;
export const DEFAULT_GUEST_MAX_BOARDS = 1;
export const DEFAULT_GUEST_MAX_ARTBOARDS = 8;
export const DEFAULT_GUEST_MAX_PATS = 1;
export const DEFAULT_GUEST_WRITES_PER_MIN = 60;
export const DEFAULT_GUEST_CREATES_PER_IP_PER_HOUR = 5;

export interface OAuthProviderCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface OAuthRuntimeConfig {
  readonly providers: readonly OAuthProvider[];
  readonly github?: OAuthProviderCredentials;
  readonly google?: OAuthProviderCredentials;
  readonly allowedEmails: ReadonlySet<string> | null;
}

export interface CloudQuotasConfig {
  readonly maxBoardsPerWorkspace: number;
  readonly maxArtboardsPerBoard: number;
  readonly maxAssetBytesPerWorkspace: number;
  readonly maxPatsPerUser: number;
}

export interface CloudRateLimitsConfig {
  readonly authPerMin: number;
  readonly writesPerMin: number;
}

export interface GuestRuntimeConfig {
  readonly enabled: boolean;
  readonly ttlHours: number;
  readonly maxBoards: number;
  readonly maxArtboards: number;
  readonly maxPats: number;
  readonly writesPerMin: number;
  readonly createsPerIpPerHour: number;
}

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
  readonly oauth: OAuthRuntimeConfig;
  readonly quotas: CloudQuotasConfig;
  readonly rateLimits: CloudRateLimitsConfig;
  readonly guest: GuestRuntimeConfig;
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

function parsePositiveIntegerEnv(
  rawValue: string | undefined,
  envName: string,
  defaultValue: number,
): number {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return defaultValue;
  }
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ConfigError(`${envName} must be a positive integer: "${rawValue}".`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new ConfigError(`${envName} must be a positive integer: "${rawValue}".`);
  }
  return parsed;
}

function parseOptionalBooleanEnv(
  rawValue: string | undefined,
  envName: string,
): boolean | undefined {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return undefined;
  }
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new ConfigError(`${envName} must be "true" or "false": "${rawValue}".`);
}

function parseOAuthProviderPair(
  clientIdRaw: string | undefined,
  clientSecretRaw: string | undefined,
  prefix: 'OPEN_CANVAS_GITHUB' | 'OPEN_CANVAS_GOOGLE',
): OAuthProviderCredentials | undefined {
  const clientId = clientIdRaw?.trim() ?? '';
  const clientSecret = clientSecretRaw?.trim() ?? '';
  if (!clientId && !clientSecret) {
    return undefined;
  }
  if (!clientId) {
    throw new ConfigError(`${prefix}_CLIENT_ID is required when ${prefix}_CLIENT_SECRET is set.`);
  }
  if (!clientSecret) {
    throw new ConfigError(`${prefix}_CLIENT_SECRET is required when ${prefix}_CLIENT_ID is set.`);
  }
  return Object.freeze({ clientId, clientSecret });
}

function parseAllowedEmails(rawValue: string | undefined): ReadonlySet<string> | null {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return null;
  }
  const entries = rawValue
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) {
    throw new ConfigError('OPEN_CANVAS_ALLOWED_EMAILS must contain at least one email when set.');
  }
  return new Set(entries);
}

function parseOAuthConfig(env: NodeJS.ProcessEnv, mode: RuntimeMode): OAuthRuntimeConfig {
  const github = parseOAuthProviderPair(
    env.OPEN_CANVAS_GITHUB_CLIENT_ID,
    env.OPEN_CANVAS_GITHUB_CLIENT_SECRET,
    'OPEN_CANVAS_GITHUB',
  );
  const google = parseOAuthProviderPair(
    env.OPEN_CANVAS_GOOGLE_CLIENT_ID,
    env.OPEN_CANVAS_GOOGLE_CLIENT_SECRET,
    'OPEN_CANVAS_GOOGLE',
  );
  const providers: OAuthProvider[] = [];
  if (github) {
    providers.push('github');
  }
  if (google) {
    providers.push('google');
  }
  if (mode === 'cloud' && providers.length === 0) {
    throw new ConfigError(
      'At least one OAuth provider (OPEN_CANVAS_GITHUB_CLIENT_ID/SECRET or OPEN_CANVAS_GOOGLE_CLIENT_ID/SECRET) is required when OPEN_CANVAS_MODE=cloud.',
    );
  }
  const allowedEmails = parseAllowedEmails(env.OPEN_CANVAS_ALLOWED_EMAILS);
  return Object.freeze({
    providers: Object.freeze(providers),
    ...(github ? { github } : {}),
    ...(google ? { google } : {}),
    allowedEmails,
  });
}

function parseCloudQuotas(env: NodeJS.ProcessEnv): CloudQuotasConfig {
  return Object.freeze({
    maxBoardsPerWorkspace: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_MAX_BOARDS_PER_WORKSPACE,
      'OPEN_CANVAS_MAX_BOARDS_PER_WORKSPACE',
      DEFAULT_MAX_BOARDS_PER_WORKSPACE,
    ),
    maxArtboardsPerBoard: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_MAX_ARTBOARDS_PER_BOARD,
      'OPEN_CANVAS_MAX_ARTBOARDS_PER_BOARD',
      DEFAULT_MAX_ARTBOARDS_PER_BOARD,
    ),
    maxAssetBytesPerWorkspace: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_MAX_ASSET_BYTES_PER_WORKSPACE,
      'OPEN_CANVAS_MAX_ASSET_BYTES_PER_WORKSPACE',
      DEFAULT_MAX_ASSET_BYTES_PER_WORKSPACE,
    ),
    maxPatsPerUser: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_MAX_PATS_PER_USER,
      'OPEN_CANVAS_MAX_PATS_PER_USER',
      DEFAULT_MAX_PATS_PER_USER,
    ),
  });
}

function parseCloudRateLimits(env: NodeJS.ProcessEnv): CloudRateLimitsConfig {
  return Object.freeze({
    authPerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_RATE_LIMIT_AUTH_PER_MIN,
      'OPEN_CANVAS_RATE_LIMIT_AUTH_PER_MIN',
      DEFAULT_RATE_LIMIT_AUTH_PER_MIN,
    ),
    writesPerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_RATE_LIMIT_WRITES_PER_MIN,
      'OPEN_CANVAS_RATE_LIMIT_WRITES_PER_MIN',
      DEFAULT_RATE_LIMIT_WRITES_PER_MIN,
    ),
  });
}

function parseGuestConfig(
  env: NodeJS.ProcessEnv,
  mode: RuntimeMode,
  oauth: OAuthRuntimeConfig,
): GuestRuntimeConfig {
  const explicitEnabled = parseOptionalBooleanEnv(
    env.OPEN_CANVAS_GUEST_ENABLED,
    'OPEN_CANVAS_GUEST_ENABLED',
  );
  const enabled = mode === 'cloud' ? (explicitEnabled ?? oauth.allowedEmails === null) : false;

  return Object.freeze({
    enabled,
    ttlHours: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_TTL_HOURS,
      'OPEN_CANVAS_GUEST_TTL_HOURS',
      DEFAULT_GUEST_TTL_HOURS,
    ),
    maxBoards: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_MAX_BOARDS,
      'OPEN_CANVAS_GUEST_MAX_BOARDS',
      DEFAULT_GUEST_MAX_BOARDS,
    ),
    maxArtboards: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_MAX_ARTBOARDS,
      'OPEN_CANVAS_GUEST_MAX_ARTBOARDS',
      DEFAULT_GUEST_MAX_ARTBOARDS,
    ),
    maxPats: DEFAULT_GUEST_MAX_PATS,
    writesPerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_WRITES_PER_MIN,
      'OPEN_CANVAS_GUEST_WRITES_PER_MIN',
      DEFAULT_GUEST_WRITES_PER_MIN,
    ),
    createsPerIpPerHour: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR,
      'OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR',
      DEFAULT_GUEST_CREATES_PER_IP_PER_HOUR,
    ),
  });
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
  const oauth = parseOAuthConfig(env, mode);
  const quotas = parseCloudQuotas(env);
  const rateLimits = parseCloudRateLimits(env);
  const guest = parseGuestConfig(env, mode, oauth);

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
    oauth,
    quotas,
    rateLimits,
    guest,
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
    auth: {
      required: config.mode === 'cloud',
      providers: config.mode === 'cloud' ? [...config.oauth.providers] : [],
      guestEnabled: config.mode === 'cloud' && config.guest.enabled,
    },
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
