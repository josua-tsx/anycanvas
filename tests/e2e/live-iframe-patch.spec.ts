import { expect, test } from '@playwright/test';
import {
  blockExternalNetwork,
  startTestCanvasServer,
  suppressQuickTour,
  trackPageErrors,
} from './helpers.js';

const DATA_IMG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#0ea5e9"/></svg>',
  );

function makeScreenHtml(headline: string, cardClass: string, extraScript = ''): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Live Patch Test</title>
  <style>
    :root { --card-bg: rgb(15, 23, 42); }
    .patch-card { background: var(--card-bg); }
  </style>
</head>
<body class="bg-slate-950 text-white">
  <main id="root" class="p-4 space-y-4">
    <div id="hero" class="patch-card ${cardClass}">
      <h1 id="headline">${headline}</h1>
      <img id="hero-img" src="${DATA_IMG}" alt="Hero" width="80" height="40" />
      <i data-lucide="activity" class="w-4 h-4"></i>
    </div>
    <div style="height: 1600px">Tall spacer</div>
  </main>
  ${extraScript}
</body>
</html>`;
}

test('live patches artboard iframes without reloading on copy, class, tokens, and tweak edits', async ({
  page,
}) => {
  const { server, cleanup } = await startTestCanvasServer('oc-live-patch-e2e-');
  const tracker = trackPageErrors(page);
  await suppressQuickTour(page);
  await blockExternalNetwork(page, server.url);

  try {
    const board = await server.store.createBoard({ name: 'Live Patch Board' });
    const artboard = await server.store.createArtboard({
      boardId: board.id,
      title: 'Patch Screen',
      html: makeScreenHtml('Initial Copy', 'p-4'),
      tokensCss: ':root { --card-bg: rgb(15, 23, 42); }',
      x: 80,
      y: 80,
      width: 480,
      height: 400,
    });

    await page.goto(`${server.url}/?board=${board.id}`);
    const iframeLocator = page.locator(`iframe[data-artboard-id="${artboard.id}"]`);
    await expect(iframeLocator).toBeVisible();

    const frame = await (await iframeLocator.elementHandle())!.contentFrame();
    expect(frame).not.toBeNull();
    await expect(frame!.locator('#headline')).toHaveText('Initial Copy');
    await expect(frame!.locator('svg[data-lucide="activity"]')).toBeVisible();
    await frame!.waitForFunction(() => document.readyState === 'complete');
    // Let the iframe's oc:ready postMessage settle in the parent window.
    await page.waitForTimeout(50);

    // Record JS realm marker, scroll position, loaded <img> ref, and rendered Lucide <svg> ref
    const marker = await frame!.evaluate(() => {
      window.scrollTo(0, 220);
      const img = document.getElementById('hero-img');
      const icon = document.querySelector('svg[data-lucide="activity"]');
      (window as unknown as Record<string, unknown>).__ocPatchMarker = 424242;
      (window as unknown as Record<string, unknown>).__ocImgRef = img;
      (window as unknown as Record<string, unknown>).__ocIconRef = icon;
      return {
        marker: (window as unknown as Record<string, unknown>).__ocPatchMarker,
        scrollY: window.scrollY,
      };
    });
    expect(marker.marker).toBe(424242);
    expect(marker.scrollY).toBeGreaterThanOrEqual(200);

    // 1. Copy edit -> mode: 'body'
    const copyRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
      headers: { Origin: server.url },
      data: { html: makeScreenHtml('Updated Copy', 'p-4') },
    });
    expect(copyRes.ok()).toBeTruthy();
    await expect(frame!.locator('#headline')).toHaveText('Updated Copy');

    const afterCopy = await frame!.evaluate(() => ({
      marker: (window as unknown as Record<string, unknown>).__ocPatchMarker,
      scrollY: window.scrollY,
      sameImg:
        document.getElementById('hero-img') ===
        (window as unknown as Record<string, unknown>).__ocImgRef,
      sameIcon:
        document.querySelector('svg[data-lucide="activity"]') ===
        (window as unknown as Record<string, unknown>).__ocIconRef,
    }));
    expect(afterCopy).toEqual({
      marker: 424242,
      scrollY: marker.scrollY,
      sameImg: true,
      sameIcon: true,
    });

    // 2. Class edit -> mode: 'body'
    const classRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
      headers: { Origin: server.url },
      data: { html: makeScreenHtml('Updated Copy', 'p-8 rounded-xl') },
    });
    expect(classRes.ok()).toBeTruthy();
    await expect(frame!.locator('#hero')).toHaveClass(/rounded-xl/);
    expect(
      await frame!.evaluate(() => (window as unknown as Record<string, unknown>).__ocPatchMarker),
    ).toBe(424242);

    // 3. tokensCss edit -> mode: 'styles'
    const tokRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
      headers: { Origin: server.url },
      data: { tokensCss: ':root { --card-bg: rgb(16, 185, 129); }' },
    });
    expect(tokRes.ok()).toBeTruthy();
    await expect(frame!.locator('#hero')).toHaveCSS('background-color', 'rgb(16, 185, 129)');
    expect(
      await frame!.evaluate(() => (window as unknown as Record<string, unknown>).__ocPatchMarker),
    ).toBe(424242);

    // 4. tweakControls edit -> mode: 'styles'
    const tweakRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
      headers: { Origin: server.url },
      data: {
        tweakControls: [
          {
            id: 'theme',
            label: 'Theme',
            kind: 'select',
            value: 'midnight',
            defaultValue: 'default',
            options: [
              { label: 'Default', value: 'default' },
              { label: 'Midnight', value: 'midnight' },
            ],
            target: { type: 'data-attr', name: 'data-theme' },
          },
          {
            id: 'accent',
            label: 'Accent',
            kind: 'color',
            value: '#ef4444',
            defaultValue: '#0ea5e9',
            target: { type: 'css-var', name: '--accent' },
          },
        ],
      },
    });
    expect(tweakRes.ok()).toBeTruthy();
    await expect(frame!.locator('html')).toHaveAttribute('data-theme', 'midnight');
    expect(
      await frame!.evaluate(() => ({
        marker: (window as unknown as Record<string, unknown>).__ocPatchMarker,
        accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      })),
    ).toEqual({ marker: 424242, accent: '#ef4444' });

    // 5. Incompatible update (new <script>) -> falls back to full srcDoc reload
    const scriptRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
      headers: { Origin: server.url },
      data: {
        html: makeScreenHtml(
          'Reloaded Copy',
          'p-8 rounded-xl',
          '<script>window.__ocReloadedFlag = true;</script>',
        ),
      },
    });
    expect(scriptRes.ok()).toBeTruthy();
    await expect
      .poll(async () => {
        const nextFrame = await (await iframeLocator.elementHandle())?.contentFrame();
        if (!nextFrame) return false;
        return nextFrame
          .evaluate(() => ({
            marker: (window as unknown as Record<string, unknown>).__ocPatchMarker,
            reloaded: (window as unknown as Record<string, unknown>).__ocReloadedFlag,
          }))
          .catch(() => null);
      })
      .toEqual({ marker: undefined, reloaded: true });

    tracker.assertNoErrors();
  } finally {
    await cleanup();
  }
});
