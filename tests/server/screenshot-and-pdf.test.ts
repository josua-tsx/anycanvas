import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPdfText, PdfError } from '../../src/server/pdf.js';
import {
  captureArtboardScreenshot,
  ingestBoardReference,
} from '../../src/server/quality-service.js';
import {
  LocalChromiumRenderer,
  type ScreenshotRenderer,
} from '../../src/server/screenshot-renderer.js';
import { foldDomAuditMetrics } from '../../src/shared/artboard-audit.js';
import { buildArtboardSrcdoc } from '../../src/shared/html-runtime.js';

const execFileAsync = promisify(execFile);

function readJpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new Error('Not a valid JPEG buffer');
  }
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const segmentLength = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (marker >= 0xc0 && marker <= 0xc3) {
      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
      return { width, height };
    }
    offset += 2 + segmentLength;
  }
  throw new Error('JPEG SOF marker not found');
}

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

  it('extracts text and renders up to maxPages <=800px JPEG previews from a multi-page PDF, and rejects corrupt/encrypted PDFs', async () => {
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

    const pageJpegs = await renderer.renderPdfPages(pdfBytes, 2);
    expect(pageJpegs).toHaveLength(2);
    for (const jpeg of pageJpegs) {
      expect(Array.from(jpeg.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
      const dims = readJpegDimensions(jpeg);
      expect(dims.width).toBeLessThanOrEqual(800);
      expect(jpeg.byteLength).toBeGreaterThan(200);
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
      '    pdfMagic: pages[0] ? Array.from(pages[0].slice(0, 3)) : null,',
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
    expect(parsed.pdfMagic).toEqual([0xff, 0xd8, 0xff]);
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
      "  const bRes = await client.callTool({ name: 'boards', arguments: { action: 'create', name: 'TSX Board' } });",
      '  const boardId = JSON.parse(bRes.content[0].text).board.id;',
      "  const aRes = await client.callTool({ name: 'create_artboards', arguments: { boardId, screens: [{ title: 'TSX Screen', html: '<main style=\"background:#fff;color:#111;padding:24px\"><h1>Hello TSX</h1></main>' }], includeScreenshot: true } });",
      '  const jsonBlock = aRes.content.find((b) => b.type === "text");',
      '  const imgBlock = aRes.content.find((b) => b.type === "image");',
      '  const payload = JSON.parse(jsonBlock.text);',
      '  const jpegBytes = imgBlock ? Array.from(Buffer.from(imgBlock.data, "base64").subarray(0, 3)) : null;',
      '  console.log(JSON.stringify({ mode: payload.audit.mode, fallbackReason: payload.audit.fallbackReason ?? null, jpegBytes }));',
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
      jpegBytes: number[] | null;
    };
    expect(parsed.mode).toBe('chromium');
    expect(parsed.fallbackReason).toBeNull();
    expect(parsed.jpegBytes).toEqual([0xff, 0xd8, 0xff]);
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

  it('scores gradient contrast against only the stops behind the text', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = `<!DOCTYPE html><html>
      <body style="margin:0;background:#f6f5fa;">
        <div style="position:relative;height:390px;background-color:#5f53d6;background-image:radial-gradient(40% 42% at 88% 40%,rgba(255,228,168,.9) 0%,rgba(255,228,168,0) 72%),linear-gradient(180deg,#5a4ed2 0px,#6558da 175px,#8d82e7 235px,#cdc6f4 300px,#f1effa 380px,#f6f5fa 390px);">
          <h1 id="top-title" style="position:absolute;top:20px;left:24px;margin:0;color:#fff;font-size:28px;">Hey, Lukman</h1>
          <p id="top-sub" style="position:absolute;top:70px;left:24px;margin:0;color:#fff;font-size:14px;">Ready for a good day?</p>
          <p id="bottom-bad" style="position:absolute;top:360px;left:24px;margin:0;color:#fff;font-size:14px;">Fades into white</p>
        </div>
        <div style="height:200px;background-image:linear-gradient(to right,#111827 0%,#111827 50%,#ffffff 50%,#ffffff 100%);">
          <p id="left-dark" style="margin:0;width:200px;padding:24px;color:#fff;font-size:14px;">Left half dark</p>
        </div>
      </body></html>`;

    const res = await renderer.captureHtml({
      html,
      width: 640,
      height: 600,
      serverOrigin: 'http://127.0.0.1:1',
    });
    expect(res.mode).toBe('chromium');
    const flagged = res.domMetrics?.lowContrastSelectors.map((item) => item.selector) ?? [];
    expect(flagged).not.toContain('#top-title');
    expect(flagged).not.toContain('#top-sub');
    expect(flagged).not.toContain('#left-dark');
    expect(flagged).toContain('#bottom-bad');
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

  it('captures <=800px JPEG checkpoints with identical DOM metrics to full-res PNG (AC-6)', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = `<!DOCTYPE html><html><body style="margin:0;background:#ffffff;color:#111827;">
      <main style="width:1400px;padding:32px;display:flex;flex-direction:column;gap:120px;">
        <h1 style="margin:0;font-size:36px;">Checkpoint Audit</h1>
        <p id="low-c" style="margin:0;color:#cccccc;background:#ffffff;font-size:14px;">Low contrast</p>
        <p style="margin:0;font-size:14px;">Body copy line one</p>
        <p style="margin:0;font-size:14px;">Body copy line two</p>
      </main>
    </body></html>`;

    const jpegRes = await renderer.captureHtml({
      html,
      width: 1280,
      height: 800,
      fullPage: false,
      format: 'jpeg',
      quality: 78,
      maxWidth: 800,
      serverOrigin: 'http://127.0.0.1:1',
    });

    const pngRes = await renderer.captureHtml({
      html,
      width: 1280,
      height: 800,
      fullPage: false,
      format: 'png',
      serverOrigin: 'http://127.0.0.1:1',
    });

    expect(jpegRes.mode).toBe('chromium');
    expect(jpegRes.mimeType).toBe('image/jpeg');
    expect(jpegRes.pngBytes).toBeUndefined();
    expect(jpegRes.imageBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(jpegRes.imageBytes!.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    expect(readJpegDimensions(jpegRes.imageBytes!)).toEqual({ width: 800, height: 500 });

    expect(pngRes.mode).toBe('chromium');
    expect(pngRes.mimeType).toBe('image/png');
    expect(jpegRes.domMetrics).toEqual(pngRes.domMetrics);
  }, 30_000);

  it('handles all four (includeScreenshot, domAudit) combinations in captureArtboardScreenshot (AC-6)', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { SqliteCanvasStore } = await import('../../src/server/store/sqlite-canvas-store.js');

    const dir = mkdtempSync(join(tmpdir(), 'oc-qs-matrix-'));
    const store = new SqliteCanvasStore(join(dir, 'canvas.db'));
    const realRenderer = new LocalChromiumRenderer();
    renderers.push(realRenderer);

    let captureCalls = 0;
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: () => realRenderer.isAvailable(),
      captureHtml: async (input) => {
        captureCalls += 1;
        return realRenderer.captureHtml(input);
      },
      renderPdfPages: (pdfBytes, maxPages) => realRenderer.renderPdfPages(pdfBytes, maxPages),
      close: () => realRenderer.close(),
    };

    try {
      const board = await store.createBoard({ name: 'Matrix Board' });
      const artboard = await store.createArtboard({
        boardId: board.id,
        title: 'Matrix Screen',
        html: '<main style="background:#fff;color:#111;padding:32px"><h1 style="font-size:32px">Hello</h1><p style="font-size:14px">World</p></main>',
        width: 1280,
        height: 800,
      });

      // (true, true) default fullRes: false -> chromium + <=800px JPEG
      const ttJpeg = await captureArtboardScreenshot(
        store,
        spyRenderer,
        () => 'http://127.0.0.1:4321',
        artboard.id,
        { includeScreenshot: true, domAudit: true, fullPage: false, fullRes: false },
      );
      expect(ttJpeg.report.mode).toBe('chromium');
      expect(ttJpeg.report.domMetrics).toBeDefined();
      expect(ttJpeg.mimeType).toBe('image/jpeg');
      expect(ttJpeg.imageBytes).toBeInstanceOf(Uint8Array);
      expect(readJpegDimensions(ttJpeg.imageBytes!).width).toBeLessThanOrEqual(800);
      expect(captureCalls).toBe(1);

      // (true, true, fullRes: true) -> chromium + PNG
      const ttPng = await captureArtboardScreenshot(
        store,
        spyRenderer,
        () => 'http://127.0.0.1:4321',
        artboard.id,
        { includeScreenshot: true, domAudit: true, fullPage: false, fullRes: true },
      );
      expect(ttPng.report.mode).toBe('chromium');
      expect(ttPng.mimeType).toBe('image/png');
      expect(Array.from(ttPng.imageBytes!.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(Array.from(ttPng.pngBytes!.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(captureCalls).toBe(2);

      // (false, true) -> chromium DOM audit without image bytes
      const ft = await captureArtboardScreenshot(
        store,
        spyRenderer,
        () => 'http://127.0.0.1:4321',
        artboard.id,
        { includeScreenshot: false, domAudit: true },
      );
      expect(ft.report.mode).toBe('chromium');
      expect(ft.report.domMetrics).toBeDefined();
      expect(ft.imageBytes).toBeUndefined();
      expect(ft.pngBytes).toBeUndefined();
      expect(captureCalls).toBe(3);

      // (true, false) -> static audit + <=800px JPEG without DOM folding
      const tf = await captureArtboardScreenshot(
        store,
        spyRenderer,
        () => 'http://127.0.0.1:4321',
        artboard.id,
        { includeScreenshot: true, domAudit: false, fullPage: false },
      );
      expect(tf.report.mode).toBe('static');
      expect(tf.report.domMetrics).toBeUndefined();
      expect(tf.mimeType).toBe('image/jpeg');
      expect(readJpegDimensions(tf.imageBytes!).width).toBeLessThanOrEqual(800);
      expect(captureCalls).toBe(4);

      // (false, false) -> static audit with 0 Chromium calls
      const ff = await captureArtboardScreenshot(
        store,
        spyRenderer,
        () => 'http://127.0.0.1:4321',
        artboard.id,
        { includeScreenshot: false, domAudit: false },
      );
      expect(ff.report.mode).toBe('static');
      expect(ff.imageBytes).toBeUndefined();
      expect(captureCalls).toBe(4);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('stores <=800px JPEG PDF page previews on ingest while remaining compatible with existing .png assets (AC-8)', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { LocalDiskAssetStore } = await import('../../src/server/asset-store.js');
    const { SqliteCanvasStore } = await import('../../src/server/store/sqlite-canvas-store.js');

    const dir = mkdtempSync(join(tmpdir(), 'oc-pdf-jpeg-'));
    const store = new SqliteCanvasStore(join(dir, 'canvas.db'));
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    try {
      const board = await store.createBoard({ name: 'PDF JPEG Board' });
      const pdfBytes = buildMinimalPdf(['Page 1 Brand', 'Page 2 Tokens']);
      const dataUrl = `data:application/pdf;base64,${Buffer.from(pdfBytes).toString('base64')}`;

      const ref = await ingestBoardReference(store, assetStore, renderer, board.id, {
        filename: 'brand-guide.pdf',
        role: 'brand',
        dataUrl,
      });

      expect(ref.status).toBe('ready');
      expect(ref.previewAssetKeys).toHaveLength(2);
      for (const key of ref.previewAssetKeys) {
        expect(key.endsWith('.jpg')).toBe(true);
        const stored = await assetStore.get(key);
        expect(stored?.mimeType).toBe('image/jpeg');
        expect(readJpegDimensions(stored!.bytes).width).toBeLessThanOrEqual(800);
      }

      // Compatibility check: pre-existing .png asset keys still read as image/png
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      );
      const legacyPng = await assetStore.put(new Uint8Array(tinyPng), 'image/png', 'png');
      const readLegacy = await assetStore.get(legacyPng.assetKey);
      expect(readLegacy?.mimeType).toBe('image/png');
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('flags text cut off by an overflow:hidden ancestor or spilling out of its card', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = `<!DOCTYPE html><html><body style="margin:0;background:#000;color:#fff;font-family:sans-serif">
      <div style="position:relative;width:390px;height:400px;overflow:hidden;background:#000">
        <div style="display:flex;gap:10px;padding:0 20px">
          <div style="flex:none;width:150px;height:80px;background:#151517"><p id="fits" style="margin:12px">Steps</p></div>
          <div style="flex:none;width:150px;height:80px;background:#151517"><p style="margin:12px">Sleep</p></div>
          <div style="flex:none;width:150px;height:80px;background:#151517"><p id="cut-label" style="margin:12px">Resting HR</p></div>
        </div>
        <div style="display:flex;gap:10px;padding:0 20px;overflow-x:auto">
          <div style="flex:none;width:150px;height:60px;background:#151517"></div>
          <div style="flex:none;width:150px;height:60px;background:#151517"></div>
          <div style="flex:none;width:150px;height:60px;background:#151517"><p id="scroll-peek" style="margin:12px">Seoul in spring</p></div>
        </div>
        <div style="margin:20px;width:160px;height:60px;background:#151517">
          <div style="height:56px"></div>
          <div id="escaped-label" style="font-size:12px">M T W T F S S</div>
        </div>
        <div style="position:relative;margin:20px;width:36px;height:36px;border-radius:50%;background:#222">
          <span id="corner-badge" style="position:absolute;top:-4px;right:-4px;width:16px;height:16px;border-radius:50%;background:#c2410c;font-size:9px;text-align:center">7</span>
        </div>
        <div style="position:absolute;left:0;right:0;top:300px;height:100px;overflow-y:auto;background:#111">
          <div style="height:120px"></div><div id="below-fold-sheet">This week</div>
        </div>
        <div style="position:absolute;left:200px;right:0;top:300px;height:100px;overflow-y:auto">
          <div style="height:140px"></div><h2 id="below-fold-page" style="margin:0">Bedroom</h2>
        </div>
      </div>
    </body></html>`;

    const capture = await renderer.captureHtml({
      html,
      width: 390,
      height: 400,
      serverOrigin: 'http://127.0.0.1:1',
      includeScreenshot: false,
      domAudit: true,
    });

    expect(capture.mode).toBe('chromium');
    const clipped = capture.domMetrics?.clippedSelectors ?? [];
    expect(clipped).toContain('#cut-label');
    expect(clipped).toContain('#escaped-label');
    expect(clipped).not.toContain('#fits');
    expect(clipped).not.toContain('#corner-badge');
    expect(clipped).not.toContain('#scroll-peek');
    expect(clipped).not.toContain('#below-fold-sheet');
    expect(clipped).not.toContain('#below-fold-page');
  }, 30_000);

  it('flags text painted over by an earlier background layer but not by a later floating bar', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = `<!DOCTYPE html><html><body style="margin:0;font-family:sans-serif;color:#0b1220">
      <div style="position:relative;width:390px;height:400px;overflow:hidden">
        <div style="position:absolute;left:0;right:0;top:0;height:220px;background:linear-gradient(#bcdcff,#ffffff)"></div>
        <p id="on-sky" style="position:relative;margin:20px">Morning, Mika</p>
        <p id="hidden-bio" style="margin:20px">Weekend island hopper. Will plan your itinerary.</p>
        <p id="under-nav" style="position:absolute;left:20px;top:330px;margin:0">Scrolls under the tab bar</p>
        <nav style="position:absolute;left:0;right:0;top:320px;height:60px;background:#ffffff"></nav>
      </div>
    </body></html>`;

    const capture = await renderer.captureHtml({
      html,
      width: 390,
      height: 400,
      serverOrigin: 'http://127.0.0.1:1',
      includeScreenshot: false,
      domAudit: true,
    });

    const occluded = capture.domMetrics?.occludedSelectors ?? [];
    expect(occluded).toContain('#hidden-bio');
    expect(occluded).not.toContain('#on-sky');
    expect(occluded).not.toContain('#under-nav');
  }, 30_000);

  it('lets artboard styles override board component rules while board :root tokens still win', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = buildArtboardSrcdoc({
      artboardId: 'cascade',
      html: `<style>:root { --surface: #ffffff; } .label { color: #ffffff; }</style>
        <div style="background:#000;padding:20px"><p id="label" class="label">Override wins</p></div>
        <div style="background:var(--surface);padding:20px"><p id="on-surface" style="color:#ffffff">Token wins</p></div>`,
      boardTokensCss: ':root { --surface: #0b1220; }\n.label { color: #333333; }',
      vendorBaseUrl: 'http://127.0.0.1:1',
      precompiledTailwindCss: '',
    });

    const capture = await renderer.captureHtml({
      html,
      width: 390,
      height: 300,
      serverOrigin: 'http://127.0.0.1:1',
      includeScreenshot: false,
      domAudit: true,
    });

    const flagged = (capture.domMetrics?.lowContrastSelectors ?? []).map((s) => s.selector);
    expect(flagged).not.toContain('#label');
    expect(flagged).not.toContain('#on-surface');
  }, 30_000);

  it('ignores intentional ellipsis truncation in CLIPPED_TEXT and reports textSnippet on low-contrast elements', async () => {
    const renderer = new LocalChromiumRenderer();
    renderers.push(renderer);

    const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#ffffff;color:#111827;font-family:sans-serif">
      <div id="intentional-ellipsis" style="width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Very long sidebar title that truncates cleanly</div>
      <div id="broken-clip" style="width:90px;overflow:hidden;white-space:nowrap">Unintended clipped text overflowing without ellipsis</div>
      <span id="faint-pill" style="color:#9ca3af;background:#ffffff;font-size:13px">Connected</span>
    </body></html>`;

    const capture = await renderer.captureHtml({
      html,
      width: 640,
      height: 480,
      serverOrigin: 'http://127.0.0.1:1',
      includeScreenshot: false,
      domAudit: true,
    });

    expect(capture.mode).toBe('chromium');
    expect(capture.domMetrics?.clippedSelectors).not.toContain('#intentional-ellipsis');
    expect(capture.domMetrics?.clippedSelectors).toContain('#broken-clip');

    const faint = capture.domMetrics?.lowContrastSelectors.find(
      (item) => item.selector === '#faint-pill',
    );
    expect(faint).toBeDefined();
    expect(faint?.textSnippet).toBe('Connected');
    expect(faint!.ratio).toBeLessThan(4.5);
  }, 30_000);
});
