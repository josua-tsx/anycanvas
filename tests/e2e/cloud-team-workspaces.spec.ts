import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { suppressQuickTour } from './helpers.js';

function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to reserve ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

const PEOPLE = [
  { id: 1, login: 'alice', name: 'Alice', email: 'alice@example.com' },
  { id: 2, login: 'bob', name: 'Bob', email: 'bob@example.com' },
];

async function startMockGitHubIdp(): Promise<{
  endpoints: OAuthEndpointsConfig;
  close: () => Promise<void>;
}> {
  const issuedCodes = new Map<
    string,
    { codeChallenge: string; redirectUri: string; person: (typeof PEOPLE)[number] }
  >();
  const accessTokens = new Map<string, (typeof PEOPLE)[number]>();
  let seq = 0;

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url.pathname === '/github/authorize') {
      const state = url.searchParams.get('state') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const codeChallenge = url.searchParams.get('code_challenge') ?? '';
      const code = `gh-team-${++seq}`;
      const person = PEOPLE[Math.min(seq - 1, PEOPLE.length - 1)] ?? PEOPLE[0];
      issuedCodes.set(code, { codeChallenge, redirectUri, person });
      const callbackUrl = new URL(redirectUri);
      callbackUrl.searchParams.set('code', code);
      callbackUrl.searchParams.set('state', state);
      res.writeHead(302, { Location: callbackUrl.toString() });
      res.end();
      return;
    }
    if (method === 'POST' && url.pathname === '/github/token') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code = params.get('code') ?? '';
        const verifier = params.get('code_verifier') ?? '';
        const redirectUri = params.get('redirect_uri') ?? '';
        const issued = issuedCodes.get(code);
        if (
          !issued ||
          issued.redirectUri !== redirectUri ||
          computePkceChallenge(verifier) !== issued.codeChallenge
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        issuedCodes.delete(code);
        const accessToken = `gh-access-${code}`;
        accessTokens.set(accessToken, issued.person);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: accessToken }));
      });
      return;
    }
    if (method === 'GET' && url.pathname === '/github/user') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const matched = accessTokens.get(token) ?? PEOPLE[0];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: matched.id,
          login: matched.login,
          name: matched.name,
          email: matched.email,
          avatar_url: null,
        }),
      );
      return;
    }
    if (method === 'GET' && url.pathname === '/github/user/emails') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const matched = accessTokens.get(token) ?? PEOPLE[0];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ email: matched.email, primary: true, verified: true }]));
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    endpoints: {
      github: {
        authorizeUrl: `${baseUrl}/github/authorize`,
        tokenUrl: `${baseUrl}/github/token`,
        userUrl: `${baseUrl}/github/user`,
        emailsUrl: `${baseUrl}/github/user/emails`,
      },
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

async function startMockResend(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if ((req.method ?? 'GET').toUpperCase() === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'email_1' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}/emails`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

test('team switcher, invite, viewer chrome, tokens, presence, and removal', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-team-e2e-'));
  const idp = await startMockGitHubIdp();
  const resend = await startMockResend();
  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'cloud.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_GUEST_ENABLED: 'false',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
      OPEN_CANVAS_RESEND_API_KEY: 're_test',
      OPEN_CANVAS_EMAIL_FROM: 'Canvas <canvas@example.com>',
      OPEN_CANVAS_RESEND_API_URL: resend.url,
    },
  });
  const handles: CanvasServerHandle[] = [server];
  try {
    await suppressQuickTour(page);
    await page.goto(server.url);
    await page.getByTestId('sign-in-github-btn').click();
    await expect(page.getByTestId('workspace-switcher')).toBeVisible();
    await page.getByTestId('workspace-switcher').click();
    await page.getByTestId('create-team-btn').click();
    await page.getByTestId('create-team-name').fill('Studio');
    await page.getByTestId('create-team-submit').click();
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(page.getByTestId('workspace-switcher')).toContainText('Studio');

    await page.getByTestId('gallery-empty-invite-btn').click();
    await expect(page.getByTestId('invite-teammates-modal')).toBeVisible();
    await page.getByTestId('invite-delivery-email').click();
    await page.getByTestId('invite-role-select').selectOption('editor');
    await page.getByTestId('invite-email-input').fill('bob@example.com');
    await page.getByTestId('invite-submit-btn').click();
    await expect(page.getByTestId('invite-email-input')).toHaveValue('');

    await page.getByTestId('invite-delivery-link').click();
    await page.getByTestId('invite-role-select').selectOption('editor');
    const inviteResponse = page.waitForResponse(
      (response) => response.url().includes('/invites') && response.request().method() === 'POST',
    );
    await page.getByTestId('invite-submit-btn').click();
    const inviteJson = (await (await inviteResponse).json()) as { inviteUrl: string };
    await page
      .getByTestId('invite-teammates-modal')
      .getByRole('button', { name: 'Done', exact: true })
      .click();

    const bobContext = await browser.newContext();
    const bob = await bobContext.newPage();
    await suppressQuickTour(bob);
    await bob.goto(inviteJson.inviteUrl);
    await bob.getByTestId('invite-sign-in-github').click();
    await expect(bob.getByTestId('invite-join-btn')).toBeVisible();
    await bob.getByTestId('invite-join-btn').click();
    await expect(bob.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(bob.getByTestId('workspace-switcher')).toContainText('Studio');

    const created = await page.evaluate(async () => {
      const meRes = await fetch('/api/auth/me');
      const me = (await meRes.json()) as { workspace?: { kind?: string } };
      if (me.workspace?.kind !== 'team') {
        throw new Error(`Alice is in ${me.workspace?.kind ?? 'no'} workspace, not the team.`);
      }
      const boardRes = await fetch('/api/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Home' }),
      });
      const boardJson = (await boardRes.json()) as { board: { id: string } };
      const artRes = await fetch(`/api/boards/${boardJson.board.id}/artboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Hero',
          html: '<main>Hello</main>',
          x: 80,
          y: 80,
          width: 1280,
          height: 800,
        }),
      });
      const artJson = (await artRes.json()) as { artboard: { id: string } };
      return { boardId: boardJson.board.id, artboardId: artJson.artboard.id };
    });
    await expect
      .poll(async () =>
        bob.evaluate(async (boardId) => {
          const response = await fetch('/api/boards');
          const json = (await response.json()) as { boards?: Array<{ id: string }> };
          return (json.boards ?? []).some((board) => board.id === boardId);
        }, created.boardId),
      )
      .toBe(true);
    await page.goto(`${server.url}/#board=${created.boardId}`);
    await page.reload();
    await bob.goto(`${server.url}/#board=${created.boardId}`);
    await bob.reload();
    await expect(page.getByTestId(`artboard-frame-${created.artboardId}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(bob.getByTestId(`artboard-frame-${created.artboardId}`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId('presence-avatar-stack')).toBeVisible();
    await expect(bob.getByTestId('presence-avatar-stack')).toBeVisible();
    await expect(bob.locator('span[data-testid^="presence-avatar-"]')).toHaveAttribute(
      'title',
      /Alice · owner/,
    );

    await expect(bob.getByTestId(`artboard-editing-badge-${created.artboardId}`)).toHaveCount(0);

    const handle = page.getByTestId(`artboard-drag-handle-${created.artboardId}`);
    const box = await handle.boundingBox();
    if (!box) {
      throw new Error('Artboard handle was not visible');
    }
    await page.mouse.move(box.x + 24, box.y + 12);
    await page.mouse.down();
    await expect(bob.getByTestId(`artboard-editing-badge-${created.artboardId}`)).toContainText(
      'Alice editing',
    );
    await page.mouse.up();
    await expect(bob.getByTestId(`artboard-editing-badge-${created.artboardId}`)).toHaveCount(0);

    await page.getByTestId('account-menu-btn').click();
    await page.getByTestId('account-menu-tokens-btn').click();
    await page.getByTestId('pat-label-input').fill('Alice agent');
    await page.getByTestId('pat-create-btn').click();
    await expect(page.getByTestId('pat-list')).toContainText('Alice agent');
    await page.getByTestId('workspace-tokens-close-btn').click();

    await bob.getByTestId('account-menu-btn').click();
    await bob.getByTestId('account-menu-tokens-btn').click();
    await bob.getByTestId('pat-label-input').fill('Bob agent');
    await bob.getByTestId('pat-create-btn').click();
    await expect(bob.getByTestId('pat-list')).toContainText('Bob agent');
    await bob.getByTestId('workspace-tokens-close-btn').click();

    await page.getByTestId('account-menu-btn').click();
    await page.getByTestId('account-menu-tokens-btn').click();
    await expect(page.getByTestId('pat-list')).toContainText('Bob');
    await page
      .getByTestId('pat-list')
      .locator('li', { hasText: 'Bob' })
      .getByRole('button', { name: /Revoke/ })
      .click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(page.getByTestId('pat-list')).not.toContainText('Bob agent');
    await page.getByTestId('workspace-tokens-close-btn').click();

    await page.getByTestId('workspace-switcher').click();
    await page.getByTestId('open-team-members').click();
    await expect(page.getByTestId('workspace-members-view')).toBeVisible();
    await page.locator('[data-testid^="member-role-btn-"]').click();
    await page.locator('[data-testid^="member-set-role-viewer-"]').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(bob.getByTestId('dock-radial-add-btn')).toHaveCount(0);
    await expect(bob.getByTestId('share-popover-btn')).toHaveCount(0);
    await expect(page.getByTestId('dock-radial-add-btn')).toBeVisible();
    const removedResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' && response.url().includes('/members/'),
    );
    await page.locator('[data-testid^="member-role-btn-"]').click();
    await page.locator('[data-testid^="member-remove-"]').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    expect((await removedResponse).status()).toBe(200);
    await expect(bob.getByTestId('access-recovery-screen')).toBeVisible({ timeout: 10_000 });
    await expect(bob.getByTestId('access-recovery-screen')).toHaveAttribute(
      'data-recovery-reason',
      'revoked',
    );
    await bob.getByTestId('recovery-home-btn').click();
    await expect(bob.getByTestId('workspace-switcher')).toContainText("Bob's Workspace", {
      timeout: 10_000,
    });
    await bobContext.close();
  } finally {
    while (handles.length > 0) {
      await handles.pop()?.close();
    }
    await idp.close();
    await resend.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('local mode and guest sessions hide team chrome', async ({ page }) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-team-e2e-local-'));
  const local = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'local.db'),
  });
  try {
    await suppressQuickTour(page);
    await page.goto(local.url);
    await expect(page.getByTestId('canvas-viewport')).toBeVisible();
    await expect(page.getByTestId('workspace-switcher')).toHaveCount(0);
  } finally {
    await local.close();
  }

  const guestPort = await reserveEphemeralPort();
  const guest = await startCanvasServer({
    port: guestPort,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'guest.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_GUEST_ENABLED: 'true',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${guestPort}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });
  try {
    await page.context().clearCookies();
    await page.goto(guest.url);
    await expect(page.getByTestId('canvas-viewport')).toBeVisible();
    await expect(page.getByTestId('workspace-switcher')).toHaveCount(0);
  } finally {
    await guest.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
