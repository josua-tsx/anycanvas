import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, parseRuntimeConfig } from '../../src/server/runtime-config.js';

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
});
