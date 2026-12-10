import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  DEFAULT_MAX_ARTBOARDS_PER_BOARD,
  DEFAULT_MAX_ASSET_BYTES_PER_WORKSPACE,
  DEFAULT_MAX_BOARDS_PER_WORKSPACE,
  DEFAULT_MAX_PATS_PER_USER,
  DEFAULT_RATE_LIMIT_AUTH_PER_MIN,
  DEFAULT_RATE_LIMIT_WRITES_PER_MIN,
  parseRuntimeConfig,
  toPublicRuntimeConfig,
} from '../../src/server/runtime-config.js';

describe('parseRuntimeConfig', () => {
  it('defaults to local mode with expected host, port, dbPath, and capabilities', () => {
    const config = parseRuntimeConfig({});
    expect(config.mode).toBe('local');
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(4321);
    expect(config.dbPath.endsWith(join('.open-canvas', 'canvas.db'))).toBe(true);
    expect(config.publicOrigin).toBeNull();
    expect(config.assetStoreKind).toBe('local');
    expect(config.assetBaseUrl).toBeNull();
    expect(config.s3).toBeUndefined();
    expect(config.capabilities).toEqual({
      localFs: true,
      chromiumVision: true,
      liveLocalhostSnapshot: true,
      cloudCsp: false,
    });
  });

  it('respects OPEN_CANVAS_DB_PATH and gives overrides.dbPath precedence', () => {
    const fromEnv = parseRuntimeConfig({ OPEN_CANVAS_DB_PATH: '/var/data/custom.db' });
    expect(fromEnv.dbPath).toBe('/var/data/custom.db');

    const fromOverride = parseRuntimeConfig(
      { OPEN_CANVAS_DB_PATH: '/var/data/custom.db' },
      { dbPath: '/tmp/override.db' },
    );
    expect(fromOverride.dbPath).toBe('/tmp/override.db');
  });

  it('parses valid cloud mode with public URL, trusted origins, and HOST override', () => {
    const config = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com/',
      OPEN_CANVAS_TRUSTED_ORIGINS: 'https://preview.example.com, https://admin.example.com:8443',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });

    expect(config.mode).toBe('cloud');
    expect(config.host).toBe('0.0.0.0');
    expect(config.publicOrigin).toBe('https://app.example.com');
    expect(config.allowedHosts.has('app.example.com')).toBe(true);
    expect(config.allowedHosts.has('preview.example.com')).toBe(true);
    expect(config.allowedHosts.has('admin.example.com:8443')).toBe(true);
    expect(config.allowedOrigins.has('https://app.example.com')).toBe(true);
    expect(config.allowedOrigins.has('https://preview.example.com')).toBe(true);
    expect(config.allowedOrigins.has('https://admin.example.com:8443')).toBe(true);
    expect(config.capabilities).toEqual({
      localFs: false,
      chromiumVision: false,
      liveLocalhostSnapshot: false,
      cloudCsp: true,
    });

    const withHost = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      HOST: '127.0.0.1',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    expect(withHost.host).toBe('127.0.0.1');
  });

  it('throws ConfigError on unknown mode, missing/malformed/wildcard URLs, and invalid asset store', () => {
    const expectConfigError = (fn: () => unknown) => {
      try {
        fn();
        expect.unreachable('Expected ConfigError');
      } catch (err) {
        expect(err).toBeInstanceOf(ConfigError);
        expect((err as ConfigError).code).toBe('CONFIG_ERROR');
      }
    };

    expectConfigError(() => parseRuntimeConfig({ OPEN_CANVAS_MODE: 'staging' }));
    expectConfigError(() => parseRuntimeConfig({ OPEN_CANVAS_MODE: 'cloud' }));
    expectConfigError(() =>
      parseRuntimeConfig({ OPEN_CANVAS_MODE: 'cloud', OPEN_CANVAS_PUBLIC_URL: 'not-a-url' }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'ftp://app.example.com',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com/sub',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com?a=1',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com#x',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://user:pass@app.example.com',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://*.example.com',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: '*',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_TRUSTED_ORIGINS: 'https://*.example.com',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://*.assets.example.com',
      }),
    );
    expectConfigError(() => parseRuntimeConfig({ OPEN_CANVAS_ASSET_STORE: 'gcs' }));
    expectConfigError(() => parseRuntimeConfig({ OPEN_CANVAS_ASSET_STORE: 's3' }));
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_ASSET_STORE: 's3',
        OPEN_CANVAS_S3_ENDPOINT: 'not-a-url',
        OPEN_CANVAS_S3_BUCKET: 'my-bucket',
        OPEN_CANVAS_S3_ACCESS_KEY_ID: 'key',
        OPEN_CANVAS_S3_SECRET_ACCESS_KEY: 'secret',
      }),
    );
    expectConfigError(() =>
      parseRuntimeConfig({
        OPEN_CANVAS_ASSET_STORE: 's3',
        OPEN_CANVAS_S3_ENDPOINT: 'https://r2.example.com',
        OPEN_CANVAS_S3_BUCKET: 'my-bucket',
        OPEN_CANVAS_S3_ACCESS_KEY_ID: 'key',
      }),
    );
  });

  it('parses valid S3 asset store config with default region and normalized URLs', () => {
    const config = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_ASSET_STORE: 's3',
      OPEN_CANVAS_S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com/',
      OPEN_CANVAS_S3_BUCKET: 'open-canvas-assets',
      OPEN_CANVAS_S3_ACCESS_KEY_ID: 'test-key',
      OPEN_CANVAS_S3_SECRET_ACCESS_KEY: 'test-secret',
      OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://assets.example.com/',
    });

    expect(config.assetStoreKind).toBe('s3');
    expect(config.assetBaseUrl).toBe('https://assets.example.com');
    expect(config.s3).toEqual({
      endpoint: 'https://account.r2.cloudflarestorage.com',
      bucket: 'open-canvas-assets',
      region: 'auto',
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
    });

    const explicitRegion = parseRuntimeConfig({
      OPEN_CANVAS_ASSET_STORE: 's3',
      OPEN_CANVAS_S3_ENDPOINT: 'http://127.0.0.1:9000',
      OPEN_CANVAS_S3_BUCKET: 'local-assets',
      OPEN_CANVAS_S3_REGION: 'us-east-1',
      OPEN_CANVAS_S3_ACCESS_KEY_ID: 'key',
      OPEN_CANVAS_S3_SECRET_ACCESS_KEY: 'secret',
    });
    expect(explicitRegion.s3?.region).toBe('us-east-1');
  });

  it('requires at least one OAuth provider in cloud mode and rejects half-configured pairs', () => {
    const expectConfigError = (env: NodeJS.ProcessEnv) => {
      expect(() => parseRuntimeConfig(env)).toThrow(ConfigError);
    };

    // Zero OAuth providers in cloud mode
    expectConfigError({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
    });

    // Half-configured GitHub
    expectConfigError({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
    });
    expectConfigError({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });

    // Half-configured Google (even in local mode)
    expectConfigError({
      OPEN_CANVAS_GOOGLE_CLIENT_ID: 'g-id',
    });
    expectConfigError({
      OPEN_CANVAS_GOOGLE_CLIENT_SECRET: 'g-secret',
    });

    // Local mode boots with zero OAuth config and hides auth in public config
    const localZero = parseRuntimeConfig({});
    expect(toPublicRuntimeConfig(localZero).auth).toEqual({ required: false, providers: [] });

    // Local mode with OAuth env vars still sets auth.required=false and providers=[]
    const localWithOAuth = parseRuntimeConfig({
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    expect(toPublicRuntimeConfig(localWithOAuth).auth).toEqual({ required: false, providers: [] });

    // Cloud mode with GitHub only
    const ghOnly = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    expect(ghOnly.oauth.providers).toEqual(['github']);
    expect(toPublicRuntimeConfig(ghOnly).auth).toEqual({
      required: true,
      providers: ['github'],
    });

    // Cloud mode with Google only
    const googleOnly = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GOOGLE_CLIENT_ID: 'g-id',
      OPEN_CANVAS_GOOGLE_CLIENT_SECRET: 'g-secret',
    });
    expect(googleOnly.oauth.providers).toEqual(['google']);
    expect(toPublicRuntimeConfig(googleOnly).auth).toEqual({
      required: true,
      providers: ['google'],
    });

    // Cloud mode with both
    const both = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_GOOGLE_CLIENT_ID: 'g-id',
      OPEN_CANVAS_GOOGLE_CLIENT_SECRET: 'g-secret',
    });
    expect(both.oauth.providers).toEqual(['github', 'google']);
    expect(toPublicRuntimeConfig(both).auth).toEqual({
      required: true,
      providers: ['github', 'google'],
    });
  });

  it('parses OPEN_CANVAS_ALLOWED_EMAILS and quota/rate-limit overrides', () => {
    const defaults = parseRuntimeConfig({});
    expect(defaults.oauth.allowedEmails).toBeNull();
    expect(defaults.quotas).toEqual({
      maxBoardsPerWorkspace: DEFAULT_MAX_BOARDS_PER_WORKSPACE,
      maxArtboardsPerBoard: DEFAULT_MAX_ARTBOARDS_PER_BOARD,
      maxAssetBytesPerWorkspace: DEFAULT_MAX_ASSET_BYTES_PER_WORKSPACE,
      maxPatsPerUser: DEFAULT_MAX_PATS_PER_USER,
    });
    expect(defaults.rateLimits).toEqual({
      authPerMin: DEFAULT_RATE_LIMIT_AUTH_PER_MIN,
      writesPerMin: DEFAULT_RATE_LIMIT_WRITES_PER_MIN,
    });

    const custom = parseRuntimeConfig({
      OPEN_CANVAS_ALLOWED_EMAILS: ' Alice@Example.com , bob@example.com ',
      OPEN_CANVAS_MAX_BOARDS_PER_WORKSPACE: '5',
      OPEN_CANVAS_MAX_ARTBOARDS_PER_BOARD: '10',
      OPEN_CANVAS_MAX_ASSET_BYTES_PER_WORKSPACE: '1048576',
      OPEN_CANVAS_MAX_PATS_PER_USER: '3',
      OPEN_CANVAS_RATE_LIMIT_AUTH_PER_MIN: '30',
      OPEN_CANVAS_RATE_LIMIT_WRITES_PER_MIN: '240',
    });
    expect(custom.oauth.allowedEmails).toEqual(new Set(['alice@example.com', 'bob@example.com']));
    expect(custom.quotas).toEqual({
      maxBoardsPerWorkspace: 5,
      maxArtboardsPerBoard: 10,
      maxAssetBytesPerWorkspace: 1048576,
      maxPatsPerUser: 3,
    });
    expect(custom.rateLimits).toEqual({
      authPerMin: 30,
      writesPerMin: 240,
    });

    expect(() => parseRuntimeConfig({ OPEN_CANVAS_ALLOWED_EMAILS: ' , , ' })).toThrow(ConfigError);
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_MAX_BOARDS_PER_WORKSPACE: '0' })).toThrow(
      ConfigError,
    );
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_MAX_ARTBOARDS_PER_BOARD: '-5' })).toThrow(
      ConfigError,
    );
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_MAX_PATS_PER_USER: '1.5' })).toThrow(ConfigError);
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_RATE_LIMIT_AUTH_PER_MIN: 'abc' })).toThrow(
      ConfigError,
    );
  });
});
