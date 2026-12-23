import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  type GuestMode,
  type OAuthProvider,
  type PublicRuntimeConfig,
  type RuntimeCapabilities,
  type RuntimeMode,
} from '../shared/types.js';
import { hasControlCharacter } from './header-safety.js';

export const DEFAULT_MAX_BOARDS_PER_WORKSPACE = 5;
export const DEFAULT_MAX_ARTBOARDS_PER_BOARD = 30;
export const DEFAULT_MAX_ASSET_BYTES_PER_WORKSPACE = 157_286_400; // 150 MiB
export const DEFAULT_MAYA_QR_URL = '/brand/maya-qr.png';
export const DEFAULT_MAX_PATS_PER_USER = 3;
export const DEFAULT_RATE_LIMIT_AUTH_PER_MIN = 20;
export const DEFAULT_RATE_LIMIT_WRITES_PER_MIN = 120;

export const DEFAULT_PRO_MAX_BOARDS = 100;
export const DEFAULT_PRO_MAX_ARTBOARDS = 100;
export const DEFAULT_PRO_MAX_ASSET_BYTES = 5_368_709_120; // 5 GiB
export const DEFAULT_PRO_MAX_PATS = 20;
export const DEFAULT_PRO_WRITES_PER_MIN = 240;

export const DEFAULT_ASSET_GC_INTERVAL_MS = 15 * 60_000;
export const DEFAULT_ASSET_ORPHAN_GRACE_MS = 15 * 60_000;
export const DEFAULT_SHARE_COMMENT_RATE_PER_IP_PER_MIN = 20;
export const DEFAULT_SHARE_COMMENT_RATE_PER_SHARE_PER_MIN = 60;
export const DEFAULT_SHARE_MAX_OPEN_COMMENTS_PER_BOARD = 200;

export const DEFAULT_GUEST_TTL_HOURS = 24;
export const DEFAULT_GUEST_MAX_BOARDS = 1;
export const DEFAULT_GUEST_MAX_ARTBOARDS = 8;
export const DEFAULT_GUEST_MAX_ASSET_BYTES = 0;
export const DEFAULT_GUEST_MAX_PATS = 1;
export const DEFAULT_GUEST_WRITES_PER_MIN = 60;
export const DEFAULT_GUEST_CREATES_PER_IP_PER_HOUR = 5;

export const DEFAULT_OPEN_GUEST_MAX_BOARDS = 20;
export const DEFAULT_OPEN_GUEST_MAX_ARTBOARDS = 40;
export const DEFAULT_OPEN_GUEST_MAX_ASSET_BYTES = 52_428_800; // 50 MiB
export const DEFAULT_OPEN_GUEST_MAX_PATS = 3;
export const DEFAULT_OPEN_GUEST_WRITES_PER_MIN = 240;
export const DEFAULT_MAX_TEAMS_PER_OWNER = 5;
export const DEFAULT_MAX_TEAM_MEMBERS = 25;
export const DEFAULT_INVITE_TTL_DAYS = 7;
export const DEFAULT_EMAIL_INVITES_PER_HOUR = 10;
export const DEFAULT_RESEND_API_URL = 'https://api.resend.com/emails';
export const DEFAULT_RESEND_TIMEOUT_MS = 10_000;
export const DEFAULT_VISION_RATE_LIMIT_PER_MIN = 30;
export const DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN = 60;
export const DEFAULT_VISION_TIMEOUT_MS = 20_000;
export const DEFAULT_TAILWIND_WORKERS = 2;
export const MAX_TAILWIND_WORKERS = 8;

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

export interface ProQuotasConfig extends CloudQuotasConfig {
  readonly writesPerMin: number;
}

export interface CloudPlansConfig {
  readonly proEmails: ReadonlySet<string>;
  readonly proUpgradeUrl: string | null;
  readonly mayaQrUrl: string;
}

export interface AssetGcRuntimeConfig {
  readonly intervalMs: number;
  readonly orphanGraceMs: number;
}

export interface SharesRuntimeConfig {
  readonly commentRatePerIpPerMin: number;
  readonly commentRatePerSharePerMin: number;
  readonly maxOpenCommentsPerBoard: number;
}

export interface CloudRateLimitsConfig {
  readonly authPerMin: number;
  readonly writesPerMin: number;
}

export type GuestPatCountMode = 'lifetime' | 'active';

export interface GuestRuntimeConfig {
  readonly enabled: boolean;
  readonly mode: GuestMode;
  readonly ttlHours: number | null;
  readonly maxBoards: number;
  readonly maxArtboards: number;
  readonly maxAssetBytes: number;
  readonly maxPats: number;
  readonly patCountMode: GuestPatCountMode;
  readonly writesPerMin: number;
  readonly createsPerIpPerHour: number;
}

export interface TeamRuntimeConfig {
  readonly maxTeamsPerOwner: number;
  readonly maxMembersPerTeam: number;
  readonly inviteTtlDays: number;
  readonly emailInvitesPerWorkspacePerHour: number;
}

export interface EmailRuntimeConfig {
  readonly resendApiKey: string;
  readonly from: string;
  readonly endpointUrl: string;
  readonly timeoutMs: number;
}

export interface VisionRuntimeConfig {
  readonly url: string;
  readonly token: string;
  readonly rateLimitPerMin: number;
  readonly thumbnailRateLimitPerMin: number;
  readonly timeoutMs: number;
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
  readonly proQuotas: ProQuotasConfig;
  readonly plans: CloudPlansConfig;
  readonly assetGc: AssetGcRuntimeConfig;
  readonly shares: SharesRuntimeConfig;
  readonly rateLimits: CloudRateLimitsConfig;
  readonly guest: GuestRuntimeConfig;
  readonly teams: TeamRuntimeConfig;
  readonly email: EmailRuntimeConfig | null;
  readonly vision: VisionRuntimeConfig | null;
  readonly supportEmail: string | null;
  readonly adminEmails: ReadonlySet<string>;
  readonly tailwindWorkers: number;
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

function parseNonNegativeIntegerEnv(
  rawValue: string | undefined,
  envName: string,
  defaultValue: number,
): number {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return defaultValue;
  }
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ConfigError(`${envName} must be a non-negative integer: "${rawValue}".`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new ConfigError(`${envName} must be a non-negative integer: "${rawValue}".`);
  }
  return parsed;
}

function parseOptionalPositiveIntegerEnv(
  rawValue: string | undefined,
  envName: string,
): number | undefined {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return undefined;
  }
  return parsePositiveIntegerEnv(rawValue, envName, 1);
}

function parseGuestMode(rawValue: string | undefined): GuestMode {
  const normalized = rawValue?.trim().toLowerCase() ?? '';
  if (normalized === '' || normalized === 'standard') {
    return 'standard';
  }
  if (normalized === 'open') {
    return 'open';
  }
  throw new ConfigError(
    `Invalid OPEN_CANVAS_GUEST_MODE: "${rawValue}". Expected "standard" or "open".`,
  );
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

function parseProQuotas(env: NodeJS.ProcessEnv): ProQuotasConfig {
  return Object.freeze({
    maxBoardsPerWorkspace: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_PRO_MAX_BOARDS,
      'OPEN_CANVAS_PRO_MAX_BOARDS',
      DEFAULT_PRO_MAX_BOARDS,
    ),
    maxArtboardsPerBoard: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_PRO_MAX_ARTBOARDS,
      'OPEN_CANVAS_PRO_MAX_ARTBOARDS',
      DEFAULT_PRO_MAX_ARTBOARDS,
    ),
    maxAssetBytesPerWorkspace: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_PRO_MAX_ASSET_BYTES,
      'OPEN_CANVAS_PRO_MAX_ASSET_BYTES',
      DEFAULT_PRO_MAX_ASSET_BYTES,
    ),
    maxPatsPerUser: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_PRO_MAX_PATS,
      'OPEN_CANVAS_PRO_MAX_PATS',
      DEFAULT_PRO_MAX_PATS,
    ),
    writesPerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_PRO_WRITES_PER_MIN,
      'OPEN_CANVAS_PRO_WRITES_PER_MIN',
      DEFAULT_PRO_WRITES_PER_MIN,
    ),
  });
}

function parseOptionalHttpUrl(raw: string | undefined, envName: string): string | null {
  if (raw === undefined || raw.trim().length === 0) {
    return null;
  }
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConfigError(`${envName} must be a valid http(s) URL: "${raw}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError(`${envName} must use http: or https: protocol: "${raw}".`);
  }
  if (parsed.username || parsed.password) {
    throw new ConfigError(`${envName} must not include credentials: "${raw}".`);
  }
  return parsed.toString();
}

function parseMayaQrUrl(raw: string | undefined): string {
  if (raw === undefined || raw.trim().length === 0) {
    return DEFAULT_MAYA_QR_URL;
  }
  const trimmed = raw.trim();
  if (hasControlCharacter(trimmed)) {
    throw new ConfigError(
      'OPEN_CANVAS_MAYA_QR_URL must not contain line breaks or control characters.',
    );
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || /\s/.test(trimmed)) {
      throw new ConfigError(
        `OPEN_CANVAS_MAYA_QR_URL must be a valid relative path or http(s) URL: "${raw}".`,
      );
    }
    return trimmed;
  }
  return parseOptionalHttpUrl(trimmed, 'OPEN_CANVAS_MAYA_QR_URL') ?? DEFAULT_MAYA_QR_URL;
}

function parseCloudPlansConfig(env: NodeJS.ProcessEnv): CloudPlansConfig {
  const rawEmails = env.OPEN_CANVAS_PRO_EMAILS?.trim() ?? '';
  const proEmails = new Set<string>();
  if (rawEmails.length > 0) {
    for (const entry of rawEmails.split(',')) {
      const normalized = entry.trim().toLowerCase();
      if (normalized.length > 0) {
        proEmails.add(normalized);
      }
    }
  }
  const proUpgradeUrl = parseOptionalHttpUrl(
    env.OPEN_CANVAS_PRO_UPGRADE_URL,
    'OPEN_CANVAS_PRO_UPGRADE_URL',
  );
  const mayaQrUrl = parseMayaQrUrl(env.OPEN_CANVAS_MAYA_QR_URL);
  return Object.freeze({
    proEmails,
    proUpgradeUrl,
    mayaQrUrl,
  });
}

function parseAssetGcConfig(env: NodeJS.ProcessEnv): AssetGcRuntimeConfig {
  return Object.freeze({
    intervalMs: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_ASSET_GC_INTERVAL_MS,
      'OPEN_CANVAS_ASSET_GC_INTERVAL_MS',
      DEFAULT_ASSET_GC_INTERVAL_MS,
    ),
    orphanGraceMs: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_ASSET_GC_GRACE_MS,
      'OPEN_CANVAS_ASSET_GC_GRACE_MS',
      DEFAULT_ASSET_ORPHAN_GRACE_MS,
    ),
  });
}

function parseSharesConfig(env: NodeJS.ProcessEnv): SharesRuntimeConfig {
  return Object.freeze({
    commentRatePerIpPerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_SHARE_COMMENT_RATE_PER_IP_PER_MIN,
      'OPEN_CANVAS_SHARE_COMMENT_RATE_PER_IP_PER_MIN',
      DEFAULT_SHARE_COMMENT_RATE_PER_IP_PER_MIN,
    ),
    commentRatePerSharePerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_SHARE_COMMENT_RATE_PER_SHARE_PER_MIN,
      'OPEN_CANVAS_SHARE_COMMENT_RATE_PER_SHARE_PER_MIN',
      DEFAULT_SHARE_COMMENT_RATE_PER_SHARE_PER_MIN,
    ),
    maxOpenCommentsPerBoard: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_SHARE_MAX_OPEN_COMMENTS_PER_BOARD,
      'OPEN_CANVAS_SHARE_MAX_OPEN_COMMENTS_PER_BOARD',
      DEFAULT_SHARE_MAX_OPEN_COMMENTS_PER_BOARD,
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
  const parsedMode = parseGuestMode(env.OPEN_CANVAS_GUEST_MODE);
  const guestMode: GuestMode = mode === 'cloud' ? parsedMode : 'standard';
  const isOpen = guestMode === 'open';

  const explicitTtlHours = parseOptionalPositiveIntegerEnv(
    env.OPEN_CANVAS_GUEST_TTL_HOURS,
    'OPEN_CANVAS_GUEST_TTL_HOURS',
  );
  const ttlHours = explicitTtlHours ?? (isOpen ? null : DEFAULT_GUEST_TTL_HOURS);

  return Object.freeze({
    enabled,
    mode: guestMode,
    ttlHours,
    maxBoards: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_MAX_BOARDS,
      'OPEN_CANVAS_GUEST_MAX_BOARDS',
      isOpen ? DEFAULT_OPEN_GUEST_MAX_BOARDS : DEFAULT_GUEST_MAX_BOARDS,
    ),
    maxArtboards: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_MAX_ARTBOARDS,
      'OPEN_CANVAS_GUEST_MAX_ARTBOARDS',
      isOpen ? DEFAULT_OPEN_GUEST_MAX_ARTBOARDS : DEFAULT_GUEST_MAX_ARTBOARDS,
    ),
    maxAssetBytes: parseNonNegativeIntegerEnv(
      env.OPEN_CANVAS_GUEST_MAX_ASSET_BYTES,
      'OPEN_CANVAS_GUEST_MAX_ASSET_BYTES',
      isOpen ? DEFAULT_OPEN_GUEST_MAX_ASSET_BYTES : DEFAULT_GUEST_MAX_ASSET_BYTES,
    ),
    maxPats: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_MAX_PATS,
      'OPEN_CANVAS_GUEST_MAX_PATS',
      isOpen ? DEFAULT_OPEN_GUEST_MAX_PATS : DEFAULT_GUEST_MAX_PATS,
    ),
    patCountMode: isOpen ? 'active' : 'lifetime',
    writesPerMin: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_GUEST_WRITES_PER_MIN,
      'OPEN_CANVAS_GUEST_WRITES_PER_MIN',
      isOpen ? DEFAULT_OPEN_GUEST_WRITES_PER_MIN : DEFAULT_GUEST_WRITES_PER_MIN,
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

function parseEmailConfig(env: NodeJS.ProcessEnv): EmailRuntimeConfig | null {
  const keyRaw = env.OPEN_CANVAS_RESEND_API_KEY;
  const fromRaw = env.OPEN_CANVAS_EMAIL_FROM;
  if (fromRaw !== undefined && hasControlCharacter(fromRaw)) {
    throw new ConfigError(
      'OPEN_CANVAS_EMAIL_FROM must not contain line breaks or control characters.',
    );
  }
  const apiKey = keyRaw?.trim() ?? '';
  const from = fromRaw?.trim() ?? '';
  if (fromRaw !== undefined && from.length === 0) {
    throw new ConfigError('OPEN_CANVAS_EMAIL_FROM must not be empty.');
  }
  const keySet = apiKey.length > 0;
  const fromSet = from.length > 0;
  if (keySet !== fromSet) {
    throw new ConfigError(
      'OPEN_CANVAS_RESEND_API_KEY and OPEN_CANVAS_EMAIL_FROM must both be set or both be unset.',
    );
  }
  if (!keySet) {
    return null;
  }

  const endpointRaw = env.OPEN_CANVAS_RESEND_API_URL?.trim() || DEFAULT_RESEND_API_URL;
  let endpointUrl: string;
  try {
    const parsed = new URL(endpointRaw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('bad protocol');
    }
    endpointUrl = parsed.toString();
  } catch {
    throw new ConfigError(`OPEN_CANVAS_RESEND_API_URL must be an http(s) URL: "${endpointRaw}".`);
  }

  return Object.freeze({
    resendApiKey: apiKey,
    from,
    endpointUrl,
    timeoutMs: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_RESEND_TIMEOUT_MS,
      'OPEN_CANVAS_RESEND_TIMEOUT_MS',
      DEFAULT_RESEND_TIMEOUT_MS,
    ),
  });
}

function parseSupportEmail(rawValue: string | undefined): string | null {
  if (rawValue === undefined) {
    return null;
  }
  if (hasControlCharacter(rawValue)) {
    throw new ConfigError(
      'OPEN_CANVAS_SUPPORT_EMAIL must not contain line breaks or control characters.',
    );
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new ConfigError(`OPEN_CANVAS_SUPPORT_EMAIL must be a valid email address: "${trimmed}".`);
  }
  return trimmed;
}

function parseAdminEmails(rawValue: string | undefined): ReadonlySet<string> {
  const adminEmails = new Set<string>();
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return adminEmails;
  }
  for (const entry of rawValue.split(',')) {
    const normalized = entry.trim().toLowerCase();
    if (normalized.length > 0) {
      adminEmails.add(normalized);
    }
  }
  return adminEmails;
}

function parseTeamConfig(env: NodeJS.ProcessEnv): TeamRuntimeConfig {
  return Object.freeze({
    maxTeamsPerOwner: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_MAX_TEAMS_PER_OWNER,
      'OPEN_CANVAS_MAX_TEAMS_PER_OWNER',
      DEFAULT_MAX_TEAMS_PER_OWNER,
    ),
    maxMembersPerTeam: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_MAX_TEAM_MEMBERS,
      'OPEN_CANVAS_MAX_TEAM_MEMBERS',
      DEFAULT_MAX_TEAM_MEMBERS,
    ),
    inviteTtlDays: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_INVITE_TTL_DAYS,
      'OPEN_CANVAS_INVITE_TTL_DAYS',
      DEFAULT_INVITE_TTL_DAYS,
    ),
    emailInvitesPerWorkspacePerHour: parsePositiveIntegerEnv(
      env.OPEN_CANVAS_EMAIL_INVITES_PER_HOUR,
      'OPEN_CANVAS_EMAIL_INVITES_PER_HOUR',
      DEFAULT_EMAIL_INVITES_PER_HOUR,
    ),
  });
}

function parseVisionConfig(env: NodeJS.ProcessEnv, mode: RuntimeMode): VisionRuntimeConfig | null {
  if (mode !== 'cloud') {
    return null;
  }

  const rawToken = env.OPEN_CANVAS_VISION_TOKEN;
  if (rawToken !== undefined && hasControlCharacter(rawToken)) {
    throw new ConfigError(
      'OPEN_CANVAS_VISION_TOKEN must not contain line breaks or control characters.',
    );
  }

  const rawUrl = env.OPEN_CANVAS_VISION_URL?.trim() ?? '';
  const token = rawToken?.trim() ?? '';
  const urlSet = rawUrl.length > 0;
  const tokenSet = token.length > 0;

  if (!urlSet && !tokenSet) {
    return null;
  }
  if (urlSet !== tokenSet) {
    throw new ConfigError(
      'OPEN_CANVAS_VISION_URL and OPEN_CANVAS_VISION_TOKEN must both be set or both be unset.',
    );
  }
  if (rawUrl.includes('*')) {
    throw new ConfigError(
      `OPEN_CANVAS_VISION_URL must not contain wildcard characters ("*"): "${rawUrl}".`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ConfigError(`OPEN_CANVAS_VISION_URL must be a valid http(s) URL: "${rawUrl}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError(`OPEN_CANVAS_VISION_URL must use http: or https: protocol: "${rawUrl}".`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ConfigError(
      `OPEN_CANVAS_VISION_URL must not include credentials, query, or fragment: "${rawUrl}".`,
    );
  }

  const normalizedUrl = rawUrl.replace(/\/+$/, '');
  const rateLimitPerMin = parsePositiveIntegerEnv(
    env.OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN,
    'OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN',
    DEFAULT_VISION_RATE_LIMIT_PER_MIN,
  );
  const thumbnailRateLimitPerMin = parsePositiveIntegerEnv(
    env.OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN,
    'OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN',
    DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN,
  );
  const timeoutMs = parsePositiveIntegerEnv(
    env.OPEN_CANVAS_VISION_TIMEOUT_MS,
    'OPEN_CANVAS_VISION_TIMEOUT_MS',
    DEFAULT_VISION_TIMEOUT_MS,
  );

  return Object.freeze({
    url: normalizedUrl,
    token,
    rateLimitPerMin,
    thumbnailRateLimitPerMin,
    timeoutMs,
  });
}

function parseTailwindWorkersEnv(rawValue: string | undefined): number {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return DEFAULT_TAILWIND_WORKERS;
  }
  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ConfigError(
      `OPEN_CANVAS_TAILWIND_WORKERS must be an integer between 0 and ${MAX_TAILWIND_WORKERS}: "${rawValue}".`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_TAILWIND_WORKERS) {
    throw new ConfigError(
      `OPEN_CANVAS_TAILWIND_WORKERS must be an integer between 0 and ${MAX_TAILWIND_WORKERS}: "${rawValue}".`,
    );
  }
  return parsed;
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
  const vision = parseVisionConfig(env, mode);
  const capabilities =
    mode === 'local'
      ? LOCAL_CAPABILITIES
      : vision !== null
        ? Object.freeze({ ...CLOUD_CAPABILITIES, chromiumVision: true })
        : CLOUD_CAPABILITIES;
  const oauth = parseOAuthConfig(env, mode);
  const quotas = parseCloudQuotas(env);
  const proQuotas = parseProQuotas(env);
  const plans = parseCloudPlansConfig(env);
  const assetGc = parseAssetGcConfig(env);
  const shares = parseSharesConfig(env);
  const rateLimits = parseCloudRateLimits(env);
  const guest = parseGuestConfig(env, mode, oauth);
  const teams = parseTeamConfig(env);
  const email = parseEmailConfig(env);
  const supportEmail = parseSupportEmail(env.OPEN_CANVAS_SUPPORT_EMAIL);
  const adminEmails = parseAdminEmails(env.OPEN_CANVAS_ADMIN_EMAILS);
  const tailwindWorkers = parseTailwindWorkersEnv(env.OPEN_CANVAS_TAILWIND_WORKERS);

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
    proQuotas,
    plans,
    assetGc,
    shares,
    rateLimits,
    guest,
    teams,
    email,
    vision,
    supportEmail,
    adminEmails,
    tailwindWorkers,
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
      guestMode: config.mode === 'cloud' ? config.guest.mode : 'standard',
    },
    plans: {
      proUpgradeUrl: config.mode === 'cloud' ? config.plans.proUpgradeUrl : null,
    },
    invites: {
      emailEnabled: config.email !== null,
    },
    supportEmail: config.supportEmail,
    teams: {
      maxTeamsPerOwner: config.teams.maxTeamsPerOwner,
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
  alternative?: string,
): void {
  if (!config.capabilities[capability]) {
    const label = operation ?? capability;
    const suffix = alternative ? ` ${alternative}` : '';
    throw new CapabilityDisabledError(
      capability,
      `${label} is disabled in ${config.mode} mode (${capability} capability is unavailable).${suffix}`,
    );
  }
}
