import { expect, test } from '@playwright/test';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let cleanup: (() => Promise<void>) | null = null;

test.afterEach(async () => {
  if (cleanup) {
    await cleanup();
    cleanup = null;
  }
});

test('AC-9: cross-page flow transitions, canvas arrow scoping, target-page badge, and Current Page handoff', async ({
  page,
}) => {
  const ctx = await startTestCanvasServer('oc-cross-page-ac9-');
  cleanup = ctx.cleanup;
  const { server } = ctx;
  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);
  const boardRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Cross-Page App' },
  });
  const { board } = (await boardRes.json()) as { board: { id: string } };

  const pagesRes = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
  const { pages: initialPages } = (await pagesRes.json()) as {
    pages: Array<{ id: string; name: string }>;
  };
  const page1 = initialPages[0]!;

  const page2Res = await page.request.post(`${server.url}/api/boards/${board.id}/pages`, {
    headers: { Origin: server.url },
    data: { name: 'Settings' },
  });
  const { page: page2 } = (await page2Res.json()) as { page: { id: string; name: string } };

  const a1Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page1.id,
      title: 'Home',
      x: 80,
      y: 80,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      status: 'decided',
      html: '<main><button id="go-settings">Open Settings</button></main>',
    },
  });
  const { artboard: homeArt } = (await a1Res.json()) as { artboard: { id: string } };

  const a1bRes = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page1.id,
      title: 'Details',
      x: 560,
      y: 80,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      status: 'decided',
      html: '<main><h1>Details</h1></main>',
    },
  });
  const { artboard: detailsArt } = (await a1bRes.json()) as { artboard: { id: string } };

  const a2Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page2.id,
      title: 'Preferences',
      x: 80,
      y: 80,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      status: 'decided',
      html: '<main><h1>Preferences</h1></main>',
    },
  });
  const { artboard: prefsArt } = (await a2Res.json()) as { artboard: { id: string } };

  // Same-page flow: Home -> Details
  const sameFlowRes = await page.request.post(`${server.url}/api/boards/${board.id}/flows`, {
    headers: { Origin: server.url },
    data: {
      fromArtboardId: homeArt.id,
      toArtboardId: detailsArt.id,
      label: 'View details',
      transition: 'fade',
    },
  });
  const { flow: sameFlow } = (await sameFlowRes.json()) as { flow: { id: string } };

  // Cross-page flow: Home (Page 1) -> Preferences (Page 2 / Settings)
  const crossFlowRes = await page.request.post(`${server.url}/api/boards/${board.id}/flows`, {
    headers: { Origin: server.url },
    data: {
      fromArtboardId: homeArt.id,
      toArtboardId: prefsArt.id,
      triggerSelector: '#go-settings',
      label: 'Open Settings',
      transition: 'fade',
    },
  });
  const { flow: crossFlow } = (await crossFlowRes.json()) as { flow: { id: string } };

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${homeArt.id}`)).toBeVisible();

  // Open Flows drawer (auto-reveals flow arrows, which default hidden)
  await page.getByTestId('sidebar-flows-btn').click();
  await expect(page.getByTestId('flows-panel')).toBeVisible();

  // Design Canvas renders only the same-page arrow, never the cross-page arrow
  await expect(page.getByTestId(`flow-arrow-${sameFlow.id}`)).toHaveCount(1);
  await expect(page.getByTestId(`flow-arrow-${crossFlow.id}`)).toHaveCount(0);

  // FlowsPanel shows target-page badge on the cross-page link
  await expect(page.getByTestId(`flow-cross-page-badge-${crossFlow.id}`)).toHaveText(/Settings/i);

  // HandoffSplitButton offers Current Page scope with pageId in .zip href
  await page.getByTestId('handoff-dropdown-trigger').click();
  await expect(page.getByTestId('handoff-dropdown-menu')).toBeVisible();
  await expect(page.getByTestId('handoff-scope-page-btn')).toBeVisible();
  await page.getByTestId('handoff-scope-page-btn').click();
  const zipHref = await page.getByTestId('handoff-export-zip-btn').getAttribute('href');
  expect(zipHref).toContain(`pageId=${encodeURIComponent(page1.id)}`);
  await page.keyboard.press('Escape');

  // Prototype mode: clicking the cross-page trigger transitions to Preferences and switches active page to Settings
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await page.getByTestId(`proto-outgoing-link-${crossFlow.id}`).click();
  await expect(page.getByTestId('proto-page-switcher')).toHaveValue(page2.id);
  await expect(page.getByTestId('proto-screens-drawer')).toContainText(/Preferences/i);
});

test('AC-10: external WS page:deleted falls back cleanly to Page 1 in open tabs', async ({
  page,
}) => {
  const ctx = await startTestCanvasServer('oc-ws-delete-ac10-');
  cleanup = ctx.cleanup;
  const { server } = ctx;
  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);
  const boardRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'WS Fallback Board' },
  });
  const { board } = (await boardRes.json()) as { board: { id: string } };

  const pagesRes = await page.request.get(`${server.url}/api/boards/${board.id}/pages`);
  const { pages: initialPages } = (await pagesRes.json()) as {
    pages: Array<{ id: string; name: string }>;
  };
  const page1 = initialPages[0]!;

  const page2Res = await page.request.post(`${server.url}/api/boards/${board.id}/pages`, {
    headers: { Origin: server.url },
    data: { name: 'Temp Page' },
  });
  const { page: page2 } = (await page2Res.json()) as { page: { id: string; name: string } };

  const a1Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page1.id,
      title: 'Root Screen',
      x: 80,
      y: 80,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<main>Root</main>',
    },
  });
  const { artboard: rootArt } = (await a1Res.json()) as { artboard: { id: string } };

  const a2Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      pageId: page2.id,
      title: 'Temp Screen',
      x: 80,
      y: 80,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<main>Temp</main>',
    },
  });
  const { artboard: tempArt } = (await a2Res.json()) as { artboard: { id: string } };

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await page.getByTestId(`sidebar-page-btn-${page2.id}`).click();
  await expect(page.getByTestId(`artboard-frame-${tempArt.id}`)).toBeVisible();

  // Delete active page externally via REST -> WS page:deleted
  const delRes = await page.request.delete(`${server.url}/api/pages/${page2.id}`, {
    headers: { Origin: server.url },
  });
  expect(delRes.status()).toBe(200);

  // Client falls back cleanly to Page 1 and mounts Root Screen
  await expect(page.getByTestId(`sidebar-page-row-${page2.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`artboard-frame-${rootArt.id}`)).toBeVisible();
});
