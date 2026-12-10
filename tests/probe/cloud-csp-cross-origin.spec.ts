import { readFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { expect, test } from '@playwright/test';
import { Hono } from 'hono';
import { mountVendorRoutes } from '../../src/server/vendor.js';
import { renderArtboardDocument } from '../../src/shared/html-runtime.js';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const WOFF2_FONT_PATH = join(
  REPO_ROOT,
  'node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-400-normal.woff2',
);

interface CloudProbeReady {
  bgColor: string;
  paddingTop: string;
  svgCount: number;
  imgNaturalWidth: number;
  fontLoaded: boolean;
}

interface CloudProbeFetchResult {
  ok: boolean;
  error?: string;
}

interface CloudProbeWindowState {
  ready: CloudProbeReady | null;
  fetchResult: CloudProbeFetchResult | null;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

interface AssetOriginHandle {
  url: string;
  getHits: () => { pngHits: number; fontHits: number; blockedFetchHits: number };
  close: () => Promise<void>;
}

async function startR2AssetOriginServer(): Promise<AssetOriginHandle> {
  const fontBytes = readFileSync(WOFF2_FONT_PATH);
  let pngHits = 0;
  let fontHits = 0;
  let blockedFetchHits = 0;

  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0];
    if (reqPath === '/oc-assets/probe-pixel.png') {
      pngHits += 1;
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Length': String(VALID_1X1_PNG.byteLength),
      });
      res.end(VALID_1X1_PNG);
      return;
    }
    if (reqPath === '/oc-assets/probe-font.woff2') {
      fontHits += 1;
      res.writeHead(200, {
        'Content-Type': 'font/woff2',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Length': String(fontBytes.byteLength),
      });
      res.end(fontBytes);
      return;
    }
    if (reqPath === '/blocked-fetch') {
      blockedFetchHits += 1;
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind R2 asset origin test server');
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    getHits: () => ({ pngHits, fontHits, blockedFetchHits }),
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      }),
  };
}

interface AppProbeHandle {
  url: string;
  close: () => Promise<void>;
}

async function startCloudCspProbeApp(assetOriginUrl: string): Promise<AppProbeHandle> {
  const fontBytes = readFileSync(WOFF2_FONT_PATH);
  const app = new Hono();
  mountVendorRoutes(app);

  let appUrl = '';

  app.get('/cloud-csp-probe', (c) => {
    const artboardHtml = `
      <div id="card" class="bg-indigo-600 text-white p-6 rounded-xl flex items-center gap-3">
        <i data-lucide="sparkles" class="w-5 h-5"></i>
        <p id="font-sample" style="font-family: 'ProbeCustomFont', sans-serif">Custom Font</p>
        <img id="r2-img" src="/oc-assets/probe-pixel.png" alt="probe" />
        <button id="trigger-fetch" type="button">Fetch</button>
      </div>
      <script>
        (function () {
          function init() {
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
              window.lucide.createIcons();
            }
            const card = document.getElementById('card');
            const img = document.getElementById('r2-img');
            const triggerFetch = document.getElementById('trigger-fetch');

            triggerFetch.addEventListener('click', function () {
              fetch(${JSON.stringify(`${assetOriginUrl}/blocked-fetch`)})
                .then(function () {
                  window.parent.postMessage({ type: 'cloud-probe-fetch', ok: true }, '*');
                })
                .catch(function (err) {
                  window.parent.postMessage({
                    type: 'cloud-probe-fetch',
                    ok: false,
                    error: String(err)
                  }, '*');
                });
            });

            const started = Date.now();
            let fontLoaded = false;
            document.fonts.load('16px "ProbeCustomFont"').then(function (faces) {
              fontLoaded = Array.isArray(faces) && faces.some(function (f) {
                return f.status === 'loaded';
              });
            }).catch(function () {
              fontLoaded = false;
            });

            function checkReady() {
              const style = window.getComputedStyle(card);
              const svgCount = card.querySelectorAll('svg').length;
              const imgReady = Boolean(img && img.complete && img.naturalWidth === 1);
              if (
                style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
                style.backgroundColor !== 'transparent' &&
                style.paddingTop === '24px' &&
                svgCount >= 1 &&
                imgReady &&
                fontLoaded
              ) {
                window.parent.postMessage({
                  type: 'cloud-probe-ready',
                  bgColor: style.backgroundColor,
                  paddingTop: style.paddingTop,
                  svgCount: svgCount,
                  imgNaturalWidth: img.naturalWidth,
                  fontLoaded: fontLoaded
                }, '*');
                return;
              }
              if (Date.now() - started < 5000) {
                setTimeout(checkReady, 25);
              }
            }
            checkReady();
          }

          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
          } else {
            init();
          }
        })();
      </script>
    `;

    const srcdoc = renderArtboardDocument({
      artboard: {
        id: 'cloud-probe',
        html: artboardHtml,
        tokensCss: null,
        tweakControls: [],
      },
      boardFonts: [
        {
          id: 'font-1',
          boardId: 'probe-board',
          family: 'ProbeCustomFont',
          format: 'woff2',
          weight: '400',
          style: 'normal',
          assetKey: 'probe-font.woff2',
          bytes: fontBytes.byteLength,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      vendorBaseUrl: appUrl,
      assetBaseUrl: assetOriginUrl,
      cloudCsp: true,
    });

    return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Cloud CSP Cross-Origin Asset Probe</title>
</head>
<body>
  <iframe sandbox="allow-scripts" data-artboard-id="cloud-probe" srcdoc="${escapeHtmlAttr(srcdoc)}" width="480" height="200"></iframe>
  <script>
    window.__cloudProbeState = { ready: null, fetchResult: null };
    window.addEventListener('message', function (event) {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'cloud-probe-ready') {
        window.__cloudProbeState.ready = {
          bgColor: msg.bgColor,
          paddingTop: msg.paddingTop,
          svgCount: msg.svgCount,
          imgNaturalWidth: msg.imgNaturalWidth,
          fontLoaded: msg.fontLoaded
        };
      } else if (msg.type === 'cloud-probe-fetch') {
        window.__cloudProbeState.fetchResult = {
          ok: Boolean(msg.ok),
          error: msg.error
        };
      }
    });
  </script>
</body>
</html>`);
  });

  return await new Promise<AppProbeHandle>((resolvePromise, rejectPromise) => {
    const server = serve(
      {
        fetch: app.fetch,
        hostname: '127.0.0.1',
        port: 0,
      },
      (info) => {
        appUrl = `http://127.0.0.1:${info.port}`;
        resolvePromise({
          url: appUrl,
          close: () =>
            new Promise<void>((resolveClose, rejectClose) => {
              server.close((err) => {
                if (err) rejectClose(err);
                else resolveClose();
              });
            }),
        });
      },
    );
    server.on('error', rejectPromise);
  });
}

let assetOrigin: AssetOriginHandle;
let appProbe: AppProbeHandle;

test.beforeAll(async () => {
  assetOrigin = await startR2AssetOriginServer();
  appProbe = await startCloudCspProbeApp(assetOrigin.url);
});

test.afterAll(async () => {
  if (appProbe) {
    await appProbe.close();
  }
  if (assetOrigin) {
    await assetOrigin.close();
  }
});

test('Day-0 Cloud CSP allows cross-origin R2 image/WOFF2, Tailwind, and Lucide while blocking fetch() (AC-6)', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(`${appProbe.url}/cloud-csp-probe`);

  await page.waitForFunction(() => {
    const state = (window as unknown as { __cloudProbeState?: CloudProbeWindowState })
      .__cloudProbeState;
    return Boolean(state?.ready);
  });

  const sandboxAttr = await page
    .locator('iframe[data-artboard-id="cloud-probe"]')
    .getAttribute('sandbox');
  expect(sandboxAttr).toBe('allow-scripts');

  const readyState = await page.evaluate(
    () =>
      (window as unknown as { __cloudProbeState: CloudProbeWindowState }).__cloudProbeState.ready,
  );
  expect(readyState).not.toBeNull();
  expect(readyState!.paddingTop).toBe('24px');
  expect(readyState!.bgColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(readyState!.bgColor).not.toBe('transparent');
  expect(readyState!.svgCount).toBeGreaterThanOrEqual(1);
  expect(readyState!.imgNaturalWidth).toBe(1);
  expect(readyState!.fontLoaded).toBe(true);

  const hitsBeforeFetch = assetOrigin.getHits();
  expect(hitsBeforeFetch.pngHits).toBeGreaterThanOrEqual(1);
  expect(hitsBeforeFetch.fontHits).toBeGreaterThanOrEqual(1);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);

  await page
    .frameLocator('iframe[data-artboard-id="cloud-probe"]')
    .locator('#trigger-fetch')
    .click();

  await page.waitForFunction(() => {
    const state = (window as unknown as { __cloudProbeState?: CloudProbeWindowState })
      .__cloudProbeState;
    return Boolean(state?.fetchResult);
  });

  const fetchResult = await page.evaluate(
    () =>
      (window as unknown as { __cloudProbeState: CloudProbeWindowState }).__cloudProbeState
        .fetchResult,
  );
  expect(fetchResult).not.toBeNull();
  expect(fetchResult!.ok).toBe(false);
  expect(assetOrigin.getHits().blockedFetchHits).toBe(0);
  expect(
    consoleErrors.some(
      (msg) => msg.includes('Content Security Policy') || msg.includes('connect-src'),
    ),
  ).toBe(true);
});
