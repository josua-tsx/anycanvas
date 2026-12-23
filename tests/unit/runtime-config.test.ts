import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RemoteVisionRenderer } from '../../src/server/remote-vision-renderer.js';
import {
  ConfigError,
  DEFAULT_MAX_ARTBOARDS_PER_BOARD,
  DEFAULT_MAX_ASSET_BYTES_PER_WORKSPACE,
  DEFAULT_MAX_BOARDS_PER_WORKSPACE,
  DEFAULT_MAX_PATS_PER_USER,
  DEFAULT_OPEN_GUEST_MAX_ARTBOARDS,
  DEFAULT_OPEN_GUEST_MAX_ASSET_BYTES,
  DEFAULT_OPEN_GUEST_MAX_BOARDS,
  DEFAULT_OPEN_GUEST_MAX_PATS,
  DEFAULT_OPEN_GUEST_WRITES_PER_MIN,
  DEFAULT_RATE_LIMIT_AUTH_PER_MIN,
  DEFAULT_RATE_LIMIT_WRITES_PER_MIN,
  DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN,
  DEFAULT_VISION_RATE_LIMIT_PER_MIN,
  DEFAULT_VISION_TIMEOUT_MS,
  parseRuntimeConfig,
  toPublicRuntimeConfig,
} from '../../src/server/runtime-config.js';
import {
  createDefaultScreenshotRenderer,
  DisabledScreenshotRenderer,
  LocalChromiumRenderer,
} from '../../src/server/screenshot-renderer.js';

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
    expect(toPublicRuntimeConfig(localZero).auth).toEqual({
      required: false,
      providers: [],
      guestEnabled: false,
      guestMode: 'standard',
    });

    // Local mode with OAuth env vars still sets auth.required=false and providers=[]
    const localWithOAuth = parseRuntimeConfig({
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    expect(toPublicRuntimeConfig(localWithOAuth).auth).toEqual({
      required: false,
      providers: [],
      guestEnabled: false,
      guestMode: 'standard',
    });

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
      guestEnabled: true,
      guestMode: 'standard',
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
      guestEnabled: true,
      guestMode: 'standard',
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
      guestEnabled: true,
      guestMode: 'standard',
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

  it('parses OPEN_CANVAS_GUEST_ENABLED defaults, allowlist interaction, overrides, and invalid values', () => {
    const cloudBase = {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    };

    const cloudDefault = parseRuntimeConfig(cloudBase);
    expect(cloudDefault.guest.enabled).toBe(true);
    expect(toPublicRuntimeConfig(cloudDefault).auth.guestEnabled).toBe(true);

    const cloudAllowlist = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_ALLOWED_EMAILS: 'alice@example.com',
    });
    expect(cloudAllowlist.guest.enabled).toBe(false);
    expect(toPublicRuntimeConfig(cloudAllowlist).auth.guestEnabled).toBe(false);

    const cloudAllowlistOverride = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_ALLOWED_EMAILS: 'alice@example.com',
      OPEN_CANVAS_GUEST_ENABLED: 'TRUE',
    });
    expect(cloudAllowlistOverride.guest.enabled).toBe(true);
    expect(toPublicRuntimeConfig(cloudAllowlistOverride).auth.guestEnabled).toBe(true);

    const cloudExplicitFalse = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_GUEST_ENABLED: 'FALSE',
    });
    expect(cloudExplicitFalse.guest.enabled).toBe(false);
    expect(toPublicRuntimeConfig(cloudExplicitFalse).auth.guestEnabled).toBe(false);

    const localExplicitTrue = parseRuntimeConfig({
      OPEN_CANVAS_GUEST_ENABLED: 'true',
    });
    expect(localExplicitTrue.guest.enabled).toBe(false);
    expect(toPublicRuntimeConfig(localExplicitTrue).auth.guestEnabled).toBe(false);

    for (const invalid of ['1', 'yes', 'invalid']) {
      expect(() => parseRuntimeConfig({ OPEN_CANVAS_GUEST_ENABLED: invalid })).toThrow(ConfigError);
      expect(() =>
        parseRuntimeConfig({ ...cloudBase, OPEN_CANVAS_GUEST_ENABLED: invalid }),
      ).toThrow(ConfigError);
    }
  });

  it('parses guest limit defaults and env overrides', () => {
    const defaults = parseRuntimeConfig({});
    expect(defaults.guest).toEqual({
      enabled: false,
      mode: 'standard',
      ttlHours: 24,
      maxBoards: 1,
      maxArtboards: 8,
      maxAssetBytes: 0,
      maxPats: 1,
      patCountMode: 'lifetime',
      writesPerMin: 60,
      createsPerIpPerHour: 5,
    });

    const custom = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_GUEST_TTL_HOURS: '12',
      OPEN_CANVAS_GUEST_MAX_BOARDS: '2',
      OPEN_CANVAS_GUEST_MAX_ARTBOARDS: '12',
      OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '1048576',
      OPEN_CANVAS_GUEST_MAX_PATS: '2',
      OPEN_CANVAS_GUEST_WRITES_PER_MIN: '30',
      OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR: '10',
    });
    expect(custom.guest).toEqual({
      enabled: true,
      mode: 'standard',
      ttlHours: 12,
      maxBoards: 2,
      maxArtboards: 12,
      maxAssetBytes: 1_048_576,
      maxPats: 2,
      patCountMode: 'lifetime',
      writesPerMin: 30,
      createsPerIpPerHour: 10,
    });

    for (const envVar of [
      'OPEN_CANVAS_GUEST_TTL_HOURS',
      'OPEN_CANVAS_GUEST_MAX_BOARDS',
      'OPEN_CANVAS_GUEST_MAX_ARTBOARDS',
      'OPEN_CANVAS_GUEST_MAX_PATS',
      'OPEN_CANVAS_GUEST_WRITES_PER_MIN',
      'OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR',
    ]) {
      expect(() => parseRuntimeConfig({ [envVar]: '0' })).toThrow(ConfigError);
      expect(() => parseRuntimeConfig({ [envVar]: '-1' })).toThrow(ConfigError);
      expect(() => parseRuntimeConfig({ [envVar]: '1.5' })).toThrow(ConfigError);
      expect(() => parseRuntimeConfig({ [envVar]: 'abc' })).toThrow(ConfigError);
    }

    // OPEN_CANVAS_GUEST_MAX_ASSET_BYTES accepts 0 (non-negative integer) and rejects negative/non-integers
    expect(parseRuntimeConfig({ OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '0' }).guest.maxAssetBytes).toBe(
      0,
    );
    for (const invalid of ['-1', '1.5', 'abc', '10mb']) {
      expect(() => parseRuntimeConfig({ OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: invalid })).toThrow(
        ConfigError,
      );
    }
  });

  it('parses OPEN_CANVAS_GUEST_MODE presets, local clamping, overrides, public config, and invalid values', () => {
    const cloudBase = {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    };

    // Unset and explicit standard (case-insensitive) preserve standard defaults
    for (const modeValue of [undefined, '', '   ', 'standard', 'STANDARD', ' Standard ']) {
      const env =
        modeValue === undefined ? cloudBase : { ...cloudBase, OPEN_CANVAS_GUEST_MODE: modeValue };
      const cfg = parseRuntimeConfig(env);
      expect(cfg.guest).toEqual({
        enabled: true,
        mode: 'standard',
        ttlHours: 24,
        maxBoards: 1,
        maxArtboards: 8,
        maxAssetBytes: 0,
        maxPats: 1,
        patCountMode: 'lifetime',
        writesPerMin: 60,
        createsPerIpPerHour: 5,
      });
      expect(toPublicRuntimeConfig(cfg).auth.guestMode).toBe('standard');
    }

    // Cloud + open (case-insensitive) activates open preset defaults
    for (const modeValue of ['open', 'OPEN', ' Open ']) {
      const cfg = parseRuntimeConfig({ ...cloudBase, OPEN_CANVAS_GUEST_MODE: modeValue });
      expect(cfg.guest).toEqual({
        enabled: true,
        mode: 'open',
        ttlHours: null,
        maxBoards: DEFAULT_OPEN_GUEST_MAX_BOARDS,
        maxArtboards: DEFAULT_OPEN_GUEST_MAX_ARTBOARDS,
        maxAssetBytes: DEFAULT_OPEN_GUEST_MAX_ASSET_BYTES,
        maxPats: DEFAULT_OPEN_GUEST_MAX_PATS,
        patCountMode: 'active',
        writesPerMin: DEFAULT_OPEN_GUEST_WRITES_PER_MIN,
        createsPerIpPerHour: 5,
      });
      expect(cfg.guest.maxBoards).toBe(20);
      expect(cfg.guest.maxArtboards).toBe(40);
      expect(cfg.guest.maxAssetBytes).toBe(52_428_800);
      expect(cfg.guest.maxPats).toBe(3);
      expect(cfg.guest.writesPerMin).toBe(240);
      expect(toPublicRuntimeConfig(cfg).auth).toEqual({
        required: true,
        providers: ['github'],
        guestEnabled: true,
        guestMode: 'open',
      });
    }

    // Explicit per-limit overrides take precedence over open preset (including 0 asset bytes & explicit TTL)
    const openOverridden = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_GUEST_MODE: 'open',
      OPEN_CANVAS_GUEST_MAX_BOARDS: '15',
      OPEN_CANVAS_GUEST_MAX_ARTBOARDS: '25',
      OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '0',
      OPEN_CANVAS_GUEST_MAX_PATS: '5',
      OPEN_CANVAS_GUEST_WRITES_PER_MIN: '180',
      OPEN_CANVAS_GUEST_TTL_HOURS: '72',
    });
    expect(openOverridden.guest).toEqual({
      enabled: true,
      mode: 'open',
      ttlHours: 72,
      maxBoards: 15,
      maxArtboards: 25,
      maxAssetBytes: 0,
      maxPats: 5,
      patCountMode: 'active',
      writesPerMin: 180,
      createsPerIpPerHour: 5,
    });

    // Local mode clamps guest.mode and public auth.guestMode to standard even if OPEN_CANVAS_GUEST_MODE=open
    const localWithOpen = parseRuntimeConfig({ OPEN_CANVAS_GUEST_MODE: 'open' });
    expect(localWithOpen.guest.mode).toBe('standard');
    expect(localWithOpen.guest.ttlHours).toBe(24);
    expect(localWithOpen.guest.maxBoards).toBe(1);
    expect(localWithOpen.guest.maxArtboards).toBe(8);
    expect(localWithOpen.guest.maxAssetBytes).toBe(0);
    expect(localWithOpen.guest.maxPats).toBe(1);
    expect(localWithOpen.guest.patCountMode).toBe('lifetime');
    expect(localWithOpen.guest.writesPerMin).toBe(60);
    expect(toPublicRuntimeConfig(localWithOpen).auth.guestMode).toBe('standard');

    // Invalid OPEN_CANVAS_GUEST_MODE aborts startup with ConfigError in both local and cloud modes
    for (const invalid of ['unlimited', 'true', '1', 'guest', 'free']) {
      expect(() => parseRuntimeConfig({ OPEN_CANVAS_GUEST_MODE: invalid })).toThrow(ConfigError);
      expect(() => parseRuntimeConfig({ ...cloudBase, OPEN_CANVAS_GUEST_MODE: invalid })).toThrow(
        ConfigError,
      );
    }

    // Invalid overrides also throw ConfigError in open mode
    expect(() =>
      parseRuntimeConfig({
        ...cloudBase,
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_GUEST_TTL_HOURS: '0',
      }),
    ).toThrow(ConfigError);
    expect(() =>
      parseRuntimeConfig({
        ...cloudBase,
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '-5',
      }),
    ).toThrow(ConfigError);
    expect(() =>
      parseRuntimeConfig({
        ...cloudBase,
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_GUEST_MAX_PATS: '0',
      }),
    ).toThrow(ConfigError);
  });

  it('parses Pro quota defaults/overrides, OPEN_CANVAS_PRO_EMAILS, OPEN_CANVAS_PRO_UPGRADE_URL, and OPEN_CANVAS_MAYA_QR_URL', () => {
    const defaults = parseRuntimeConfig({});
    expect(defaults.quotas).toEqual({
      maxBoardsPerWorkspace: 5,
      maxArtboardsPerBoard: 30,
      maxAssetBytesPerWorkspace: 157_286_400,
      maxPatsPerUser: 3,
    });
    expect(defaults.proQuotas).toEqual({
      maxBoardsPerWorkspace: 100,
      maxArtboardsPerBoard: 100,
      maxAssetBytesPerWorkspace: 5_368_709_120,
      maxPatsPerUser: 20,
      writesPerMin: 240,
    });
    expect(defaults.plans).toEqual({
      proEmails: new Set(),
      proUpgradeUrl: null,
      mayaQrUrl: '/brand/maya-qr.png',
    });
    expect(toPublicRuntimeConfig(defaults).plans).toEqual({ proUpgradeUrl: null });

    const withRelativeQr = parseRuntimeConfig({
      OPEN_CANVAS_MAYA_QR_URL: '/custom/qr.png',
    });
    expect(withRelativeQr.plans.mayaQrUrl).toBe('/custom/qr.png');

    const withAbsoluteQr = parseRuntimeConfig({
      OPEN_CANVAS_MAYA_QR_URL: 'https://cdn.example.com/maya-qr.png',
    });
    expect(withAbsoluteQr.plans.mayaQrUrl).toBe('https://cdn.example.com/maya-qr.png');

    expect(() => parseRuntimeConfig({ OPEN_CANVAS_MAYA_QR_URL: 'javascript:alert(1)' })).toThrow(
      ConfigError,
    );
    expect(() =>
      parseRuntimeConfig({ OPEN_CANVAS_MAYA_QR_URL: '//evil.example.com/qr.png' }),
    ).toThrow(ConfigError);

    const cloud = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: ' Pro@Example.com , second@example.com ',
      OPEN_CANVAS_PRO_UPGRADE_URL: 'https://billing.example.com/pro',
      OPEN_CANVAS_PRO_MAX_BOARDS: '250',
      OPEN_CANVAS_PRO_MAX_ARTBOARDS: '120',
      OPEN_CANVAS_PRO_MAX_ASSET_BYTES: '10737418240',
      OPEN_CANVAS_PRO_MAX_PATS: '30',
      OPEN_CANVAS_PRO_WRITES_PER_MIN: '300',
    });
    expect(cloud.plans.proEmails).toEqual(new Set(['pro@example.com', 'second@example.com']));
    expect(cloud.plans.proUpgradeUrl).toBe('https://billing.example.com/pro');
    expect(toPublicRuntimeConfig(cloud).plans).toEqual({
      proUpgradeUrl: 'https://billing.example.com/pro',
    });
    expect(cloud.proQuotas).toEqual({
      maxBoardsPerWorkspace: 250,
      maxArtboardsPerBoard: 120,
      maxAssetBytesPerWorkspace: 10_737_418_240,
      maxPatsPerUser: 30,
      writesPerMin: 300,
    });

    // Local mode keeps public plans.proUpgradeUrl = null
    const localWithUrl = parseRuntimeConfig({
      OPEN_CANVAS_PRO_UPGRADE_URL: 'https://billing.example.com/pro',
    });
    expect(toPublicRuntimeConfig(localWithUrl).plans).toEqual({ proUpgradeUrl: null });

    expect(() =>
      parseRuntimeConfig({ OPEN_CANVAS_PRO_UPGRADE_URL: 'ftp://billing.example.com/pro' }),
    ).toThrow(ConfigError);
    expect(() =>
      parseRuntimeConfig({ OPEN_CANVAS_PRO_UPGRADE_URL: 'https://user:pass@billing.example.com' }),
    ).toThrow(ConfigError);
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_PRO_UPGRADE_URL: 'not-a-url' })).toThrow(
      ConfigError,
    );
  });

  it('parses cloud vision sidecar config, validates URL/token/overrides, and selects default renderer', () => {
    const cloudUnset = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    expect(cloudUnset.vision).toBeNull();
    expect(cloudUnset.capabilities).toEqual({
      localFs: false,
      chromiumVision: false,
      liveLocalhostSnapshot: false,
      cloudCsp: true,
    });
    expect(toPublicRuntimeConfig(cloudUnset).capabilities).toEqual(cloudUnset.capabilities);
    expect(createDefaultScreenshotRenderer(cloudUnset)).toBeInstanceOf(DisabledScreenshotRenderer);

    const cloudValid = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_VISION_URL: 'http://open-canvas-vision:4322///',
      OPEN_CANVAS_VISION_TOKEN: '  vision-secret-token  ',
    });
    expect(cloudValid.vision).toEqual({
      url: 'http://open-canvas-vision:4322',
      token: 'vision-secret-token',
      rateLimitPerMin: DEFAULT_VISION_RATE_LIMIT_PER_MIN,
      thumbnailRateLimitPerMin: DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN,
      timeoutMs: DEFAULT_VISION_TIMEOUT_MS,
    });
    expect(cloudValid.capabilities).toEqual({
      localFs: false,
      chromiumVision: true,
      liveLocalhostSnapshot: false,
      cloudCsp: true,
    });
    expect(toPublicRuntimeConfig(cloudValid).capabilities).toEqual({
      localFs: false,
      chromiumVision: true,
      liveLocalhostSnapshot: false,
      cloudCsp: true,
    });
    const remoteRenderer = createDefaultScreenshotRenderer(cloudValid);
    expect(remoteRenderer).toBeInstanceOf(RemoteVisionRenderer);
    expect(remoteRenderer.captureUrl).toBeUndefined();

    const cloudOverrides = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_VISION_URL: 'https://vision.internal:4443/',
      OPEN_CANVAS_VISION_TOKEN: 'tok',
      OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN: '45',
      OPEN_CANVAS_VISION_TIMEOUT_MS: '12000',
    });
    expect(cloudOverrides.vision).toEqual({
      url: 'https://vision.internal:4443',
      token: 'tok',
      rateLimitPerMin: 45,
      thumbnailRateLimitPerMin: DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN,
      timeoutMs: 12_000,
    });

    const baseCloud = {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    };
    const invalidCases: NodeJS.ProcessEnv[] = [
      { ...baseCloud, OPEN_CANVAS_VISION_URL: 'http://vision:4322' },
      { ...baseCloud, OPEN_CANVAS_VISION_TOKEN: 'secret' },
      { ...baseCloud, OPEN_CANVAS_VISION_URL: 'ftp://vision:4322', OPEN_CANVAS_VISION_TOKEN: 's' },
      { ...baseCloud, OPEN_CANVAS_VISION_URL: 'not-a-url', OPEN_CANVAS_VISION_TOKEN: 's' },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://u:p@vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 's',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://*.local:4322',
        OPEN_CANVAS_VISION_TOKEN: 's',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322?a=1',
        OPEN_CANVAS_VISION_TOKEN: 's',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322#x',
        OPEN_CANVAS_VISION_TOKEN: 's',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 'bad\ntoken',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 'bad\rtoken',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 'bad\x00token',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 's',
        OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN: '0',
      },
      {
        ...baseCloud,
        OPEN_CANVAS_VISION_URL: 'http://vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 's',
        OPEN_CANVAS_VISION_TIMEOUT_MS: '-10',
      },
    ];
    for (const env of invalidCases) {
      expect(() => parseRuntimeConfig(env)).toThrow(ConfigError);
    }

    // Local mode ignores cloud vision env vars (even malformed/half-configured) and keeps LocalChromiumRenderer
    const localWithVision = parseRuntimeConfig({
      OPEN_CANVAS_VISION_URL: 'not-a-url',
      OPEN_CANVAS_VISION_TOKEN: 'bad\ntoken',
    });
    expect(localWithVision.vision).toBeNull();
    expect(localWithVision.capabilities).toEqual({
      localFs: true,
      chromiumVision: true,
      liveLocalhostSnapshot: true,
      cloudCsp: false,
    });
    expect(createDefaultScreenshotRenderer(localWithVision)).toBeInstanceOf(LocalChromiumRenderer);
  });

  it('parses OPEN_CANVAS_SUPPORT_EMAIL and OPEN_CANVAS_ADMIN_EMAILS', () => {
    const defaults = parseRuntimeConfig({});
    expect(defaults.supportEmail).toBeNull();
    expect(defaults.adminEmails.size).toBe(0);
    expect(toPublicRuntimeConfig(defaults).supportEmail).toBeNull();
    expect('adminEmails' in toPublicRuntimeConfig(defaults)).toBe(false);

    const configured = parseRuntimeConfig({
      OPEN_CANVAS_SUPPORT_EMAIL: '  Support@AnyCanvas.cloud  ',
      OPEN_CANVAS_ADMIN_EMAILS: ' Admin@AnyCanvas.cloud, owner@example.com , , OPS@example.com ',
    });
    expect(configured.supportEmail).toBe('Support@AnyCanvas.cloud');
    expect(toPublicRuntimeConfig(configured).supportEmail).toBe('Support@AnyCanvas.cloud');
    expect(configured.adminEmails).toEqual(
      new Set(['admin@anycanvas.cloud', 'owner@example.com', 'ops@example.com']),
    );
    expect('adminEmails' in toPublicRuntimeConfig(configured)).toBe(false);

    expect(() =>
      parseRuntimeConfig({ OPEN_CANVAS_SUPPORT_EMAIL: 'support@anycanvas.cloud\nBcc:evil@x.com' }),
    ).toThrow(ConfigError);
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_SUPPORT_EMAIL: 'not-an-email' })).toThrow(
      ConfigError,
    );
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_SUPPORT_EMAIL: 'a@b' })).toThrow(ConfigError);
    expect(() => parseRuntimeConfig({ OPEN_CANVAS_SUPPORT_EMAIL: 'a b@example.com' })).toThrow(
      ConfigError,
    );

    const emptyString = parseRuntimeConfig({ OPEN_CANVAS_SUPPORT_EMAIL: '   ' });
    expect(emptyString.supportEmail).toBeNull();
  });

  it('parses OPEN_CANVAS_TAILWIND_WORKERS (default 2, integer 0..8, ConfigError otherwise)', () => {
    expect(parseRuntimeConfig({}).tailwindWorkers).toBe(2);
    expect(parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: '' }).tailwindWorkers).toBe(2);
    expect(parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: '   ' }).tailwindWorkers).toBe(2);
    expect(parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: '0' }).tailwindWorkers).toBe(0);
    expect(parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: '1' }).tailwindWorkers).toBe(1);
    expect(parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: '4' }).tailwindWorkers).toBe(4);
    expect(parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: '8' }).tailwindWorkers).toBe(8);

    for (const invalid of ['-1', '9', '16', '1.5', 'abc', '2workers']) {
      expect(() => parseRuntimeConfig({ OPEN_CANVAS_TAILWIND_WORKERS: invalid })).toThrow(
        ConfigError,
      );
    }
  });
});
