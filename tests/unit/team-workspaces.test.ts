import { describe, expect, it } from 'vitest';
import { ConfigError, parseRuntimeConfig } from '../../src/server/runtime-config.js';
import {
  formatFreeQuotaUpgradeMessage,
  resolveWorkspaceLimits,
} from '../../src/server/workspace-quota.js';

const CLOUD_ENV = {
  OPEN_CANVAS_MODE: 'cloud',
  OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
  OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
  OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
} as const;

describe('team workspace config and quotas', () => {
  it('defaults team limits and accepts positive env overrides', () => {
    const defaults = parseRuntimeConfig(CLOUD_ENV);
    expect(defaults.teams).toEqual({
      maxTeamsPerOwner: 5,
      maxMembersPerTeam: 25,
      inviteTtlDays: 7,
      emailInvitesPerWorkspacePerHour: 10,
    });

    const overridden = parseRuntimeConfig({
      ...CLOUD_ENV,
      OPEN_CANVAS_MAX_TEAMS_PER_OWNER: '2',
      OPEN_CANVAS_MAX_TEAM_MEMBERS: '8',
      OPEN_CANVAS_INVITE_TTL_DAYS: '3',
      OPEN_CANVAS_EMAIL_INVITES_PER_HOUR: '4',
    });
    expect(overridden.teams).toEqual({
      maxTeamsPerOwner: 2,
      maxMembersPerTeam: 8,
      inviteTtlDays: 3,
      emailInvitesPerWorkspacePerHour: 4,
    });
  });

  it('rejects a non-positive team limit', () => {
    expect(() =>
      parseRuntimeConfig({
        ...CLOUD_ENV,
        OPEN_CANVAS_MAX_TEAMS_PER_OWNER: '0',
      }),
    ).toThrow(ConfigError);
  });

  it('gives Pro team workspaces Pro limits and Free teams the free quota message', () => {
    const config = parseRuntimeConfig(CLOUD_ENV);
    expect(resolveWorkspaceLimits(config, 'team', 'pro')).toEqual(
      resolveWorkspaceLimits(config, 'personal', 'pro'),
    );
    expect(resolveWorkspaceLimits(config, 'team', 'free')).toEqual(
      resolveWorkspaceLimits(config, 'personal', 'free'),
    );

    expect(
      formatFreeQuotaUpgradeMessage('Board limit reached.', {
        workspaceKind: 'team',
        workspacePlan: 'free',
      }),
    ).toBe('Board limit reached. Upgrade to Team for higher limits.');
    expect(
      formatFreeQuotaUpgradeMessage('Board limit reached.', {
        workspaceKind: 'guest',
        workspacePlan: 'free',
      }),
    ).toBe('Board limit reached.');
  });
});
