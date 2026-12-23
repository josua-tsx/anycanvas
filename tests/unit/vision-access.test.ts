import { describe, expect, it } from 'vitest';
import { SlidingWindowRateLimiter } from '../../src/server/rate-limit.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { checkVisionEligibility, resolveVisionAccess } from '../../src/server/vision-access.js';

function makeCloudConfig(rateLimitPerMin = 3) {
  return parseRuntimeConfig({
    OPEN_CANVAS_MODE: 'cloud',
    OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
    OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
    OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    OPEN_CANVAS_VISION_URL: 'http://127.0.0.1:4322',
    OPEN_CANVAS_VISION_TOKEN: 'test-token',
    OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN: String(rateLimitPerMin),
  });
}

describe('checkVisionEligibility & resolveVisionAccess (AC-3)', () => {
  it('allows local mode unconditionally and disables unconfigured cloud vision', () => {
    const localConfig = parseRuntimeConfig({});
    expect(checkVisionEligibility(localConfig)).toEqual({ allowed: true });
    expect(resolveVisionAccess(localConfig)).toEqual({ allowed: true });

    const cloudNoVision = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    expect(
      checkVisionEligibility(cloudNoVision, {
        workspaceId: 'ws-1',
        workspaceKind: 'personal',
        workspacePlan: 'pro',
        workspaceRole: 'owner',
      }),
    ).toMatchObject({ allowed: false, code: 'VISION_DISABLED' });
  });

  it('fails closed in cloud mode when visionContext is omitted', () => {
    const cloudConfig = makeCloudConfig();
    expect(checkVisionEligibility(cloudConfig, undefined)).toMatchObject({
      allowed: false,
      code: 'FORBIDDEN',
    });
    expect(resolveVisionAccess(cloudConfig, undefined)).toMatchObject({
      allowed: false,
      code: 'FORBIDDEN',
    });
  });

  it('gates Free, Guest, and non-owner Free team members with distinct upgrade hints', () => {
    const cloudConfig = makeCloudConfig();
    const limiter = new SlidingWindowRateLimiter({ windowMs: 60_000 });

    const guest = resolveVisionAccess(
      cloudConfig,
      {
        workspaceId: 'ws-guest',
        workspaceKind: 'guest',
        workspacePlan: 'free',
        workspaceRole: 'owner',
      },
      limiter,
    );
    expect(guest).toMatchObject({ allowed: false, code: 'PLAN_REQUIRED' });
    if (!guest.allowed) {
      expect(guest.reason).toContain('Sign in');
    }

    const freePersonal = resolveVisionAccess(
      cloudConfig,
      {
        workspaceId: 'ws-free',
        workspaceKind: 'personal',
        workspacePlan: 'free',
        workspaceRole: 'owner',
      },
      limiter,
    );
    expect(freePersonal).toMatchObject({ allowed: false, code: 'PLAN_REQUIRED' });
    if (!freePersonal.allowed) {
      expect(freePersonal.reason).toContain('Upgrade to Team');
    }

    const freeTeamOwner = resolveVisionAccess(
      cloudConfig,
      {
        workspaceId: 'ws-team-free',
        workspaceKind: 'team',
        workspacePlan: 'free',
        workspaceRole: 'owner',
      },
      limiter,
    );
    expect(freeTeamOwner).toMatchObject({ allowed: false, code: 'PLAN_REQUIRED' });
    if (!freeTeamOwner.allowed) {
      expect(freeTeamOwner.reason).toContain('Upgrade to Team');
    }

    const freeTeamEditor = resolveVisionAccess(
      cloudConfig,
      {
        workspaceId: 'ws-team-free',
        workspaceKind: 'team',
        workspacePlan: 'free',
        workspaceRole: 'editor',
      },
      limiter,
    );
    expect(freeTeamEditor).toMatchObject({ allowed: false, code: 'PLAN_REQUIRED' });
    if (!freeTeamEditor.allowed) {
      expect(freeTeamEditor.reason).toContain('team owner');
      expect(freeTeamEditor.reason).not.toContain('Upgrade to Team');
    }

    const freeTeamViewer = resolveVisionAccess(
      cloudConfig,
      {
        workspaceId: 'ws-team-free',
        workspaceKind: 'team',
        workspacePlan: 'free',
        workspaceRole: 'viewer',
      },
      limiter,
    );
    expect(freeTeamViewer).toMatchObject({ allowed: false, code: 'PLAN_REQUIRED' });
    if (!freeTeamViewer.allowed) {
      expect(freeTeamViewer.reason).toContain('team owner');
    }
  });

  it('allows Pro personal & Pro team (owner/editor/viewer) up to rateLimitPerMin without checkVisionEligibility consuming tokens', () => {
    const cloudConfig = makeCloudConfig(2);
    const limiter = new SlidingWindowRateLimiter({ windowMs: 60_000 });

    const proTeamViewer = {
      workspaceId: 'ws-team-pro',
      workspaceKind: 'team' as const,
      workspacePlan: 'pro' as const,
      workspaceRole: 'viewer' as const,
    };

    // Read-only eligibility check never consumes rate-limit tokens
    expect(checkVisionEligibility(cloudConfig, proTeamViewer)).toEqual({ allowed: true });
    expect(checkVisionEligibility(cloudConfig, proTeamViewer)).toEqual({ allowed: true });
    expect(checkVisionEligibility(cloudConfig, proTeamViewer)).toEqual({ allowed: true });

    // resolveVisionAccess consumes up to 2/min
    expect(resolveVisionAccess(cloudConfig, proTeamViewer, limiter)).toEqual({ allowed: true });
    expect(resolveVisionAccess(cloudConfig, proTeamViewer, limiter)).toEqual({ allowed: true });
    const limited = resolveVisionAccess(cloudConfig, proTeamViewer, limiter);
    expect(limited).toMatchObject({ allowed: false, code: 'RATE_LIMITED' });
    if (!limited.allowed && limited.code === 'RATE_LIMITED') {
      expect(limited.reason).toContain('2/min');
      expect(limited.retryAfterSec).toBeGreaterThan(0);
    }

    // Separate workspace has its own independent budget
    expect(
      resolveVisionAccess(
        cloudConfig,
        {
          workspaceId: 'ws-personal-pro',
          workspaceKind: 'personal',
          workspacePlan: 'pro',
          workspaceRole: 'owner',
        },
        limiter,
      ),
    ).toEqual({ allowed: true });
  });
});
