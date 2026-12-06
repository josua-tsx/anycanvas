import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPdfText, PdfError } from '../../src/server/pdf.js';
import { captureArtboardScreenshot } from '../../src/server/quality-service.js';
import {
  LocalChromiumRenderer,
  type ScreenshotRenderer,
} from '../../src/server/screenshot-renderer.js';
import { foldDomAuditMetrics } from '../../src/shared/artboard-audit.js';
import { buildArtboardSrcdoc } from '../../src/shared/html-runtime.js';

const execFileAsync = promisify(execFile);

function buildMinimalPdf(pageTexts: string[]): Uint8Array {
  // Objects:
  // 1: Catalog -> 2 Pages
  // 2: Pages -> Kids [3, ...]
  // Font F1 = obj 3
  // Each page i: Page obj (4 + 2*i) -> Contents obj (5 + 2*i)
  const objects: string[] = [];
  const pageObjNums: number[] = [];
  for (let i = 0; i < pageTexts.length; i += 1) {
    pageObjNums.push(4 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageTexts.length} >>\nendobj\n`,
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  for (let i = 0; i < pageTexts.length; i += 1) {
    const pageNum = 4 + i * 2;
    const contentNum = pageNum + 1;
    const escaped = pageTexts[i]!.replaceAll('\\', '\\\\')
      .replaceAll('(', '\\(')
      .replaceAll(')', '\\)');
    const stream = `BT /F1 24 Tf 72 700 Td (${escaped}) Tj ET`;
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

describe('Pure-JS PDF extraction & headless Chromium ScreenshotRenderer (AC-4, AC-9, AC-10)', () => {
  const renderers: LocalChromiumRenderer[] = [];
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(renderers.map((r) => r.close().catch(() => {})));
    renderers.length = 0;
    await Promise.all(
      servers.map(
        (s) =>
          new Promise<void>((resolve) => {
            s.close(() => resolve());
          }),
      ),
    );
    servers.length = 0;
  });

  it('extracts text and renders up to maxPages PNG previews from a multi-page PDF, and rejects corrupt/encrypted PDFs', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);
    expect(await renderer.isAvailable()).toBe(true);

    const pdfBytes = buildMinimalPdf([
      'Page One Open Canvas Brand Guide',
      'Page Two Typography Rules',
      'Page Three Color Palette',
    ]);

    const extracted = await extractPdfText(pdfBytes);
    expect(extracted.pageCount).toBe(3);
    expect(extracted.text).toContain('Page One Open Canvas Brand Guide');
    expect(extracted.text).toContain('Page Two Typography Rules');

    const pagePngs = await renderer.renderPdfPages(pdfBytes, 2);
    expect(pagePngs).toHaveLength(2);
    for (const png of pagePngs) {
      expect(png[0]).toBe(0x89);
      expect(png[1]).toBe(0x50);
      expect(png[2]).toBe(0x4e);
      expect(png[3]).toBe(0x47);
      expect(png.byteLength).toBeGreaterThan(200);
    }

    await expect(extractPdfText(new TextEncoder().encode('not a pdf'))).rejects.toThrow(PdfError);

    const encryptedStub = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj\n<< /Filter /Standard /V 2 /R 3 >>\nendobj\ntrailer\n<< /Encrypt 1 0 R >>\n%%EOF',
    );
    await expect(extractPdfText(encryptedStub)).rejects.toThrow(PdfError);
  }, 30_000);

  it('captures PNGs, detects overflow/WCAG contrast/broken images/runtime errors, enforces SSRF allowlist, and handles timeouts', async () => {
    const forbiddenHits: string[] = [];
    const probeServer = createServer((req, res) => {
      forbiddenHits.push(req.url ?? '/');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SECRET');
    });
    await new Promise<void>((resolve) => probeServer.listen(0, '127.0.0.1', () => resolve()));
    servers.push(probeServer);
    const probeAddr = probeServer.address() as { port: number };
    const forbiddenUrl = `http://127.0.0.1:${probeAddr.port}/secret`;

    // Minimal Open Canvas vendor+asset mock server to serve Tailwind/Lucide & block /api/*
    const { createCanvasApp } = await import('../../src/server/server.js');
    const { SqliteCanvasStore } = await import('../../src/server/store/sqlite-canvas-store.js');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'oc-renderer-test-'));
    const store = new SqliteCanvasStore(join(dir, 'canvas.db'));
    let boundPort = 0;
    const app = createCanvasApp({
      store,
      assetsDir: join(dir, 'assets'),
      getPort: () => boundPort,
    });
    const { getRequestListener } = await import('@hono/node-server');
    const appServer = createServer(getRequestListener(app.fetch));
    await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', () => resolve()));
    servers.push(appServer);
    boundPort = (appServer.address() as { port: number }).port;
    const serverOrigin = `http://127.0.0.1:${boundPort}`;

    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = `
      <main style="width:1600px;background:#ffffff;padding:24px;">
        <p id="low-c" style="color:#cccccc;background:#ffffff;font-size:14px;">Low contrast copy</p>
        <img src="/oc-assets/doesnotexist00000000000000.png" alt="Broken" />
        <script>
          fetch(${JSON.stringify(forbiddenUrl)}).catch(() => {});
          fetch(${JSON.stringify(`${serverOrigin}/api/boards`)}).catch(() => {});
          window.__badCall();
        </script>
      </main>
    `;
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-test',
      html,
      vendorBaseUrl: serverOrigin,
    });

    const result = await renderer.captureHtml({
      html: srcdoc,
      width: 1280,
      height: 800,
      fullPage: true,
      maxHeight: 4096,
      serverOrigin,
    });

    expect(result.mode).toBe('chromium');
    expect(result.pngBytes).toBeInstanceOf(Uint8Array);
    expect(result.pngBytes!.slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(result.domMetrics?.horizontalOverflowPx).toBeGreaterThan(0);
    expect(result.domMetrics?.lowContrastSelectors.length).toBeGreaterThan(0);
    expect(result.domMetrics?.brokenImages.length).toBeGreaterThan(0);
    expect(result.domMetrics?.runtimeErrors.length).toBeGreaterThan(0);
    // SSRF abort check: forbidden other-port server was never contacted
    expect(forbiddenHits).toEqual([]);

    // Timeout fallback check on infinite loop script
    const hangDoc = buildArtboardSrcdoc({
      artboardId: 'art-hang',
      html: '<script>while (true) {}</script>',
      vendorBaseUrl: serverOrigin,
    });
    const timedOut = await renderer.captureHtml({
      html: hangDoc,
      width: 1280,
      height: 800,
      serverOrigin,
      timeoutMs: 1200,
    });
    expect(timedOut.mode).toBe('static_fallback');
    expect(timedOut.fallbackReason).toBeTruthy();

    store.close();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it('captures HTML and rasterizes PDFs under node --import tsx without __name errors', async () => {
    const pdfB64 = Buffer.from(buildMinimalPdf(['TSX Regression Check'])).toString('base64');
    const script = [
      "import { LocalChromiumRenderer } from './src/server/screenshot-renderer.ts';",
      'const renderer = new LocalChromiumRenderer();',
      'try {',
      '  const cap = await renderer.captureHtml({',
      '    html: \'<!DOCTYPE html><html><body style="background:#fff;color:#111"><main style="padding:16px">Hello</main></body></html>\',',
      '    width: 640,',
      '    height: 480,',
      "    serverOrigin: 'http://127.0.0.1:1',",
      '  });',
      '  const pdfBytes = Uint8Array.from(Buffer.from(process.env.TEST_PDF_B64, "base64"));',
      '  const pages = await renderer.renderPdfPages(pdfBytes, 1);',
      '  console.log(JSON.stringify({',
      '    mode: cap.mode,',
      '    fallbackReason: cap.fallbackReason ?? null,',
      '    pngMagic: cap.pngBytes ? Array.from(cap.pngBytes.slice(0, 4)) : null,',
      '    domMetrics: cap.domMetrics ?? null,',
      '    pdfPages: pages.length,',
      '    pdfMagic: pages[0] ? Array.from(pages[0].slice(0, 4)) : null,',
      '  }));',
      '} finally {',
      '  await renderer.close();',
      '}',
    ].join('\n');

    const { stdout } = await execFileAsync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        cwd: process.cwd(),
        env: { ...process.env, TEST_PDF_B64: pdfB64 },
      },
    );

    const parsed = JSON.parse(stdout.trim()) as {
      mode: string;
      fallbackReason: string | null;
      pngMagic: number[] | null;
      domMetrics: { horizontalOverflowPx: number; lowContrastSelectors: unknown[] } | null;
      pdfPages: number;
      pdfMagic: number[] | null;
    };

    expect(parsed.mode).toBe('chromium');
    expect(parsed.fallbackReason).toBeNull();
    expect(parsed.pngMagic).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(parsed.domMetrics?.horizontalOverflowPx).toBe(0);
    expect(parsed.domMetrics?.lowContrastSelectors).toEqual([]);
    expect(parsed.pdfPages).toBe(1);
    expect(parsed.pdfMagic).toEqual([0x89, 0x50, 0x4e, 0x47]);
  }, 30_000);

  it('executes auto-vision create_artboard under node --import tsx without __name errors (AC-8)', async () => {
    const script = [
      "import { mkdtempSync, rmSync } from 'node:fs';",
      "import { tmpdir } from 'node:os';",
      "import { join } from 'node:path';",
      "import { Client } from '@modelcontextprotocol/sdk/client/index.js';",
      "import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';",
      "import { startCanvasServer } from './src/server/server.ts';",
      "const dir = mkdtempSync(join(tmpdir(), 'oc-tsx-mcp-'));",
      "const srv = await startCanvasServer({ port: 0, dbPath: join(dir, 'canvas.db'), assetsDir: join(dir, 'assets') });",
      "const client = new Client({ name: 'tsx-mcp', version: '1.0.0' });",
      'try {',
      "  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url + '/mcp')));",
      "  const bRes = await client.callTool({ name: 'create_board', arguments: { name: 'TSX Board' } });",
      '  const boardId = JSON.parse(bRes.content[0].text).board.id;',
      "  const aRes = await client.callTool({ name: 'create_artboard', arguments: { boardId, title: 'TSX Screen', html: '<main style=\"background:#fff;color:#111;padding:24px\"><h1>Hello TSX</h1></main>' } });",
      '  const jsonBlock = aRes.content.find((b) => b.type === "text");',
      '  const imgBlock = aRes.content.find((b) => b.type === "image");',
      '  const payload = JSON.parse(jsonBlock.text);',
      '  const pngBytes = imgBlock ? Array.from(Buffer.from(imgBlock.data, "base64").subarray(0, 4)) : null;',
      '  console.log(JSON.stringify({ mode: payload.audit.mode, fallbackReason: payload.audit.fallbackReason ?? null, pngBytes }));',
      '} finally {',
      '  await client.close();',
      '  await srv.close();',
      '  rmSync(dir, { recursive: true, force: true });',
      '}',
    ].join('\n');

    const { stdout } = await execFileAsync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      { cwd: process.cwd() },
    );

    const parsed = JSON.parse(stdout.trim()) as {
      mode: string;
      fallbackReason: string | null;
      pngBytes: number[] | null;
    };
    expect(parsed.mode).toBe('chromium');
    expect(parsed.fallbackReason).toBeNull();
    expect(parsed.pngBytes).toEqual([0x89, 0x50, 0x4e, 0x47]);
  }, 30_000);

  it('audits CSS linear-gradient contrast accurately across stops without false 1.01:1 errors (AC-5)', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const passingHtml = `<!DOCTYPE html><html>
      <body style="margin:0;background:#0b0d12;">
        <div id="lime-card" style="background-color:transparent;background-image:linear-gradient(135deg, #bef264, #a3e635);padding:24px;">
          <p id="lime-good" style="color:#111827;font-size:15px;">High contrast dark ink on lime gradient</p>
        </div>
        <div id="exotic-card" style="background-color:#ffffff;background-image:linear-gradient(in oklch, oklch(95% 0.02 90), oklch(90% 0.02 90));padding:16px;">
          <p id="exotic-ok" style="color:#111827;font-size:14px;">Exotic gradient fallback</p>
        </div>
      </body></html>`;

    const passRes = await renderer.captureHtml({
      html: passingHtml,
      width: 640,
      height: 480,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(passRes.mode).toBe('chromium');
    expect(passRes.domMetrics?.lowContrastSelectors).toEqual([]);

    const failingHtml = `<!DOCTYPE html><html>
      <body style="margin:0;background:#0b0d12;">
        <div id="lime-card" style="background-color:transparent;background-image:linear-gradient(135deg, #bef264, #a3e635);padding:24px;">
          <p id="lime-bad" style="color:#ffffff;font-size:14px;">Low contrast white text on bright lime</p>
        </div>
      </body></html>`;

    const failRes = await renderer.captureHtml({
      html: failingHtml,
      width: 640,
      height: 480,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(failRes.mode).toBe('chromium');
    expect(
      failRes.domMetrics?.lowContrastSelectors.some((item) => item.selector === '#lime-bad'),
    ).toBe(true);
  }, 30_000);

  it('measures contentFillRatio excluding viewport wrappers and typographyScaleRatio across >= 4 text elements (AC-6)', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    // 1. Collapsed vertical void inside a full-viewport min-height:100vh wrapper
    const underfillHtml = `<!DOCTYPE html><html><body style="margin:0;background:#fff;color:#111;">
      <main style="min-height:100vh;padding:16px;">
        <p id="tiny-line" style="margin:0;font-size:14px;">Tiny top line</p>
      </main>
    </body></html>`;
    const underfillRes = await renderer.captureHtml({
      html: underfillHtml,
      width: 1280,
      height: 800,
      fullPage: false,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(underfillRes.mode).toBe('chromium');
    expect(underfillRes.domMetrics?.contentFillRatio).toBeDefined();
    expect(underfillRes.domMetrics!.contentFillRatio!).toBeLessThan(0.45);
    expect(underfillRes.domMetrics?.typographyScaleRatio).toBeUndefined();

    const foldedUnderfill = foldDomAuditMetrics(
      { score: 100, mode: 'static', issues: [] },
      underfillRes.domMetrics!,
    );
    expect(
      foldedUnderfill.issues.some(
        (i) => i.ruleId === 'VIEWPORT_UNDERFILL' && i.severity === 'warn',
      ),
    ).toBe(true);

    // 2. Empty body omits contentFillRatio
    const emptyHtml = `<!DOCTYPE html><html><body style="margin:0;background:#fff;"><main style="min-height:100vh;"></main></body></html>`;
    const emptyRes = await renderer.captureHtml({
      html: emptyHtml,
      width: 1280,
      height: 800,
      fullPage: false,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(emptyRes.domMetrics?.contentFillRatio).toBeUndefined();

    // 3. Flat typography (>= 4 text elements, all 14-15px) spanning >= 60% of viewport
    const flatHtml = `<!DOCTYPE html><html><body style="margin:0;background:#fff;color:#111;">
      <section style="padding:24px;display:flex;flex-direction:column;gap:140px;">
        <div style="font-size:15px;">Header item</div>
        <div style="font-size:14px;">Row one copy</div>
        <div style="font-size:14px;">Row two copy</div>
        <div style="font-size:14px;">Row three copy</div>
        <div style="font-size:14px;">Footer note</div>
      </section>
    </body></html>`;
    const flatRes = await renderer.captureHtml({
      html: flatHtml,
      width: 1280,
      height: 800,
      fullPage: false,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(flatRes.domMetrics?.contentFillRatio).toBeGreaterThanOrEqual(0.45);
    expect(flatRes.domMetrics?.typographyScaleRatio).toBeDefined();
    expect(flatRes.domMetrics!.typographyScaleRatio!).toBeLessThan(1.25);

    const foldedFlat = foldDomAuditMetrics(
      { score: 100, mode: 'static', issues: [] },
      flatRes.domMetrics!,
    );
    expect(
      foldedFlat.issues.some((i) => i.ruleId === 'FLAT_TYPOGRAPHY' && i.severity === 'warn'),
    ).toBe(true);
    expect(foldedFlat.issues.some((i) => i.ruleId === 'VIEWPORT_UNDERFILL')).toBe(false);

    // 4. Balanced layout with clear hierarchy and good fill emits neither warning
    const balancedHtml = `<!DOCTYPE html><html><body style="margin:0;background:#fff;color:#111;">
      <section style="padding:32px;display:flex;flex-direction:column;gap:120px;">
        <h1 style="margin:0;font-size:36px;">Executive Overview</h1>
        <h2 style="margin:0;font-size:22px;">Revenue Breakdown</h2>
        <p style="margin:0;font-size:14px;">Q1 recurring revenue rose 24%.</p>
        <p style="margin:0;font-size:14px;">Net retention held at 118%.</p>
        <p style="margin:0;font-size:14px;">Operating margin improved.</p>
      </section>
    </body></html>`;
    const balancedRes = await renderer.captureHtml({
      html: balancedHtml,
      width: 1280,
      height: 800,
      fullPage: false,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(balancedRes.domMetrics?.contentFillRatio).toBeGreaterThanOrEqual(0.45);
    expect(balancedRes.domMetrics?.typographyScaleRatio).toBeGreaterThanOrEqual(1.25);
    const foldedBalanced = foldDomAuditMetrics(
      { score: 100, mode: 'static', issues: [] },
      balancedRes.domMetrics!,
    );
    expect(foldedBalanced.issues).toEqual([]);
  }, 30_000);

  it('catches renderer exceptions in captureArtboardScreenshot and passes timeoutMs through', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { SqliteCanvasStore } = await import('../../src/server/store/sqlite-canvas-store.js');

    const dir = mkdtempSync(join(tmpdir(), 'oc-qs-throw-'));
    const store = new SqliteCanvasStore(join(dir, 'canvas.db'));
    try {
      const board = await store.createBoard({ name: 'Throw Board' });
      const artboard = await store.createArtboard({
        boardId: board.id,
        title: 'Screen',
        html: '<main><h1>Hi</h1></main>',
      });

      let receivedTimeoutMs: number | undefined;
      const throwingRenderer: ScreenshotRenderer = {
        isAvailable: async () => true,
        captureHtml: async (input) => {
          receivedTimeoutMs = input.timeoutMs;
          throw new Error('Simulated Chromium crash');
        },
        renderPdfPages: async () => [],
        close: async () => {},
      };

      const res = await captureArtboardScreenshot(
        store,
        throwingRenderer,
        () => 'http://127.0.0.1:4321',
        artboard.id,
        false,
        10_000,
      );
      expect(receivedTimeoutMs).toBe(10_000);
      expect(res.pngBytes).toBeUndefined();
      expect(res.report.mode).toBe('static_fallback');
      expect(res.report.fallbackReason).toContain('Simulated Chromium crash');
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
