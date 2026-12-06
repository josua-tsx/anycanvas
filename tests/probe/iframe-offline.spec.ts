import http from 'node:http';
import { expect, test } from '@playwright/test';
import { type ProbeServerHandle, startProbeServer } from '../../src/server/probe-server.js';

interface ProbeReadyEntry {
  bgColor: string;
  paddingTop: string;
  svgCount: number;
}

interface ProbePickedEntry {
  artboardId: string;
  selector: string;
  text: string;
}

interface ProbeWindowState {
  readyFrames: Record<string, ProbeReadyEntry>;
  pickedEvents: ProbePickedEntry[];
  rejectedSpoofs: number;
}

function sendRawRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
  },
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

let server: ProbeServerHandle;

test.beforeAll(async () => {
  server = await startProbeServer(0);
});

test.afterAll(async () => {
  if (server) {
    await server.close();
  }
});

test('offline Tailwind + Lucide + 12 sandboxed iframes + event.source postMessage', async ({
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

  // Block all external/non-localhost network requests to prove 100% offline execution.
  await page.route('**/*', (route) => {
    const requestUrl = route.request().url();
    if (requestUrl.startsWith(`${server.url}/`)) {
      return route.continue();
    }
    return route.abort('failed');
  });

  await page.goto(`${server.url}/probe`);

  await page.waitForFunction(() => {
    const state = (window as unknown as { __probeState?: ProbeWindowState }).__probeState;
    return state && Object.keys(state.readyFrames).length === 12;
  });

  const sandboxAttrs = await page
    .locator('iframe[data-artboard-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('sandbox')));
  expect(sandboxAttrs).toHaveLength(12);
  for (const attr of sandboxAttrs) {
    expect(attr).toBe('allow-scripts');
  }

  const readyState = await page.evaluate(
    () => (window as unknown as { __probeState: ProbeWindowState }).__probeState.readyFrames,
  );
  for (let i = 1; i <= 12; i++) {
    const entry = readyState[`artboard-${i}`];
    expect(entry).toBeDefined();
    expect(entry.bgColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(entry.bgColor).not.toBe('transparent');
    expect(entry.paddingTop).toBe('24px');
    expect(entry.svgCount).toBeGreaterThanOrEqual(1);
  }

  // Click #pick-btn inside artboard-1 and artboard-12 and verify authentic postMessage receipt.
  await page.frameLocator('iframe[data-artboard-id="artboard-1"]').locator('#pick-btn').click();
  await page.frameLocator('iframe[data-artboard-id="artboard-12"]').locator('#pick-btn').click();

  // Click #spoof-btn inside artboard-1 (attempts to spoof artboard-2).
  await page.frameLocator('iframe[data-artboard-id="artboard-1"]').locator('#spoof-btn').click();

  await page.waitForFunction(() => {
    const state = (window as unknown as { __probeState: ProbeWindowState }).__probeState;
    return state.pickedEvents.length === 2 && state.rejectedSpoofs >= 1;
  });

  const finalState = await page.evaluate(
    () => (window as unknown as { __probeState: ProbeWindowState }).__probeState,
  );
  expect(finalState.pickedEvents).toEqual([
    { artboardId: 'artboard-1', selector: '#pick-btn', text: 'Pick me' },
    { artboardId: 'artboard-12', selector: '#pick-btn', text: 'Pick me' },
  ]);
  expect(finalState.rejectedSpoofs).toBeGreaterThanOrEqual(1);
  expect(finalState.pickedEvents.some((e) => e.selector === '#spoofed')).toBe(false);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('/vendor/* security contract allows opaque iframes and blocks bad Host/methods', async () => {
  const validRes = await sendRawRequest(server.port, {
    method: 'GET',
    path: '/vendor/tailwindcss-browser.js',
    headers: {
      Host: `127.0.0.1:${server.port}`,
      Origin: 'null',
      'Sec-Fetch-Site': 'cross-site',
    },
  });
  expect(validRes.statusCode).toBe(200);
  expect(validRes.headers['access-control-allow-origin']).toBe('*');
  expect(validRes.headers['x-content-type-options']).toBe('nosniff');
  expect(validRes.body.length).toBeGreaterThan(1000);

  const badHostRes = await sendRawRequest(server.port, {
    method: 'GET',
    path: '/vendor/tailwindcss-browser.js',
    headers: {
      Host: 'evil.example',
    },
  });
  expect(badHostRes.statusCode).toBe(403);

  const badMethodRes = await sendRawRequest(server.port, {
    method: 'POST',
    path: '/vendor/tailwindcss-browser.js',
    headers: {
      Host: `127.0.0.1:${server.port}`,
    },
  });
  expect(badMethodRes.statusCode).toBe(405);

  const protoRes = await sendRawRequest(server.port, {
    method: 'GET',
    path: '/vendor/constructor',
    headers: {
      Host: `127.0.0.1:${server.port}`,
    },
  });
  expect(protoRes.statusCode).toBe(404);

  const nestedBadHostRes = await sendRawRequest(server.port, {
    method: 'GET',
    path: '/vendor/a/b',
    headers: {
      Host: 'evil.example',
    },
  });
  expect(nestedBadHostRes.statusCode).toBe(403);
});
