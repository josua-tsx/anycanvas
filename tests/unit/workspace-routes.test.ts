import { describe, expect, it } from 'vitest';
import { formatWorkspacePath, parseWorkspaceRoute } from '../../src/client/lib/workspace-routes.js';

describe('workspace-routes', () => {
  it('parses /, /boards, legacy /members -> /boards (openTeamSettings), and /boards/:boardId', () => {
    expect(parseWorkspaceRoute({ pathname: '/' })).toEqual({
      route: { kind: 'root' },
      isLegacyParam: false,
    });
    expect(parseWorkspaceRoute({ pathname: '/boards/' })).toEqual({
      route: { kind: 'boards' },
      isLegacyParam: false,
    });
    expect(parseWorkspaceRoute({ pathname: '/members' })).toEqual({
      route: { kind: 'boards', openTeamSettings: true },
      isLegacyParam: true,
    });
    expect(parseWorkspaceRoute({ pathname: '/boards/abc-123' })).toEqual({
      route: { kind: 'board', boardId: 'abc-123' },
      isLegacyParam: false,
    });
  });

  it('canonicalizes legacy ?board= and #board= parameters', () => {
    expect(parseWorkspaceRoute({ pathname: '/', search: '?board=b1' })).toEqual({
      route: { kind: 'board', boardId: 'b1' },
      isLegacyParam: true,
    });
    expect(parseWorkspaceRoute({ pathname: '/', hash: '#board=b2' })).toEqual({
      route: { kind: 'board', boardId: 'b2' },
      isLegacyParam: true,
    });
  });

  it('ignores /s/:token and /invite/:token standalone routes', () => {
    expect(parseWorkspaceRoute({ pathname: '/s/tok-123' })).toBeNull();
    expect(parseWorkspaceRoute({ pathname: '/invite/inv-456' })).toBeNull();
  });

  it('handles malformed percent-encoding without throwing', () => {
    expect(parseWorkspaceRoute({ pathname: '/boards/%E0%A4%A' })).toEqual({
      route: { kind: 'board', boardId: '%E0%A4%A' },
      isLegacyParam: false,
    });
    expect(parseWorkspaceRoute({ pathname: '/', hash: '#board=%' })).toEqual({
      route: { kind: 'board', boardId: '%' },
      isLegacyParam: true,
    });
  });

  it('formats routes into canonical paths', () => {
    expect(formatWorkspacePath({ kind: 'root' })).toBe('/');
    expect(formatWorkspacePath({ kind: 'boards' })).toBe('/boards');
    expect(formatWorkspacePath({ kind: 'boards', openTeamSettings: true })).toBe('/boards');
    expect(formatWorkspacePath({ kind: 'board', boardId: 'a/b' })).toBe('/boards/a%2Fb');
  });
});
