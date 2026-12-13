import { describe, expect, it } from 'vitest';
import { sendWorkspaceInviteEmail } from '../../src/server/email.js';
import { isSafeRelativeReturnTo } from '../../src/server/oauth.js';
import {
  ConfigError,
  parseRuntimeConfig,
  toPublicRuntimeConfig,
} from '../../src/server/runtime-config.js';
import { formatMembershipRevokedReason } from '../../src/server/ws.js';

const CLOUD_ENV = {
  OPEN_CANVAS_MODE: 'cloud',
  OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
  OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
  OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
} as const;

describe('invite returnTo, Resend config, and email helper', () => {
  it('accepts only same-origin relative return paths', () => {
    expect(isSafeRelativeReturnTo('/invite/tok-1')).toBe(true);
    expect(isSafeRelativeReturnTo('/invite/tok-1?next=1')).toBe(true);
    expect(isSafeRelativeReturnTo('//evil.com')).toBe(false);
    expect(isSafeRelativeReturnTo('https://evil.com')).toBe(false);
    expect(isSafeRelativeReturnTo('/\\evil')).toBe(false);
    expect(isSafeRelativeReturnTo('/invite/\u0000tok')).toBe(false);
    expect(isSafeRelativeReturnTo('invite/tok')).toBe(false);
  });

  it('requires Resend key and from address together and rejects CR/LF senders', () => {
    const unset = parseRuntimeConfig(CLOUD_ENV);
    expect(unset.email).toBeNull();
    expect(toPublicRuntimeConfig(unset).invites).toEqual({ emailEnabled: false });

    const configured = parseRuntimeConfig({
      ...CLOUD_ENV,
      OPEN_CANVAS_RESEND_API_KEY: 're_test',
      OPEN_CANVAS_EMAIL_FROM: 'invites@example.com',
      OPEN_CANVAS_RESEND_TIMEOUT_MS: '250',
    });
    expect(configured.email).toMatchObject({
      resendApiKey: 're_test',
      from: 'invites@example.com',
      endpointUrl: 'https://api.resend.com/emails',
      timeoutMs: 250,
    });
    expect(toPublicRuntimeConfig(configured).invites).toEqual({ emailEnabled: true });

    expect(() =>
      parseRuntimeConfig({ ...CLOUD_ENV, OPEN_CANVAS_RESEND_API_KEY: 're_test' }),
    ).toThrow(ConfigError);
    expect(() =>
      parseRuntimeConfig({ ...CLOUD_ENV, OPEN_CANVAS_EMAIL_FROM: 'invites@example.com' }),
    ).toThrow(ConfigError);
    expect(() => parseRuntimeConfig({ ...CLOUD_ENV, OPEN_CANVAS_EMAIL_FROM: '' })).toThrow(
      ConfigError,
    );
    expect(() =>
      parseRuntimeConfig({
        ...CLOUD_ENV,
        OPEN_CANVAS_RESEND_API_KEY: 're_test',
        OPEN_CANVAS_EMAIL_FROM: 'bad\r\nfrom@example.com',
      }),
    ).toThrow(ConfigError);
  });

  it('posts the Resend payload and reports 429 and timeout without throwing', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const ok = await sendWorkspaceInviteEmail({
      apiKey: 're_test',
      from: 'invites@example.com',
      to: 'ada@example.com',
      workspaceName: 'Studio <A>',
      inviteUrl: 'https://app.example.com/invite/tok',
      endpointUrl: 'https://api.resend.com/emails',
      fetchImpl: (async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    expect(ok).toEqual({ sent: true });
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get('authorization')).toBe('Bearer re_test');
    const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, string>;
    expect(body).toMatchObject({
      from: 'invites@example.com',
      to: 'ada@example.com',
      subject: 'Join Studio <A> on Open Canvas',
    });
    expect(body.html).toContain('Studio &lt;A&gt;');
    expect(body.html).toContain('https://app.example.com/invite/tok');
    expect(body.text).toContain('https://app.example.com/invite/tok');

    const limited = await sendWorkspaceInviteEmail({
      apiKey: 're_test',
      from: 'invites@example.com',
      to: 'ada@example.com',
      workspaceName: 'Studio',
      inviteUrl: 'https://app.example.com/invite/tok',
      endpointUrl: 'https://api.resend.com/emails',
      fetchImpl: (async () => new Response('slow down', { status: 429 })) as typeof fetch,
    });
    expect(limited).toEqual({ sent: false, reason: 'rate_limited' });

    const timedOut = await sendWorkspaceInviteEmail({
      apiKey: 're_test',
      from: 'invites@example.com',
      to: 'ada@example.com',
      workspaceName: 'Studio',
      inviteUrl: 'https://app.example.com/invite/tok',
      endpointUrl: 'https://api.resend.com/emails',
      timeoutMs: 20,
      fetchImpl: ((_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason);
          });
        })) as typeof fetch,
    });
    expect(timedOut).toEqual({ sent: false, reason: 'timeout' });
  });

  it('formats WS 4403 membership-revoked close reasons within 123 UTF-8 bytes without splitting code points', () => {
    expect(formatMembershipRevokedReason('Studio')).toBe('Membership revoked:Studio');

    const longAscii = 'A'.repeat(150);
    const asciiReason = formatMembershipRevokedReason(longAscii);
    expect(asciiReason.startsWith('Membership revoked:')).toBe(true);
    expect(Buffer.byteLength(asciiReason, 'utf8')).toBeLessThanOrEqual(123);

    const longMultibyte = '🚀スタジオ'.repeat(30);
    const multibyteReason = formatMembershipRevokedReason(longMultibyte);
    expect(multibyteReason.startsWith('Membership revoked:')).toBe(true);
    expect(Buffer.byteLength(multibyteReason, 'utf8')).toBeLessThanOrEqual(123);
    expect(multibyteReason.includes('\uFFFD')).toBe(false);
  });
});
