import { chromium } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { buildArtboardSrcdoc } from '../../src/shared/html-runtime.js';

describe('Artboard runtime height', () => {
  it('lets percentage-height roots fill the artboard frame', async () => {
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-full-height',
      html: `<main style="min-height:100%;display:flex;flex-direction:column">
  <h1>Welcome</h1>
  <button id="go" style="margin-top:auto;height:48px">Continue</button>
</main>`,
      vendorBaseUrl: 'http://127.0.0.1:1',
      precompiledTailwindCss: '',
    });

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.setContent(srcdoc);
      const layout = await page.evaluate(() => ({
        mainHeight: document.querySelector('main')!.getBoundingClientRect().height,
        buttonBottom: document.querySelector('#go')!.getBoundingClientRect().bottom,
        scrollHeight: document.documentElement.scrollHeight,
      }));
      expect(layout.mainHeight).toBeGreaterThanOrEqual(844);
      expect(layout.buttonBottom).toBeGreaterThan(800);
      expect(layout.scrollHeight).toBe(844);
    } finally {
      await browser.close();
    }
  });
});
