import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { startVisionServer, type VisionServerHandle } from '../../src/server/vision/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const MINIMAL_PDF_BYTES = Buffer.from(
  `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 44 >> stream
BT /F1 18 Tf 24 140 Td (Vision Sidecar) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000335 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
405
%%EOF`,
  'utf8',
);

const serverHandles: CanvasServerHandle[] = [];
const visionHandles: VisionServerHandle[] = [];
let tempDir = '';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-cloud-vision-rest-'));
});

afterEach(async () => {
  while (serverHandles.length > 0) {
    await serverHandles.pop()?.close();
  }
  while (visionHandles.length > 0) {
    await visionHandles.pop()?.close();
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud Vision REST integration: Pro vs Free/Guest/Team & outage fallback (AC-3)', () => {
  it('gates PDF previews and handoff.zip previews to Pro workspaces and degrades cleanly on non-Pro, rate limit, or sidecar outage', async () => {
    let captureCalls = 0;
    let pdfCalls = 0;
    let failCapture = false;

    const sidecar = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'rest-vision-secret',
      engine: {
        checkExecutable: async () => true,
        getStats: () => ({ activeRenders: 0, rendersSinceLaunch: captureCalls + pdfCalls }),
        captureHtml: async () => {
          captureCalls += 1;
          if (failCapture) {
            return {
              mode: 'static_fallback',
              fallbackReason: 'Vision sidecar returned HTTP 500.',
            };
          }
          return {
            mode: 'chromium',
            imageBytes: new Uint8Array([137, 80, 78, 71]),
            mimeType: 'image/png',
            domMetrics: {
              horizontalOverflowPx: 0,
              clippedSelectors: [],
              lowContrastSelectors: [],
              brokenImages: [],
              runtimeErrors: [],
            },
          };
        },
        renderPdfPages: async () => {
          pdfCalls += 1;
          return [new Uint8Array([255, 216, 255, 217])];
        },
        close: async () => {},
      },
    });
    visionHandles.push(sidecar);

    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
        OPEN_CANVAS_VISION_URL: sidecar.url,
        OPEN_CANVAS_VISION_TOKEN: 'rest-vision-secret',
        OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN: '3',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    serverHandles.push(server);

    const proUser = createCloudTestSession(server.authStore, {
      providerUserId: 'pro-user',
      email: 'pro@example.com',
      name: 'Pro Owner',
      origin: 'https://app.example.com',
      host: 'app.example.com',
    });
    server.authStore.reconcileOwnerWorkspacePlans(proUser.user.id, new Set(['pro@example.com']));
    const freeUser = createCloudTestSession(server.authStore, {
      providerUserId: 'free-user',
      email: 'free@example.com',
      name: 'Free User',
      origin: 'https://app.example.com',
      host: 'app.example.com',
    });
    const viewerMember = createCloudTestSession(server.authStore, {
      providerUserId: 'team-viewer',
      email: 'viewer@example.com',
      name: 'Team Viewer',
      origin: 'https://app.example.com',
      host: 'app.example.com',
    });

    const api = (
      sessionHeaders: Record<string, string>,
      method: string,
      path: string,
      body?: unknown,
    ): Promise<{ status: number; body: Buffer }> => {
      return new Promise((resolve, reject) => {
        const rawBody = body !== undefined ? JSON.stringify(body) : undefined;
        const req = http.request(
          {
            host: '127.0.0.1',
            port: server.port,
            method,
            path,
            headers: {
              ...sessionHeaders,
              ...(rawBody !== undefined
                ? { 'Content-Length': String(Buffer.byteLength(rawBody)) }
                : {}),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
              resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) });
            });
          },
        );
        req.on('error', reject);
        if (rawBody !== undefined) {
          req.write(rawBody);
        }
        req.end();
      });
    };

    const jsonOf = <T>(res: { body: Buffer }): T => JSON.parse(res.body.toString('utf8')) as T;

    // 1. Free personal user: PDF reference & handoff.zip never touch sidecar
    const freeBoardRes = await api(freeUser.headers, 'POST', '/api/boards', { name: 'Free Board' });
    expect(freeBoardRes.status).toBe(201);
    const freeBoardId = jsonOf<{ board: { id: string } }>(freeBoardRes).board.id;

    await api(freeUser.headers, 'POST', `/api/boards/${freeBoardId}/artboards`, {
      title: 'Free Screen',
      viewportPreset: 'desktop',
      width: 800,
      height: 600,
      status: 'decided',
      html: '<div>Free</div>',
    });

    const freePdfRes = await api(
      freeUser.headers,
      'POST',
      `/api/boards/${freeBoardId}/references`,
      {
        filename: 'spec.pdf',
        role: 'spec',
        dataUrl: `data:application/pdf;base64,${MINIMAL_PDF_BYTES.toString('base64')}`,
      },
    );
    expect(freePdfRes.status).toBe(201);
    const freePdf = jsonOf<{
      reference: { status: string; statusNote?: string; previewAssetKeys: string[] };
    }>(freePdfRes).reference;
    expect(freePdf.status).toBe('degraded');
    expect(freePdf.statusNote).toContain('Upgrade to Team');
    expect(freePdf.previewAssetKeys).toEqual([]);
    expect(pdfCalls).toBe(0);

    const freeZipRes = await api(freeUser.headers, 'GET', `/api/boards/${freeBoardId}/handoff.zip`);
    expect(freeZipRes.status).toBe(200);
    const freeZipEntries = unzipSync(new Uint8Array(freeZipRes.body));
    expect(Object.keys(freeZipEntries).some((k) => k.startsWith('previews/'))).toBe(false);
    const freeHandoffJson = JSON.parse(
      Buffer.from(freeZipEntries['manifest.json']!).toString('utf8'),
    ) as {
      warnings: string[];
    };
    expect(freeHandoffJson.warnings.some((w) => w.includes('Upgrade to Team'))).toBe(true);
    expect(captureCalls).toBe(0);

    // 2. Pro team workspace + Pro team viewer downloading handoff.zip
    const teamRes = await api(proUser.headers, 'POST', '/api/workspaces', {
      name: 'Pro Design Team',
    });
    expect(teamRes.status).toBe(201);
    const teamId = jsonOf<{ workspace: { id: string } }>(teamRes).workspace.id;

    const inviteRes = await api(proUser.headers, 'POST', `/api/workspaces/${teamId}/invites`, {
      role: 'viewer',
    });
    expect(inviteRes.status).toBe(201);
    const inviteToken = jsonOf<{ invite: { token: string } }>(inviteRes).invite.token;
    const acceptRes = await api(
      viewerMember.headers,
      'POST',
      `/api/invites/${inviteToken}/accept`,
      {},
    );
    expect(acceptRes.status).toBe(200);

    const teamBoardRes = await api(proUser.headers, 'POST', '/api/boards', { name: 'Team Board' });
    expect(teamBoardRes.status).toBe(201);
    const teamBoardId = jsonOf<{ board: { id: string } }>(teamBoardRes).board.id;

    await api(proUser.headers, 'POST', `/api/boards/${teamBoardId}/artboards`, {
      title: 'Team Screen 1',
      viewportPreset: 'desktop',
      width: 800,
      height: 600,
      status: 'decided',
      html: '<div>Screen 1</div>',
    });
    await api(proUser.headers, 'POST', `/api/boards/${teamBoardId}/artboards`, {
      title: 'Team Screen 2',
      viewportPreset: 'desktop',
      width: 800,
      height: 600,
      status: 'decided',
      html: '<div>Screen 2</div>',
    });

    // Pro PDF upload -> calls sidecar and stores preview
    const teamPdfRes = await api(proUser.headers, 'POST', `/api/boards/${teamBoardId}/references`, {
      filename: 'team-spec.pdf',
      role: 'spec',
      dataUrl: `data:application/pdf;base64,${MINIMAL_PDF_BYTES.toString('base64')}`,
    });
    expect(teamPdfRes.status).toBe(201);
    const teamPdf = jsonOf<{ reference: { status: string; previewAssetKeys: string[] } }>(
      teamPdfRes,
    ).reference;
    expect(teamPdf.status).toBe('ready');
    expect(teamPdf.previewAssetKeys).toHaveLength(1);
    expect(pdfCalls).toBe(1);

    // Pro team viewer downloading handoff.zip -> gets previews (uses remaining 2/3 rate budget)
    const viewerZipRes = await api(
      viewerMember.headers,
      'GET',
      `/api/boards/${teamBoardId}/handoff.zip`,
    );
    expect(viewerZipRes.status).toBe(200);
    const viewerZipEntries = unzipSync(new Uint8Array(viewerZipRes.body));
    const previewKeys = Object.keys(viewerZipEntries).filter((k) => k.startsWith('previews/'));
    expect(previewKeys).toHaveLength(2);
    expect(captureCalls).toBe(2);

    // Rate limit (3/min) is now exhausted -> next handoff.zip degrades gracefully without hitting sidecar
    const limitedZipRes = await api(
      viewerMember.headers,
      'GET',
      `/api/boards/${teamBoardId}/handoff.zip`,
    );
    expect(limitedZipRes.status).toBe(200);
    const limitedZipEntries = unzipSync(new Uint8Array(limitedZipRes.body));
    expect(Object.keys(limitedZipEntries).some((k) => k.startsWith('previews/'))).toBe(false);
    const limitedJson = JSON.parse(
      Buffer.from(limitedZipEntries['manifest.json']!).toString('utf8'),
    ) as {
      warnings: string[];
    };
    expect(limitedJson.warnings.some((w) => w.includes('rate limit'))).toBe(true);
    expect(captureCalls).toBe(2);

    // 3. Downgraded Free team member gets owner-upgrade note and zero sidecar traffic
    server.authStore.reconcileOwnerWorkspacePlans(proUser.user.id, new Set());
    const downgradedZipRes = await api(
      viewerMember.headers,
      'GET',
      `/api/boards/${teamBoardId}/handoff.zip`,
    );
    expect(downgradedZipRes.status).toBe(200);
    const downgradedEntries = unzipSync(new Uint8Array(downgradedZipRes.body));
    const downgradedJson = JSON.parse(
      Buffer.from(downgradedEntries['manifest.json']!).toString('utf8'),
    ) as { warnings: string[] };
    expect(downgradedJson.warnings.some((w) => w.includes('team owner'))).toBe(true);
    expect(captureCalls).toBe(2);

    // 4. Pro personal outage short-circuits remaining handoff previews with one warning
    server.authStore.reconcileOwnerWorkspacePlans(proUser.user.id, new Set(['pro@example.com']));
    await api(proUser.headers, 'POST', `/api/workspaces/${proUser.workspace.id}/switch`, {});
    const pBoardRes = await api(proUser.headers, 'POST', '/api/boards', { name: 'Outage Board' });
    expect(pBoardRes.status).toBe(201);
    const pBoardId = jsonOf<{ board: { id: string } }>(pBoardRes).board.id;
    await api(proUser.headers, 'POST', `/api/boards/${pBoardId}/artboards`, {
      title: 'Outage 1',
      viewportPreset: 'desktop',
      width: 800,
      height: 600,
      status: 'decided',
      html: '<div>1</div>',
    });
    await api(proUser.headers, 'POST', `/api/boards/${pBoardId}/artboards`, {
      title: 'Outage 2',
      viewportPreset: 'desktop',
      width: 800,
      height: 600,
      status: 'decided',
      html: '<div>2</div>',
    });

    failCapture = true;
    const callsBeforeOutage = captureCalls;
    const outageZipRes = await api(proUser.headers, 'GET', `/api/boards/${pBoardId}/handoff.zip`);
    expect(outageZipRes.status).toBe(200);
    // Short-circuits after 1st failure instead of calling sidecar for Outage 2
    expect(captureCalls).toBe(callsBeforeOutage + 1);
    const outageEntries = unzipSync(new Uint8Array(outageZipRes.body));
    const outageJson = JSON.parse(
      Buffer.from(outageEntries['manifest.json']!).toString('utf8'),
    ) as { warnings: string[] };
    expect(outageJson.warnings.some((w) => w.includes('HTTP 500'))).toBe(true);
  });
});
