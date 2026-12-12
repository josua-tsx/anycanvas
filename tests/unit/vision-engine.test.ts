import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Browser, BrowserContext } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { ChromiumEngine } from '../../src/server/vision/chromium-engine.js';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

function createFakeBrowser(options: {
  onNewContext?: () => Promise<void> | void;
  onEvaluate?: (expr: string) => unknown;
  onScreenshot?: () => Promise<Buffer> | Buffer;
  onClose?: () => void;
}) {
  let connected = true;
  const fakeBrowser = {
    isConnected: () => connected,
    on: () => fakeBrowser,
    newContext: async () => {
      await options.onNewContext?.();
      const fakePage = {
        on: () => fakePage,
        setContent: async () => {},
        evaluate: async (expr: string) => {
          if (options.onEvaluate) {
            return options.onEvaluate(expr);
          }
          if (expr.includes('horizontalOverflowPx')) {
            return {
              horizontalOverflowPx: 0,
              clippedSelectors: [],
              lowContrastSelectors: [],
              brokenImages: [],
              docHeight: 800,
              contentFillRatio: 0.75,
              typographyScaleRatio: 2.0,
            };
          }
          return undefined;
        },
        screenshot: async () => {
          if (options.onScreenshot) {
            return options.onScreenshot();
          }
          return Buffer.from([137, 80, 78, 71]);
        },
      };
      const fakeContext = {
        route: async () => {},
        newPage: async () => fakePage,
        close: async () => {},
      };
      return fakeContext as unknown as BrowserContext;
    },
    close: async () => {
      connected = false;
      options.onClose?.();
    },
  };
  return fakeBrowser as unknown as Browser;
}

describe('ChromiumEngine lifecycle, concurrency, and drain-barrier recycle (AC-2)', () => {
  it('keeps playwright-core strictly type-only at top level for --no-optional main image boot', () => {
    const src = readFileSync(
      join(REPO_ROOT, 'src', 'server', 'vision', 'chromium-engine.ts'),
      'utf8',
    );
    expect(src).toMatch(/import type \{[^}]+\} from ['"]playwright-core['"]/);
    expect(src).not.toMatch(/^\s*import\s+(?!type\b)[^;]+from\s+['"]playwright-core['"]/m);
    expect(src).toContain("import('playwright-core')");
  });

  it('enforces maxConcurrency, queues waiters, and degrades on queue timeout', async () => {
    let releaseFirst!: () => void;
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((r) => {
      firstStarted = r;
    });
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let callIdx = 0;

    const engine = new ChromiumEngine({
      maxConcurrency: 1,
      idleCloseMs: 60_000,
      maxRendersBeforeRecycle: null,
      launchBrowser: async () =>
        createFakeBrowser({
          onNewContext: async () => {
            callIdx += 1;
            if (callIdx === 1) {
              firstStarted();
              await firstGate;
            }
          },
        }),
    });

    const first = engine.captureHtml({
      html: '<div>one</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
      timeoutMs: 2_000,
    });
    await firstStartedPromise;

    const timedOutWaiter = await engine.captureHtml({
      html: '<div>two</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
      timeoutMs: 30,
    });
    expect(timedOutWaiter.mode).toBe('static_fallback');
    expect(timedOutWaiter.fallbackReason).toContain('timed out');

    const queuedSuccess = engine.captureHtml({
      html: '<div>three</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
      timeoutMs: 2_000,
    });
    releaseFirst();

    const [r1, r3] = await Promise.all([first, queuedSuccess]);
    expect(r1.mode).toBe('chromium');
    expect(r3.mode).toBe('chromium');
    await engine.close();
  });

  it('pauses queued waiters at maxRendersBeforeRecycle until activeCount hits 0, recycles, then resumes', async () => {
    let launchCount = 0;
    let closeCount = 0;
    const events: string[] = [];
    let releaseActive1!: () => void;
    let releaseActive2!: () => void;
    let startedCount = 0;
    let bothStarted!: () => void;
    const bothStartedPromise = new Promise<void>((r) => {
      bothStarted = r;
    });

    const engine = new ChromiumEngine({
      maxConcurrency: 2,
      idleCloseMs: 60_000,
      maxRendersBeforeRecycle: 1,
      launchBrowser: async () => {
        launchCount += 1;
        const thisLaunch = launchCount;
        events.push(`launch:${thisLaunch}`);
        return createFakeBrowser({
          onNewContext: async () => {
            startedCount += 1;
            const idx = startedCount;
            events.push(`start:${thisLaunch}:${idx}`);
            if (idx === 2) {
              bothStarted();
            }
            if (idx === 1) {
              await new Promise<void>((r) => {
                releaseActive1 = r;
              });
            } else if (idx === 2) {
              await new Promise<void>((r) => {
                releaseActive2 = r;
              });
            }
          },
          onClose: () => {
            closeCount += 1;
            events.push(`close:${thisLaunch}`);
          },
        });
      },
    });

    const p1 = engine.captureHtml({
      html: '<div>1</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });
    const p2 = engine.captureHtml({
      html: '<div>2</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });

    await bothStartedPromise;

    // 3rd request arrives while 2 are active and rendersSinceLaunch === 2
    const p3 = engine.captureHtml({
      html: '<div>3</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });

    // Finish first active render: activeCount is still 1, so p3 must NOT start yet and browser must NOT close yet
    releaseActive1();
    expect((await p1).mode).toBe('chromium');
    await new Promise((r) => setTimeout(r, 20));
    expect(closeCount).toBe(0);
    expect(launchCount).toBe(1);

    // Finish second active render: activeCount hits 0 -> browser closes -> launch #2 -> p3 runs
    releaseActive2();
    expect((await p2).mode).toBe('chromium');
    expect((await p3).mode).toBe('chromium');

    expect(closeCount).toBe(2);
    expect(launchCount).toBe(2);
    const closeIdx = events.indexOf('close:1');
    const launch2Idx = events.indexOf('launch:2');
    const start3Idx = events.indexOf('start:2:3');
    expect(closeIdx).toBeGreaterThan(-1);
    expect(launch2Idx).toBeGreaterThan(closeIdx);
    expect(start3Idx).toBeGreaterThan(launch2Idx);
    expect(engine.getStats().rendersSinceLaunch).toBe(0);

    await engine.close();
  });

  it('closes idle browser after idleCloseMs and resets browser on capture crash', async () => {
    let closeCount = 0;
    let shouldThrow = true;

    const engine = new ChromiumEngine({
      maxConcurrency: 2,
      idleCloseMs: 40,
      maxRendersBeforeRecycle: null,
      launchBrowser: async () =>
        createFakeBrowser({
          onScreenshot: async () => {
            if (shouldThrow) {
              throw new Error('simulated renderer crash');
            }
            return Buffer.from([137, 80, 78, 71]);
          },
          onClose: () => {
            closeCount += 1;
          },
        }),
    });

    const failed = await engine.captureHtml({
      html: '<div>crash</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });
    expect(failed.mode).toBe('static_fallback');
    expect(failed.fallbackReason).toContain('simulated renderer crash');
    expect(closeCount).toBe(1);

    shouldThrow = false;
    const recovered = await engine.captureHtml({
      html: '<div>ok</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });
    expect(recovered.mode).toBe('chromium');

    // Wait past idleCloseMs
    await new Promise((r) => setTimeout(r, 90));
    expect(closeCount).toBe(2);

    await engine.close();
  });

  it('never exceeds maxConcurrency on synchronous slot handoff and drains concurrent renders before recycling on error', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    let closeCount = 0;
    let releaseSecond!: () => void;
    let notifySecondEntered!: () => void;
    const secondEnteredPromise = new Promise<void>((r) => {
      notifySecondEntered = r;
    });
    const secondGate = new Promise<void>((r) => {
      releaseSecond = r;
    });

    let callIdx = 0;
    const engine = new ChromiumEngine({
      maxConcurrency: 2,
      idleCloseMs: 5_000,
      maxRendersBeforeRecycle: null,
      launchBrowser: async () =>
        createFakeBrowser({
          onScreenshot: async () => {
            callIdx += 1;
            const id = callIdx;
            inFlight += 1;
            peakInFlight = Math.max(peakInFlight, inFlight);
            try {
              if (id === 1) {
                await secondEnteredPromise;
                throw new Error('single render timeout');
              }
              if (id === 2) {
                notifySecondEntered();
                await secondGate;
              }
              return Buffer.from([137, 80, 78, 71]);
            } finally {
              inFlight -= 1;
            }
          },
          onClose: () => {
            closeCount += 1;
          },
        }),
    });

    const p1 = engine.captureHtml({
      html: '<div>1</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });
    const p2 = engine.captureHtml({
      html: '<div>2</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });

    // Wait for p1 to fail while p2 is still running
    const r1 = await p1;
    expect(r1.mode).toBe('static_fallback');
    expect(closeCount).toBe(0);

    // Queue p3 while p2 is still holding slot and recycling is pending; also start p4 after p2 releases
    const p3 = engine.captureHtml({
      html: '<div>3</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });
    releaseSecond();
    const p4 = engine.captureHtml({
      html: '<div>4</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });

    const [r2, r3, r4] = await Promise.all([p2, p3, p4]);
    expect(r2.mode).toBe('chromium');
    expect(r3.mode).toBe('chromium');
    expect(r4.mode).toBe('chromium');
    expect(peakInFlight).toBeLessThanOrEqual(2);
    expect(closeCount).toBe(1);

    await engine.close();
  });

  it('acquires concurrency slot before resolving browser in renderPdfPages', async () => {
    let launchCount = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let notifyFirstStarted!: () => void;
    const firstStarted = new Promise<void>((r) => {
      notifyFirstStarted = r;
    });

    const engine = new ChromiumEngine({
      maxConcurrency: 1,
      idleCloseMs: 5_000,
      maxRendersBeforeRecycle: 1,
      launchBrowser: async () => {
        launchCount += 1;
        const thisLaunch = launchCount;
        return {
          isConnected: () => true,
          on: () => {},
          newContext: async () =>
            ({
              route: async () => {},
              newPage: async () =>
                ({
                  on: () => {},
                  setContent: async () => {},
                  goto: async () => {},
                  waitForFunction: async () => {},
                  evaluate: async () => {
                    if (thisLaunch === 1) {
                      return [Buffer.from('ok').toString('base64')];
                    }
                    return [Buffer.from(`pdf-launch-${thisLaunch}`).toString('base64')];
                  },
                  screenshot: async () => {
                    notifyFirstStarted();
                    await firstGate;
                    return Buffer.from([137, 80, 78, 71]);
                  },
                }) as never,
              close: async () => {},
            }) as never,
          close: async () => {},
        } as unknown as Browser;
      },
    });

    const p1 = engine.captureHtml({
      html: '<div>1</div>',
      width: 800,
      height: 600,
      serverOrigin: 'https://open-canvas.local',
    });
    await firstStarted;

    // Queue renderPdfPages behind p1; p1 triggers recycle on completion, so renderPdfPages must use launch #2
    const pdfPromise = engine.renderPdfPages(new Uint8Array([37, 80, 68, 70]), 1);
    releaseFirst();

    expect((await p1).mode).toBe('chromium');
    const pages = await pdfPromise;
    expect(Buffer.from(pages[0]!).toString('utf8')).toBe('pdf-launch-2');
    expect(launchCount).toBe(2);

    await engine.close();
  });
});
