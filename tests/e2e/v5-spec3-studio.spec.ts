import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
import { suppressQuickTour } from './helpers.js';

function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-spec3-'));
  server = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
  });
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test.describe('Open Canvas v5 — Spec 3 Studio Overhaul', () => {
  test('S01/T07: Design System full-stage compare, apply, reload persistence, undo, and phone layout', async ({
    page,
  }) => {
    await suppressQuickTour(page);
    const board = await server.store.createBoard({
      name: 'Fieldnotes',
      tokensCss: ':root {\n  --bg: #ffffff;\n  --text: #142033;\n  --space-unit: 8px;\n}',
    });
    await server.store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main style="background: var(--bg); color: var(--text); padding: var(--space-unit);">Hello Fieldnotes</main>',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(server.url);
    await page.getByTestId('sidebar-design-system-btn').click();
    await expect(page.getByTestId('design-system-panel')).toBeVisible();

    // Styles tab groups tokens and shows screen usage
    await expect(page.getByTestId('ds-token-row---bg')).toContainText('Used on 1 screen');
    const textInput = page.getByLabel('--text value');
    await textInput.fill('#cccccc');

    // Live WCAG contrast warning surfaces
    await expect(page.getByTestId('ds-contrast-warning')).toBeVisible();

    // Compare scrubber & Review -> Apply
    await page.getByTestId('ds-compare-toggle').click();
    await expect(page.getByTestId('ds-compare-scrubber')).toBeVisible();
    await page.getByTestId('ds-review-btn').click();
    await expect(page.getByTestId('ds-review-view')).toBeVisible();
    await page.getByTestId('ds-review-apply-btn').click();

    await expect(page.getByTestId('ds-undo-apply-btn')).toBeVisible();
    await page.reload();
    await page.getByTestId('sidebar-design-system-btn').click();
    await expect(page.getByLabel('--text value')).toHaveValue('#cccccc');

    // Phone T07 responsive check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('design-system-panel')).toBeHidden();
  });

  test('S07-S12: Blueprints & Import stage into Review, single Save guidelines, and segmented Assets with two-tap remove', async ({
    page,
  }) => {
    await suppressQuickTour(page);
    const board = await server.store.createBoard({ name: 'Sources Board' });
    await server.store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main><h1>Home</h1></main>',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(server.url);
    await page.getByTestId('sidebar-design-system-btn').click();

    // S07: 4 visual blueprint cards -> Preview -> Review & Compare -> Apply
    await page.getByTestId('ds-tab-sources').click();
    await expect(page.locator('[data-testid^="ds-blueprint-card-"]')).toHaveCount(4);
    await page.getByTestId('ds-blueprint-card-mobile-app').click();
    await page.getByTestId('apply-preset-btn').click();
    await expect(page.getByTestId('ds-review-view')).toBeVisible();
    await page.getByTestId('ds-review-apply-btn').click();

    // S08: Live browser-safe token import (reject JS, accept CSS into Review & Compare)
    await page.getByTestId('ds-tab-sources').click();
    const importArea = page.getByTestId('ds-import-tokens-textarea');
    await importArea.fill('export default { theme: {} }');
    await expect(page.getByTestId('ds-import-error')).toBeVisible();
    await expect(page.getByTestId('ds-import-compare-btn')).toBeDisabled();

    await importArea.fill(':root { --oc-brand: #183a30; }');
    await expect(page.getByTestId('ds-import-matches')).toContainText('--oc-brand');
    await page.getByTestId('ds-import-compare-btn').click();
    await expect(page.getByTestId('ds-review-view')).toBeVisible();
    await page.getByTestId('ds-review-apply-btn').click();

    // S10: Single Save guidelines button + reload persistence
    await page.getByTestId('ds-tab-guidelines').click();
    await expect(page.getByRole('button', { name: /save guidelines/i })).toHaveCount(1);
    const saveBtn = page.getByTestId('ds-save-guidelines-btn');
    await expect(saveBtn).toBeDisabled();
    await page.getByTestId('ds-guidelines-textarea').fill('# Fieldnotes\n\nUse Forest on Paper.');
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();
    await expect(saveBtn).toBeDisabled();

    // S11/S12: Segmented References | Fonts + attach & two-tap remove
    await page.getByTestId('ds-tab-assets').click();
    await expect(page.getByTestId('ds-assets-tab-references')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByTestId('upload-reference-file').setInputFiles({
      name: 'notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Reference notes'),
    });
    await expect(page.getByTestId('board-references-list')).toContainText('notes.md');
    const removeBtn = page.locator('[data-testid^="ds-remove-ref-"]').first();
    await expect(removeBtn).toHaveText('Remove');
    await removeBtn.click();
    await expect(removeBtn).toHaveText('Confirm');
    await removeBtn.click();
    await expect(page.getByTestId('board-references-list')).toHaveCount(0);

    await page.getByTestId('ds-assets-tab-fonts').click();
    await expect(page.getByTestId('ds-assets-tab-fonts')).toHaveAttribute('aria-pressed', 'true');
  });

  test('AH01-AH07: Agent Hub setup/verify failure & retry, phone bottom sheet, and Copy Board ID in BoardSwitcherMenu', async ({
    page,
  }) => {
    await suppressQuickTour(page);
    const board = await server.store.createBoard({ name: 'Agent Board' });
    await server.store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main><h1>Home</h1></main>',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(server.url);

    // Copy Board ID lives in BoardSwitcherMenu, NOT in Agent Hub footer
    await page.getByTestId('board-switcher-button').click();
    await expect(page.getByTestId('board-menu-copy-id-btn')).toBeVisible();
    await page.keyboard.press('Escape');

    // Open Agent Hub
    await page.getByTestId('agent-status-pill').click();
    const drawer = page.getByTestId('connect-agent-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('button', { name: /copy board id/i })).toHaveCount(0);

    // Setup 3-step flow -> real verify fails when 0 sessions exist -> Retry succeeds when tracker registers session
    await page.getByTestId('agent-hub-choose-cursor').click();
    await expect(page.getByTestId('connect-agent-mcp-url')).toBeVisible();
    await page.getByTestId('agent-hub-setup-continue-btn').click();
    await page.getByTestId('agent-hub-verify-btn').click();
    await expect(page.getByTestId('agent-hub-verify-error')).toBeVisible();

    server.agentActivity.registerSession('sess-e2e-1', 'Cursor');
    await page.getByTestId('agent-hub-verify-btn').click();
    await expect(page.getByTestId('agent-hub-status-badge')).toHaveText('Connected');

    // Phone AH07 bottom sheet check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('CM01-CM02: Comments empty states, collapsible Resolved (N), Reopen preserving coordinates, and owner/guest pin focus parity', async ({
    page,
  }) => {
    await suppressQuickTour(page);
    const board = await server.store.createBoard({ name: 'Comments Board' });
    const artboard = await server.store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main><h1>Home</h1></main>',
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(server.url);

    // CM01: Empty state
    await page.getByTestId('sidebar-comments-btn').click();
    await expect(page.getByTestId('comments-empty-state')).toContainText('No comments yet');

    // Create a comment via store, resolve it, then reopen via UI
    const comment = await server.store.createComment({
      artboardId: artboard.id,
      selector: 'h1',
      elementSnippet: '<h1>Home</h1>',
      xPct: 35,
      yPct: 40,
      body: 'Adjust heading tracking',
    });

    await page.reload();
    await page.getByTestId('sidebar-comments-btn').click();
    await expect(page.getByTestId(`comment-item-${comment.id}`)).toBeVisible();

    // Resolve -> moves into collapsible Resolved (1) and shows All comments resolved empty state
    await page
      .getByTestId(`comment-item-${comment.id}`)
      .getByRole('button', { name: 'Resolve comment' })
      .click();
    await expect(page.getByTestId('comments-empty-state')).toContainText('All comments resolved');
    const disclosure = page.getByTestId('comments-resolved-disclosure');
    await expect(disclosure).toBeVisible();
    await expect(disclosure).toHaveAttribute('open', '');

    // CM02: Reopen -> restores pin with original coordinates and focuses it
    await page.getByTestId(`reopen-comment-${comment.id}`).click();
    await expect(page.getByTestId('comments-resolved-disclosure')).toHaveCount(0);
    const reopenedPin = page.getByTestId(`comment-pin-${comment.id}`);
    await expect(reopenedPin).toBeVisible();
    await expect(page.getByTestId('comment-pin-popover')).toBeVisible();

    const storedAfter = (await server.store.listComments(board.id)).find(
      (c) => c.id === comment.id,
    );
    expect(storedAfter?.status).toBe('open');
    expect(storedAfter?.xPct).toBe(35);
    expect(storedAfter?.yPct).toBe(40);

    // Dismiss and re-click owner pin -> focuses & opens popover
    await page.getByRole('button', { name: 'Close comment popover' }).click();
    await expect(page.getByTestId('comment-pin-popover')).toBeHidden();
    await reopenedPin.click();
    await expect(page.getByTestId('comment-pin-popover')).toBeVisible();
  });

  test('Cloud guest share pin focus parity & S09 hidden in cloud mode', async ({ page }) => {
    const cloudTemp = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-spec3-cloud-'));
    const port = await reserveEphemeralPort();
    const cloudServer = await startCanvasServer({
      port,
      host: '127.0.0.1',
      dbPath: join(cloudTemp, 'canvas.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });

    try {
      const session = createCloudTestSession(cloudServer.authStore, {
        providerUserId: 'v5-spec3-owner',
        email: 'owner@example.com',
        name: 'Owner',
      });
      const board = await cloudServer.store.createBoard({
        name: 'Shared Cloud Board',
        workspaceId: session.workspace.id,
      });
      const artboard = await cloudServer.store.createArtboard({
        boardId: board.id,
        title: 'Home',
        html: '<main><h1>Shared</h1></main>',
      });
      const comment = await cloudServer.store.createComment({
        artboardId: artboard.id,
        selector: 'h1',
        elementSnippet: '<h1>Shared</h1>',
        xPct: 40,
        yPct: 45,
        body: 'Check mobile spacing',
      });
      const share = await cloudServer.store.upsertBoardShare(board.id, {
        enabled: true,
        allowComments: true,
      });

      // Guest share pin click focuses & opens read-only popover
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${cloudServer.url}/s/${share.token}`);
      await expect(page.getByTestId(`comment-pin-${comment.id}`)).toBeVisible();
      await page.getByTestId(`comment-pin-${comment.id}`).click();
      const guestPopover = page.getByTestId('comment-pin-popover');
      await expect(guestPopover).toBeVisible();
      await expect(
        guestPopover.getByRole('button', { name: 'Resolve pinned comment' }),
      ).toHaveCount(0);

      // Owner in cloud mode does NOT see S09 local project section
      await suppressQuickTour(page);
      await page.context().addCookies([
        {
          name: 'oc_session',
          value: session.sessionId,
          domain: '127.0.0.1',
          path: '/',
        },
      ]);
      await page.goto(cloudServer.url);
      await page.getByTestId('sidebar-design-system-btn').click();
      await page.getByTestId('ds-tab-sources').click();
      await expect(page.getByTestId('ds-local-project-section')).toHaveCount(0);
    } finally {
      await cloudServer.close();
      rmSync(cloudTemp, { recursive: true, force: true });
    }
  });

  test('AC-9: Cross-viewport duplicate-control & retired-control guardrails (Desktop, Tablet, Phone)', async ({
    page,
  }) => {
    await suppressQuickTour(page);
    const board = await server.store.createBoard({
      name: 'Guardrail Board',
      tokensCss: ':root { --oc-brand: #0369a1; }',
    });
    const art = await server.store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main><h1>Home</h1></main>',
    });
    const c = await server.store.createComment({
      artboardId: art.id,
      selector: 'h1',
      elementSnippet: '<h1>Home</h1>',
      xPct: 50,
      yPct: 50,
      body: 'Resolved note',
    });
    await server.store.resolveComment(c.id);

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(server.url);

      // Open sidebar drawer on Tablet/Phone if collapsed
      const expandBtn = page.getByRole('button', { name: 'Expand sidebar' });
      if (await expandBtn.isVisible().catch(() => false)) {
        await expandBtn.click();
      }

      // Single Copy Board ID in BoardSwitcherMenu
      await page.getByTestId('board-switcher-button').click();
      await expect(page.getByTestId('board-menu-copy-id-btn')).toHaveCount(1);
      await page.keyboard.press('Escape');

      // Agent Hub has zero Copy Board ID buttons
      if (await expandBtn.isVisible().catch(() => false)) {
        await expandBtn.click();
      }
      await page.getByTestId('agent-status-pill').click();
      await expect(
        page.getByTestId('connect-agent-drawer').getByRole('button', { name: /copy board id/i }),
      ).toHaveCount(0);
      if (vp.width === 390) {
        const hubOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(hubOverflow).toBe(false);
      }
      await page.keyboard.press('Escape');

      // Comments retires legacy 3-tab filter bar & uses Resolved (N) disclosure
      if (await expandBtn.isVisible().catch(() => false)) {
        await expandBtn.click();
      }
      await page.getByTestId('sidebar-comments-btn').click();
      const collapseBtn = page.getByRole('button', { name: 'Collapse sidebar' });
      if (vp.width < 1024 && (await collapseBtn.isVisible().catch(() => false))) {
        await collapseBtn.click();
      }
      await expect(page.getByTestId('comments-resolved-disclosure')).toHaveCount(1);
      await expect(
        page.getByTestId('comments-panel').getByRole('button', { name: /^All$/ }),
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Close Comments panel' }).click();

      // Design System Guidelines has strictly 1 Save guidelines button
      if (await expandBtn.isVisible().catch(() => false)) {
        await expandBtn.click();
      }
      await page.getByTestId('sidebar-design-system-btn').click();
      await page.getByTestId('ds-tab-guidelines').click();
      await expect(page.getByRole('button', { name: /save guidelines/i })).toHaveCount(1);
      await expect(page.getByRole('button', { name: /save design system/i })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
  });
});
