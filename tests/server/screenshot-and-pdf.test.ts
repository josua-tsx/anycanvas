import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { extractPdfText, PdfError } from '../../src/server/pdf.js';
import { LocalChromiumRenderer } from '../../src/server/screenshot-renderer.js';
import { buildArtboardSrcdoc } from '../../src/shared/html-runtime.js';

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
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  );

  for (let i = 0; i < pageTexts.length; i += 1) {
    const pageNum = 4 + i * 2;
    const contentNum = pageNum + 1;
    const escaped = pageTexts[i]!.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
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
    const app = createCanvasApp({ store, assetsDir: join(dir, 'assets'), getPort: () => boundPort });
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
});
