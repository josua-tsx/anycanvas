import { expect, test } from '@playwright/test';
import type { Artboard, Board, BoardPage, BoardSection } from '../../src/shared/types.js';
import {
  blockExternalNetwork,
  startTestCanvasServer,
  suppressQuickTour,
  trackPageErrors,
} from './helpers.js';

let cleanup: (() => Promise<void>) | null = null;

test.afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = null;
  }
});

test('AC-1 & AC-2: page switching unmounts inactive screens, keeps shared tokens, CRUD, Move to page + Undo/Redo, and confirm delete', async ({
  page,
}) => {
  const ctx = await startTestCanvasServer('oc-pages-ac1-ac2-');
  cleanup = ctx.cleanup;
  const { server } = ctx;

  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);
  const errors = trackPageErrors(page);

  const boardRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Pages Board', tokensCss: ':root { --brand-accent: #123456; }' },
  });
  const { board } = (await boardRes.json()) as { board: Board };

  const pagesRes = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
  const { pages: initialPages } = (await pagesRes.json()) as { pages: BoardPage[] };
  const page1 = initialPages[0]!;

  const artRes = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page1.id,
      title: 'Home Screen',
      x: 120,
      y: 120,
      width: 390,
      height: 700,
      viewportPreset: 'mobile',
      html: '<main><h1 style="color: var(--brand-accent)">Home</h1></main>',
    },
  });
  const { artboard: homeArt } = (await artRes.json()) as { artboard: Artboard };

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toBeVisible();

  // Single remaining page cannot be deleted from UI (via ··· menu)
  await page.getByTestId(`sidebar-page-menu-btn-${page1.id}`).click();
  await expect(page.getByTestId(`sidebar-page-delete-btn-${page1.id}`)).toBeDisabled();
  await page.keyboard.press('Escape');

  // Create Page 2 via sidebar
  await page.getByTestId('sidebar-add-page-btn').click();
  await expect
    .poll(async () => {
      const res = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
      const data = (await res.json()) as { pages: BoardPage[] };
      return data.pages.length;
    })
    .toBe(2);

  const afterCreateRes = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
  const { pages: twoPages } = (await afterCreateRes.json()) as { pages: BoardPage[] };
  const page2 = twoPages.find((p) => p.id !== page1.id)!;

  // Rename Page 2 via ··· menu
  await page.getByTestId(`sidebar-page-menu-btn-${page2.id}`).click();
  await page.getByTestId(`sidebar-page-rename-btn-${page2.id}`).click();
  const renameInput = page.getByTestId(`sidebar-page-rename-input-${page2.id}`);
  await renameInput.fill('Checkout');
  await renameInput.press('Enter');
  await expect(page.getByTestId(`sidebar-page-btn-${page2.id}`)).toContainText('Checkout');

  // Reorder Checkout above Page 1 via ··· menu
  await page.getByTestId(`sidebar-page-menu-btn-${page2.id}`).click();
  await page.getByTestId(`sidebar-page-move-up-${page2.id}`).click();
  await expect
    .poll(async () => {
      const res = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
      const data = (await res.json()) as { pages: BoardPage[] };
      return data.pages[0]?.id;
    })
    .toBe(page2.id);

  // Switch back to Page 1 -> reload persistence check
  await page.reload();
  await expect(page.getByTestId(`sidebar-page-btn-${page2.id}`)).toContainText('Checkout');
  await page.getByTestId(`sidebar-page-btn-${page1.id}`).click();
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toBeVisible();

  // Move Home Screen to Checkout via screen ··· menu -> Move to page submenu
  await page.getByTestId(`sidebar-screen-menu-btn-${homeArt.id}`).click();
  await page.getByTestId(`sidebar-screen-menu-move-${homeArt.id}`).click();
  await page.getByTestId(`sidebar-screen-move-option-${homeArt.id}-${page2.id}`).click();

  // Wait for move to settle -> Home Screen is unmounted on Page 1
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toHaveCount(0);

  // AC-1: Switch to Checkout -> Home Screen mounts and keeps shared tokens
  await page.getByTestId(`sidebar-page-btn-${page2.id}`).click();
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toBeVisible();
  const iframeColor = await page
    .getByTestId(`artboard-frame-${homeArt.id}`)
    .locator('iframe')
    .contentFrame()
    .locator('h1')
    .evaluate((el) => getComputedStyle(el).color);
  expect(iframeColor).toBe('rgb(18, 52, 86)');

  // AC-10: Undo page move restores Home Screen to Page 1; Redo moves it back to Checkout
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toHaveCount(0);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toBeVisible();

  // Delete non-empty Checkout page via ··· menu -> confirm dialog text matches spec
  await page.getByTestId(`sidebar-page-menu-btn-${page2.id}`).click();
  await page.getByTestId(`sidebar-page-delete-btn-${page2.id}`).click();
  await expect(page.getByText("Delete 'Checkout' and its 1 screen?")).toBeVisible();
  await page.getByTestId('confirm-dialog-confirm').click();

  await expect(page.getByTestId(`sidebar-page-row-${page2.id}`)).toHaveCount(0);
  await page.getByTestId(`sidebar-page-menu-btn-${page1.id}`).click();
  await expect(page.getByTestId(`sidebar-page-delete-btn-${page1.id}`)).toBeDisabled();
  await page.keyboard.press('Escape');
  errors.assertNoErrors();
});

test('AC-3, AC-4 & AC-10: drag-to-draw section (cancel/clamp), explicit rename, 6-swatch color + reload, Undo/Redo, and Group/Ungroup', async ({
  page,
}) => {
  const ctx = await startTestCanvasServer('oc-sections-ac3-ac4-');
  cleanup = ctx.cleanup;
  const { server } = ctx;

  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);
  const errors = trackPageErrors(page);

  const boardRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Sections Board' },
  });
  const { board } = (await boardRes.json()) as { board: Board };

  const pagesRes = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
  const { pages } = (await pagesRes.json()) as { pages: BoardPage[] };
  const page1 = pages[0]!;

  const a1Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page1.id,
      title: 'Step One',
      x: 100,
      y: 120,
      width: 260,
      height: 240,
      viewportPreset: 'mobile',
      html: '<main>One</main>',
    },
  });
  const { artboard: art1 } = (await a1Res.json()) as { artboard: Artboard };

  const a2Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page1.id,
      title: 'Step Two',
      x: 480,
      y: 120,
      width: 260,
      height: 240,
      viewportPreset: 'mobile',
      html: '<main>Two</main>',
    },
  });
  const { artboard: art2 } = (await a2Res.json()) as { artboard: Artboard };

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${art1.id}`)).toBeVisible();

  const stage = page.getByTestId('canvas-viewport');
  const stageBox = (await stage.boundingBox())!;
  const art2Box = (await page.getByTestId(`artboard-frame-${art2.id}`).boundingBox())!;
  const startX = Math.min(
    stageBox.x + stageBox.width - 140,
    Math.round(art2Box.x + art2Box.width + 48),
  );
  const startY = Math.max(stageBox.y + 120, Math.round(art2Box.y));

  // AC-3: Press S and drag < 40px -> canceled without creating a section
  await page.keyboard.press('s');
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 20, startY + 20, { steps: 3 });
  await page.mouse.up();
  expect(
    (
      (await (await page.request.get(`${server.url}/api/boards/${board.id}/sections`)).json()) as {
        sections: BoardSection[];
      }
    ).sections.length,
  ).toBe(0);

  // AC-3: Press S, drag, and hit Escape -> canceled without creating a section
  await page.keyboard.press('s');
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 120, startY + 120, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(
    (
      (await (await page.request.get(`${server.url}/api/boards/${board.id}/sections`)).json()) as {
        sections: BoardSection[];
      }
    ).sections.length,
  ).toBe(0);

  // AC-3: Press S and drag >= 40px but < 240x200 -> clamped to 240x200
  await page.keyboard.press('s');
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 80, startY + 70, { steps: 5 });
  await page.mouse.up();

  await expect
    .poll(async () => {
      const res = await page.request.get(`${server.url}/api/boards/${board.id}/sections`);
      const data = (await res.json()) as { sections: BoardSection[] };
      return data.sections.length;
    })
    .toBe(1);

  const createdSecRes = await page.request.get(`${server.url}/api/boards/${board.id}/sections`);
  const { sections: createdSecs } = (await createdSecRes.json()) as { sections: BoardSection[] };
  const drawn = createdSecs[0]!;
  expect(drawn.width).toBeGreaterThanOrEqual(240);
  expect(drawn.height).toBeGreaterThanOrEqual(200);

  // AC-4: Explicit Rename button + 6-swatch color picker -> persist across reload
  await test.step('rename and pick mint color', async () => {
    await page.getByTestId(`section-pill-${drawn.id}`).click({ timeout: 3000 });
    await page.getByTestId(`section-rename-btn-${drawn.id}`).click({ timeout: 3000 });
    const titleInput = page.getByTestId(`section-title-input-${drawn.id}`);
    await titleInput.fill('Onboarding');
    await titleInput.press('Enter');
    await expect(page.getByTestId(`section-title-${drawn.id}`)).toHaveText('Onboarding', {
      timeout: 3000,
    });

    await page.getByTestId(`section-color-btn-${drawn.id}`).click({ timeout: 3000 });
    await expect(page.getByTestId(`section-color-picker-${drawn.id}`)).toBeVisible({
      timeout: 3000,
    });
    await page.getByTestId(`section-color-swatch-${drawn.id}-mint`).click({ timeout: 3000 });
    await expect(page.getByTestId(`canvas-section-${drawn.id}`)).toHaveAttribute(
      'data-section-color',
      'mint',
      { timeout: 3000 },
    );
  });

  await test.step('reload persistence', async () => {
    await page.reload();
    await expect(page.getByTestId(`section-title-${drawn.id}`)).toHaveText('Onboarding');
    await expect(page.getByTestId(`canvas-section-${drawn.id}`)).toHaveAttribute(
      'data-section-color',
      'mint',
    );
  });

  // AC-10: Undo color change
  await test.step('undo color change', async () => {
    await page.getByTestId(`section-pill-${drawn.id}`).click();
    await page.getByTestId(`section-color-btn-${drawn.id}`).click();
    const patchDone = page.waitForResponse(
      (res) =>
        res.url().includes(`/sections/${drawn.id}`) &&
        res.request().method() === 'PATCH' &&
        res.ok(),
    );
    await page.getByTestId(`section-color-swatch-${drawn.id}-rose`).click();
    await patchDone;
    await expect(page.getByTestId(`canvas-section-${drawn.id}`)).toHaveAttribute(
      'data-section-color',
      'rose',
    );
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect(page.getByTestId(`canvas-section-${drawn.id}`)).toHaveAttribute(
      'data-section-color',
      'mint',
    );
  });

  // AC-3: Multi-select 2 screens -> Group in Section -> toggles to Ungroup -> leaves screens intact
  await test.step('multi-select group and ungroup', async () => {
    await page.getByTestId(`artboard-shield-${art1.id}`).click();
    await page.getByTestId(`artboard-shield-${art2.id}`).click({ modifiers: ['Shift'] });
    const groupBtn = page.getByTestId('selection-group-ungroup-btn');
    await expect(groupBtn).toContainText('Group in Section');
    await groupBtn.click();

    await expect(groupBtn).toContainText('Ungroup');
    await groupBtn.click();

    // Screens remain intact on the page after Ungroup
    await expect(page.getByTestId(`artboard-frame-${art1.id}`)).toBeVisible();
    await expect(page.getByTestId(`artboard-frame-${art2.id}`)).toBeVisible();
  });

  errors.assertNoErrors();
});
