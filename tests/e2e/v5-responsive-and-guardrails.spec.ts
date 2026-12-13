import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { suppressQuickTour } from './helpers.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-resp-'));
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

test('AC-7 & AC-12: Desktop D01, Tablet T01 overlay drawer (button/backdrop/Escape + focus return), and duplicate/retired control guardrails', async ({
  page,
}) => {
  await suppressQuickTour(page);
  const board = await server.store.createBoard({ name: 'Responsive Board' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
  });

  // Desktop 1280x800
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(server.url);
  await expect(page.getByTestId('boards-sidebar')).toBeVisible();

  // Single-instance & retired-control guardrails (closed menus)
  await expect(page.getByTestId('canvas-top-bar')).toHaveCount(1);
  await expect(page.getByTestId('canvas-bottom-dock')).toHaveCount(1);
  await expect(page.getByTestId('sidebar-briefs-btn')).toHaveCount(0);

  // Help (?) menu guardrail: no theme picker, keeps Quick Tour & Shortcuts
  await page.getByTestId('dock-help-trigger').click();
  await expect(page.getByTestId('help-quick-tour-btn')).toHaveCount(1);
  await expect(page.getByTestId('help-shortcuts-btn')).toHaveCount(1);
  await expect(page.getByTestId('help-theme-dark-btn')).toHaveCount(0);
  await expect(page.getByTestId('help-theme-light-btn')).toHaveCount(0);
  await expect(page.getByTestId('help-theme-system-btn')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // ConnectAgentDrawer guardrail: no inline CloudTokensSection
  await page.getByTestId('agent-status-pill').click();
  const drawer = page.getByTestId('connect-agent-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId('cloud-tokens-section')).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Close Connect Agent drawer' }).click();
  await expect(drawer).toHaveCount(0);

  // Centered Preferences dialog + focus restoration
  const prefsBtn = page.getByTestId('local-preferences-trigger');
  await prefsBtn.click();
  const modal = page.getByTestId('preferences-modal');
  await expect(modal).toBeVisible();
  const modalBox = await modal.boundingBox();
  expect(modalBox).not.toBeNull();
  expect(modalBox!.x).toBeGreaterThanOrEqual(0);
  expect(modalBox!.x + modalBox!.width).toBeLessThanOrEqual(1280);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(prefsBtn).toBeFocused();

  // Tablet 768x1024 (T01): sidebar collapsed by default, opens as overlay drawer
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.getByTestId('boards-sidebar')).toHaveCount(0);
  const expandBtn = page.getByRole('button', { name: 'Expand sidebar' });
  await expect(expandBtn).toBeVisible();

  // 1) Dismiss via close button
  await expandBtn.click();
  await expect(page.getByTestId('boards-sidebar')).toBeVisible();
  await expect(page.getByTestId('sidebar-drawer-backdrop')).toBeVisible();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByTestId('boards-sidebar')).toHaveCount(0);
  await expect(expandBtn).toBeFocused();

  // 2) Dismiss via backdrop click
  await expandBtn.click();
  await expect(page.getByTestId('sidebar-drawer-backdrop')).toBeVisible();
  await page.getByTestId('sidebar-drawer-backdrop').click({ position: { x: 600, y: 500 } });
  await expect(page.getByTestId('boards-sidebar')).toHaveCount(0);
  await expect(expandBtn).toBeFocused();

  // 3) Dismiss via Escape
  await expandBtn.click();
  await expect(page.getByTestId('boards-sidebar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('boards-sidebar')).toHaveCount(0);
  await expect(expandBtn).toBeFocused();
});

test('AC-7: Phone (390x844 and 320x640) renders with zero horizontal overflow and zero clipped controls across shell, Preferences, and O02/E01', async ({
  page,
}) => {
  // Test O02 & E01 on 390x844
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(server.url);

  const onboarding = page.getByTestId('try-first-onboarding');
  await expect(onboarding).toBeVisible();
  const o02Overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(o02Overflow).toBe(false);
  const demoBtnBox = await onboarding.getByTestId('try-first-demo-btn').boundingBox();
  expect(demoBtnBox).not.toBeNull();
  expect(demoBtnBox!.x + demoBtnBox!.width).toBeLessThanOrEqual(390);

  await onboarding.getByTestId('try-first-skip-btn').click();
  const stage = page.getByTestId('empty-board-prompt-stage');
  await expect(stage).toBeVisible();
  const e01Overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(e01Overflow).toBe(false);
  const saveBtnBox = await stage.getByTestId('empty-stage-save-btn').boundingBox();
  expect(saveBtnBox).not.toBeNull();
  expect(saveBtnBox!.x + saveBtnBox!.width).toBeLessThanOrEqual(390);

  // Check shell + Preferences at 390x844 and 320x640
  for (const vp of [
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(vp);
    const shellOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(shellOverflow).toBe(false);

    const topBarBox = await page.getByTestId('canvas-top-bar').boundingBox();
    expect(topBarBox).not.toBeNull();
    expect(topBarBox!.x).toBeGreaterThanOrEqual(0);
    expect(topBarBox!.x + topBarBox!.width).toBeLessThanOrEqual(vp.width);

    await expect
      .poll(async () => {
        const box = await page.getByTestId('canvas-bottom-dock').boundingBox();
        return box ? box.x >= 0 && box.x + box.width <= vp.width : false;
      })
      .toBe(true);

    await page.getByTestId('local-preferences-trigger').click();
    const modal = page.getByTestId('preferences-modal');
    await expect(modal).toBeVisible();
    const modalBox = await modal.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(modalBox!.x).toBeGreaterThanOrEqual(0);
    expect(modalBox!.x + modalBox!.width).toBeLessThanOrEqual(vp.width);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  }
});
