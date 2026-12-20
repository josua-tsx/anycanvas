import { describe, expect, it } from 'vitest';
import { matchSpaRoute } from '../../src/shared/routes.js';

describe('matchSpaRoute', () => {
  it('matches always-valid SPA routes in both local and cloud modes', () => {
    for (const isCloud of [false, true]) {
      expect(matchSpaRoute('/', { isCloud })).toEqual({ kind: 'root' });
      expect(matchSpaRoute('', { isCloud })).toEqual({ kind: 'root' });
      expect(matchSpaRoute('/boards', { isCloud })).toEqual({ kind: 'boards' });
      expect(matchSpaRoute('/boards/', { isCloud })).toEqual({ kind: 'boards' });
      expect(matchSpaRoute('/boards/board-123', { isCloud })).toEqual({
        kind: 'board',
        token: 'board-123',
      });
      expect(matchSpaRoute('/boards/board-123/', { isCloud })).toEqual({
        kind: 'board',
        token: 'board-123',
      });
      expect(matchSpaRoute('/members', { isCloud })).toEqual({ kind: 'members' });
      expect(matchSpaRoute('/members/', { isCloud })).toEqual({ kind: 'members' });
      expect(matchSpaRoute('/s/abc_123-XYZ', { isCloud })).toEqual({
        kind: 'share',
        token: 'abc_123-XYZ',
      });
      expect(matchSpaRoute('/s/abc_123-XYZ/', { isCloud })).toEqual({
        kind: 'share',
        token: 'abc_123-XYZ',
      });
      expect(matchSpaRoute('/invite/tok-99', { isCloud })).toEqual({
        kind: 'invite',
        token: 'tok-99',
      });
      expect(matchSpaRoute('/invite/tok-99/', { isCloud })).toEqual({
        kind: 'invite',
        token: 'tok-99',
      });
    }
  });

  it('gates /upgrade and /admin strictly to cloud mode', () => {
    expect(matchSpaRoute('/upgrade', { isCloud: false })).toEqual({ kind: 'not-found' });
    expect(matchSpaRoute('/upgrade/', { isCloud: false })).toEqual({ kind: 'not-found' });
    expect(matchSpaRoute('/admin', { isCloud: false })).toEqual({ kind: 'not-found' });
    expect(matchSpaRoute('/admin/', { isCloud: false })).toEqual({ kind: 'not-found' });

    expect(matchSpaRoute('/upgrade', { isCloud: true })).toEqual({ kind: 'upgrade' });
    expect(matchSpaRoute('/upgrade/', { isCloud: true })).toEqual({ kind: 'upgrade' });
    expect(matchSpaRoute('/admin', { isCloud: true })).toEqual({ kind: 'admin' });
    expect(matchSpaRoute('/admin/', { isCloud: true })).toEqual({ kind: 'admin' });
  });

  it('treats unknown and nested paths as not-found', () => {
    for (const path of [
      '/foo',
      '/wp-admin',
      '/admin/settings',
      '/admin/payments',
      '/upgrade/checkout',
      '/boards/a/b',
      '/members/extra',
      '/s/bad!token',
      '/s/',
      '/invite/',
      '/index.html',
      '//',
    ]) {
      expect(matchSpaRoute(path, { isCloud: true })).toEqual({ kind: 'not-found' });
      expect(matchSpaRoute(path, { isCloud: false })).toEqual({ kind: 'not-found' });
    }
  });
});
