import { expect, test } from '@playwright/test';
import type { Artboard, Board, BoardPage, Flow } from '../../src/shared/types.js';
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

test('AC-7: Page-scoped Prototype, page switcher with calm empty-page state, Named Flows CRUD & Unlinked screens', async ({
  page,
}) => {
  const ctx = await startTestCanvasServer('oc-proto-multiflow-ac7-');
  cleanup = ctx.cleanup;
  const { server } = ctx;

  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);
  const errors = trackPageErrors(page);

  const { board } = (await (
    await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Multi-Flow App' }),
    })
  ).json()) as { board: Board };

  const { pages: initialPages } = (await (
    await fetch(`${server.url}/api/boards/${board.id}/pages`)
  ).json()) as { pages: BoardPage[] };
  const page1 = initialPages[0]!;

  const { page: page2 } = (await (
    await fetch(`${server.url}/api/boards/${board.id}/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Settings' }),
    })
  ).json()) as { page: BoardPage };

  const { page: page3 } = (await (
    await fetch(`${server.url}/api/boards/${board.id}/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Empty Ideas' }),
    })
  ).json()) as { page: BoardPage };

  const createScreen = async (pageId: string, title: string, html: string) => {
    const res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        pageId,
        title,
        html,
        width: 390,
        height: 800,
        viewportPreset: 'mobile',
      }),
    });
    return ((await res.json()) as { artboard: Artboard }).artboard;
  };

  // Page 1: Flow A (Welcome -> Sign Up), Flow B (Cart -> Receipt), plus Unlinked (404 State)
  const welcome = await createScreen(
    page1.id,
    'Welcome',
    '<div style="padding:24px"><button data-flow="start-signup">Sign Up</button></div>',
  );
  const signup = await createScreen(
    page1.id,
    'Sign Up',
    '<div style="padding:24px"><h1>Create account</h1></div>',
  );
  const cart = await createScreen(
    page1.id,
    'Cart',
    '<div style="padding:24px"><button data-flow="pay">Pay Now</button></div>',
  );
  const receipt = await createScreen(
    page1.id,
    'Receipt',
    '<div style="padding:24px"><h1>Paid</h1></div>',
  );
  const unlinked = await createScreen(
    page1.id,
    '404 State',
    '<div style="padding:24px"><h1>Not Found</h1></div>',
  );

  // Page 2: single screen
  const settings = await createScreen(
    page2.id,
    'Account Settings',
    '<div style="padding:24px"><h1>Settings</h1></div>',
  );

  await fetch(`${server.url}/api/boards/${board.id}/flows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      fromArtboardId: welcome.id,
      toArtboardId: signup.id,
      triggerSelector: '[data-flow="start-signup"]',
      label: 'Sign Up',
    }),
  });
  await fetch(`${server.url}/api/boards/${board.id}/flows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      fromArtboardId: cart.id,
      toArtboardId: receipt.id,
      triggerSelector: '[data-flow="pay"]',
      label: 'Pay Now',
    }),
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${welcome.id}`)).toBeVisible();

  // Enter Prototype mode on Page 1
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();

  // Flat Connected | Explore | All tabs are gone
  await expect(page.getByTestId('proto-tab-connected')).toHaveCount(0);
  await expect(page.getByTestId('proto-tab-explorations')).toHaveCount(0);
  await expect(page.getByTestId('proto-tab-all')).toHaveCount(0);

  // Page switcher visible when pages.length > 1
  const pageSwitcher = page.getByTestId('proto-page-switcher');
  await expect(pageSwitcher).toBeVisible();
  await expect(pageSwitcher).toHaveValue(page1.id);

  // Scoped to Page 1: Page 2's screen is not in the sidebar, Unlinked section lists 404 State
  const drawer = page.getByTestId('proto-screens-drawer');
  await expect(drawer).not.toContainText('Account Settings');
  await expect(page.getByTestId('proto-unlinked-section')).toContainText('404 State');
  await expect(drawer.getByTestId(`proto-drawer-screen-${unlinked.id}`)).toBeVisible();

  // Auto-derived flows for Welcome and Cart exist; clicking Cart flow switches active screen to Cart
  await expect(drawer).toContainText('Welcome');
  await expect(drawer).toContainText('Cart');
  await page.getByTestId(`proto-flow-select-auto:${cart.id}`).click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', cart.id);

  // Switch to empty Page 3 -> stays in Prototype with calm empty-page state
  await pageSwitcher.selectOption(page3.id);
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await expect(page.getByTestId('proto-empty-page-state')).toBeVisible();
  await expect(page.getByTestId('proto-empty-page-state')).toContainText('Empty Ideas');

  // Switch to Page 2 -> renders Account Settings
  await pageSwitcher.selectOption(page2.id);
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute(
    'data-artboard-id',
    settings.id,
  );

  // Back to Page 1 -> Add a Named Flow Start, rename it, reload and verify persistence, then remove it
  await pageSwitcher.selectOption(page1.id);
  await page.getByTestId('proto-add-flow-start-btn').click();
  const addForm = page.getByTestId('proto-add-flow-start-form');
  await addForm.getByLabel('Start screen').selectOption(welcome.id);
  await addForm.getByLabel('Flow name').fill('Onboarding Flow');
  await addForm.getByRole('button', { name: 'Add' }).click();
  await expect(drawer).toContainText('Onboarding Flow');

  // Rename Onboarding Flow -> New User Onboarding
  const renameBtn = drawer.locator('[data-testid^="proto-flow-rename-btn-"]').first();
  await renameBtn.click();
  const renameInput = drawer.locator('[data-testid^="proto-flow-rename-input-"]').first();
  await renameInput.fill('New User Onboarding');
  await renameInput.press('Enter');
  await expect(drawer).toContainText('New User Onboarding');

  // Reload and verify persistence
  await page.reload();
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('proto-screens-drawer')).toContainText('New User Onboarding');

  // Exit to Design and verify FlowsPanel also exposes rename & remove for Flow Starting Points
  await page.keyboard.press('Escape');
  await page.getByTestId('sidebar-flows-btn').click();
  const flowsPanel = page.getByTestId('flows-panel');
  await expect(flowsPanel).toContainText('New User Onboarding');
  await flowsPanel.locator('[data-testid^="flows-panel-start-remove-"]').first().click();
  await expect(flowsPanel).not.toContainText('New User Onboarding');

  errors.assertNoErrors();
});

test('AC-8: Links from this screen lists distinct "Trigger label" -> Target rows, stale badge, and hotspot hover target labels without breaking click nav', async ({
  page,
}) => {
  const ctx = await startTestCanvasServer('oc-proto-multiflow-ac8-');
  cleanup = ctx.cleanup;
  const { server } = ctx;

  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);
  const errors = trackPageErrors(page);

  const { board } = (await (
    await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Multi-Trigger Board' }),
    })
  ).json()) as { board: Board };

  const createScreen = async (title: string, html: string) => {
    const res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ title, html, width: 390, height: 800, viewportPreset: 'mobile' }),
    });
    return ((await res.json()) as { artboard: Artboard }).artboard;
  };

  const home = await createScreen(
    'Landing',
    `<div style="padding:24px;display:flex;flex-direction:column;gap:16px">
      <button data-flow="go-pricing" style="padding:12px 16px">View Pricing</button>
      <button data-flow="go-signup" style="padding:12px 16px">Get Started</button>
    </div>`,
  );
  const pricing = await createScreen('Pricing', '<div style="padding:24px"><h1>Pricing</h1></div>');
  const signup = await createScreen('Sign Up', '<div style="padding:24px"><h1>Sign Up</h1></div>');

  const createFlow = async (payload: Record<string, unknown>) => {
    const res = await fetch(`${server.url}/api/boards/${board.id}/flows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify(payload),
    });
    return ((await res.json()) as { flow: Flow }).flow;
  };

  const fPricing = await createFlow({
    fromArtboardId: home.id,
    toArtboardId: pricing.id,
    triggerSelector: '[data-flow="go-pricing"]',
    label: 'View Pricing',
  });
  const fSignup = await createFlow({
    fromArtboardId: home.id,
    toArtboardId: signup.id,
    triggerSelector: '[data-flow="go-signup"]',
    label: 'Get Started',
  });
  const fStale = await createFlow({
    fromArtboardId: home.id,
    toArtboardId: signup.id,
    triggerSelector: '[data-flow="removed-cta"]',
    label: 'Old Banner CTA',
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${home.id}`)).toBeVisible();
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();

  // Sidebar header says "Links from this screen" (not "Clickable Areas")
  const drawer = page.getByTestId('proto-screens-drawer');
  await expect(drawer).toContainText('Links from this screen');
  await expect(drawer).not.toContainText('Clickable Areas');

  // Distinct "Trigger label" -> Target Screen rows + stale selector indicator
  await expect(page.getByTestId(`proto-outgoing-link-${fPricing.id}`)).toContainText(
    '"View Pricing" → Pricing',
  );
  await expect(page.getByTestId(`proto-outgoing-link-${fSignup.id}`)).toContainText(
    '"Get Started" → Sign Up',
  );
  await expect(page.getByTestId(`proto-outgoing-link-${fStale.id}`)).toContainText(
    '"Old Banner CTA" → Sign Up',
  );
  await expect(page.getByTestId(`proto-outgoing-link-${fStale.id}`)).toContainText(
    'MISSING TRIGGER',
  );

  // Toggle Show Hotspots -> highlights clickable regions & hover shows "-> Pricing" label
  await page.getByTestId('proto-hotspots-btn').click();
  const protoFrame = page.frameLocator('[data-testid="prototype-iframe"]');
  await expect(protoFrame.locator('[data-open-canvas-overlay="hotspots"]')).toBeVisible();

  await protoFrame.locator('[data-flow="go-pricing"]').hover();
  const hoverLabel = protoFrame.locator('[data-open-canvas-overlay="hotspot-label"]');
  await expect(hoverLabel).toBeVisible();
  await expect(hoverLabel).toHaveText('→ Pricing');

  // Clicking the highlighted trigger still navigates cleanly to Pricing
  await protoFrame.locator('[data-flow="go-pricing"]').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute(
    'data-artboard-id',
    pricing.id,
  );

  errors.assertNoErrors();
});
