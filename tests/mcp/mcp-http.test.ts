import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentActivityTracker } from '../../src/server/agent-activity.js';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  type ArtboardVersion,
  type Comment,
  MAX_ARTBOARD_HTML_BYTES,
} from '../../src/shared/types.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === 'text')?.text;
  if (!firstText) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(firstText) as T;
}

const EXPECTED_TOOLS = [
  'boards',
  'organize_board',
  'design_system',
  'get_artboard',
  'create_artboards',
  'update_artboard',
  'delete_artboard',
  'inspect_artboard',
  'board_feedback',
  'board_references',
  'manage_flows',
  'export_handoff',
].sort();

const TINY_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(TINY_PNG_BYTES).toString('base64')}`;
const TINY_JPG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

let tempDir = '';
let dbPath = '';
let handle: CanvasServerHandle;
let client: Client;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-mcp-'));
  dbPath = join(tempDir, 'canvas.db');
  handle = await startCanvasServer({
    port: 0,
    dbPath,
  });
  client = new Client({ name: 'test-http-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${handle.url}/mcp`), {
    requestInit: { headers: { Connection: 'close' } },
  });
  await client.connect(transport);
});

afterEach(async () => {
  await client.close();
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('MCP Streamable HTTP Gateway (/mcp)', () => {
  it('exposes exactly 12 consolidated tools, flattened tweakControls schema, and <=10,400 char overhead (AC-1)', async () => {
    const toolsList = await client.listTools();
    const promptsList = await client.listPrompts();
    const instructions = client.getInstructions() ?? '';

    expect(toolsList.tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);
    expect(instructions).toBe(OPEN_CANVAS_MCP_INSTRUCTIONS);

    const createArtboardTool = toolsList.tools.find((t) => t.name === 'create_artboards');
    const screens = (
      createArtboardTool?.inputSchema as { properties?: { screens?: { items?: unknown } } }
    )?.properties?.screens;
    expect(screens?.items).toBeDefined();
    expect(JSON.stringify(screens)).not.toContain('anyOf');
    expect(JSON.stringify(screens)).not.toContain('oneOf');

    const combinedChars =
      JSON.stringify(toolsList.tools).length +
      instructions.length +
      JSON.stringify(promptsList.prompts).length;
    expect(combinedChars).toBeLessThanOrEqual(10_400);
  });

  it('returns lean metadata for boards, design_system, artboards, and export_handoff (AC-2, AC-9)', async () => {
    // 1. create_board & list_boards omit designMd/tokensCss
    const { board } = parseToolJson<{
      board: {
        id: string;
        name: string;
        hasDesignMd: boolean;
        designMdBytes: number;
        hasTokensCss: boolean;
        tokensCssBytes: number;
        designMd?: string;
        tokensCss?: string;
      };
    }>(
      await client.callTool({
        name: 'boards',
        arguments: {
          action: 'create',
          name: 'Checkout Flow',
          designMd: '# Checkout\nMinimalist cards',
          tokensCss: ':root { --brand: #4f46e5; }',
        },
      }),
    );
    expect(board.name).toBe('Checkout Flow');
    expect(board.hasDesignMd).toBe(true);
    expect(board.designMdBytes).toBeGreaterThan(0);
    expect(board.hasTokensCss).toBe(true);
    expect(board.tokensCssBytes).toBeGreaterThan(0);
    expect(board.designMd).toBeUndefined();
    expect(board.tokensCss).toBeUndefined();

    const { boards } = parseToolJson<{ boards: Array<typeof board> }>(
      await client.callTool({ name: 'boards', arguments: { action: 'list' } }),
    );
    expect(boards).toHaveLength(1);
    expect(boards[0]?.designMd).toBeUndefined();
    expect(boards[0]?.tokensCss).toBeUndefined();

    // 2. design_system get, update, list_skills, apply_skill, scan_codebase, import_tokens
    const dsGet = parseToolJson<{ boardId: string; designMd: string; tokensCss: string }>(
      await client.callTool({
        name: 'design_system',
        arguments: { action: 'get', boardId: board.id },
      }),
    );
    expect(dsGet.designMd).toBe('# Checkout\nMinimalist cards');
    expect(dsGet.tokensCss).toBe(':root { --brand: #4f46e5; }');

    const dsUpdate = parseToolJson<{
      boardId: string;
      updated: boolean;
      designMdBytes: number;
      tokensCssBytes: number;
      designMd?: string;
    }>(
      await client.callTool({
        name: 'design_system',
        arguments: {
          action: 'update',
          boardId: board.id,
          designMd: '# Checkout v2',
          tokensCss: ':root { --brand: #0ea5e9; }',
        },
      }),
    );
    expect(dsUpdate.updated).toBe(true);
    expect(dsUpdate.designMd).toBeUndefined();

    await client.callTool({
      name: 'design_system',
      arguments: {
        action: 'update',
        boardId: board.id,
        mode: 'merge',
        tokensCss: ':root { --success: #1d7a4f; }',
      },
    });
    const merged = parseToolJson<{ designMd: string; tokensCss: string }>(
      await client.callTool({
        name: 'design_system',
        arguments: { action: 'get', boardId: board.id },
      }),
    );
    expect(merged.tokensCss).toContain('--brand: #0ea5e9');
    expect(merged.tokensCss).toContain('--success: #1d7a4f');
    expect(merged.designMd).toBe('# Checkout v2');

    const { skills } = parseToolJson<{
      skills: Array<{ id: string; name: string; designMd?: string; tokensCss?: string }>;
    }>(await client.callTool({ name: 'design_system', arguments: { action: 'list_skills' } }));
    expect(skills.map((p) => p.id)).toEqual([
      'neutral',
      'apple-hig',
      'precision-saas',
      'editorial-swiss',
      'warm-craft',
      'bold-brutalist',
      'mobile-native',
    ]);
    expect(skills[0]?.id).toBe('neutral');
    expect(skills[1]?.tokensCss).toContain(':root');

    const applyRes = parseToolJson<{ boardId: string; updated: boolean; designMd?: string }>(
      await client.callTool({
        name: 'design_system',
        arguments: {
          action: 'apply_skill',
          boardId: board.id,
          skillId: 'precision-saas',
          mode: 'merge',
        },
      }),
    );
    expect(applyRes.updated).toBe(true);
    expect(applyRes.designMd).toBeUndefined();

    const repoDir = join(tempDir, 'sample-repo');
    const srcCssDir = join(repoDir, 'src');
    mkdtempSync(join(tempDir, 'dummy'));
    await import('node:fs/promises').then(async (fs) => {
      await fs.mkdir(srcCssDir, { recursive: true });
      writeFileSync(join(repoDir, 'DESIGN.md'), '# Repo DS\n## Tokens\nSharp.');
      writeFileSync(
        join(srcCssDir, 'tokens.css'),
        ':root { --surface: #fafaf9; --accent: #0f766e; }',
      );
    });

    const scanDry = parseToolJson<{
      updated: boolean;
      scanSummary: { tokenCount: number; applied: boolean };
      tokensCss?: string;
    }>(
      await client.callTool({
        name: 'design_system',
        arguments: { action: 'scan_codebase', boardId: board.id, rootPath: repoDir, dryRun: true },
      }),
    );
    expect(scanDry.updated).toBe(false);
    expect(scanDry.scanSummary.applied).toBe(false);
    expect(scanDry.tokensCss).toContain('--accent');

    const scanApply = parseToolJson<{
      updated: boolean;
      scanSummary: { tokenCount: number; applied: boolean };
      tokensCss?: string;
    }>(
      await client.callTool({
        name: 'design_system',
        arguments: { action: 'scan_codebase', boardId: board.id, rootPath: repoDir },
      }),
    );
    expect(scanApply.updated).toBe(true);
    expect(scanApply.scanSummary.applied).toBe(true);
    expect(scanApply.tokensCss).toBeUndefined();

    const importRes = parseToolJson<{ updated: boolean; tokenCount: number }>(
      await client.callTool({
        name: 'design_system',
        arguments: {
          action: 'import_tokens',
          boardId: board.id,
          content: ':root { --ink: #111827; }',
          format: 'css',
        },
      }),
    );
    expect(importRes.updated).toBe(true);
    expect(importRes.tokenCount).toBe(1);

    // 3. Create artboards & list_artboards lean projection
    const { artboardSummary: a1 } = parseToolJson<{
      artboardSummary: { id: string; htmlBytes: number; html?: string };
    }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            {
              title: 'Cart',
              html: '<style>:root { --accent: #0f766e; }</style><main style="color:var(--ink)"><h1>Cart</h1></main>',
            },
          ],
        },
      }),
    );
    expect(a1.html).toBeUndefined();
    expect(a1.htmlBytes).toBeGreaterThan(0);

    const { artboards } = parseToolJson<{
      artboards: Array<{ id: string; html?: string; tokensCss?: string; tweakControls?: unknown }>;
    }>(await client.callTool({ name: 'boards', arguments: { action: 'get', boardId: board.id } }));
    expect(artboards).toHaveLength(1);
    expect(artboards[0]?.html).toBeUndefined();
    expect(artboards[0]?.tokensCss).toBeUndefined();
    expect(artboards[0]?.tweakControls).toBeUndefined();

    // 4. update_board validations & combined update
    const noopBoard = await client.callTool({
      name: 'boards',
      arguments: { action: 'update', boardId: board.id },
    });
    expect(noopBoard.isError).toBe(true);

    const promoteWithoutId = await client.callTool({
      name: 'boards',
      arguments: { action: 'update', boardId: board.id, promoteSystem: true },
    });
    expect(promoteWithoutId.isError).toBe(true);

    const dryRunWithName = await client.callTool({
      name: 'boards',
      arguments: {
        action: 'update',
        boardId: board.id,
        name: 'Nope',
        decidedArtboardId: a1.id,
        dryRun: true,
      },
    });
    expect(dryRunWithName.isError).toBe(true);

    const updatedBoard = parseToolJson<{
      board: {
        name: string;
        decidedArtboardId: string | null;
        prototypeStartArtboardId: string | null;
      };
      promotedPreview?: { tokenCount: number };
    }>(
      await client.callTool({
        name: 'boards',
        arguments: {
          action: 'update',
          boardId: board.id,
          name: 'Checkout v2',
          decidedArtboardId: a1.id,
          prototypeStartArtboardId: a1.id,
          promoteSystem: true,
          mode: 'merge',
        },
      }),
    );
    expect(updatedBoard.board.name).toBe('Checkout v2');
    expect(updatedBoard.board.decidedArtboardId).toBe(a1.id);
    expect(updatedBoard.board.prototypeStartArtboardId).toBe(a1.id);
    expect(updatedBoard.promotedPreview?.tokenCount).toBe(1);

    // 5. export_handoff omits designMd/tokensCss on nested board and supports includeHtml: false
    const handoffFull = parseToolJson<{
      board: { id: string; designMd?: string; tokensCss?: string };
      designMd: string;
      tokensCss: string;
      artboards: Array<{ id: string; html?: string; htmlBytes?: number }>;
    }>(await client.callTool({ name: 'export_handoff', arguments: { boardId: board.id } }));
    expect(handoffFull.board.designMd).toBeUndefined();
    expect(handoffFull.board.tokensCss).toBeUndefined();
    expect(handoffFull.designMd.length).toBeGreaterThan(0);
    expect(handoffFull.artboards[0]?.html).toContain('Cart');

    const handoffNoHtml = parseToolJson<{
      artboards: Array<{ id: string; html?: string; htmlBytes?: number }>;
    }>(
      await client.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, includeHtml: false },
      }),
    );
    expect(handoffNoHtml.artboards[0]?.html).toBeUndefined();
    expect(handoffNoHtml.artboards[0]?.htmlBytes).toBeGreaterThan(0);
  });

  it('defaults create_artboard and update_artboard to static audit with 0 Chromium calls, and supports opt-in JPEG/PNG + fallback (AC-3)', async () => {
    let captureCount = 0;
    let shouldFail = false;
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: async () => !shouldFail,
      captureHtml: async ({ format }) => {
        captureCount += 1;
        if (shouldFail) {
          return { mode: 'static_fallback', fallbackReason: 'Simulated Chromium outage' };
        }
        return format === 'png'
          ? {
              mode: 'chromium',
              imageBytes: TINY_PNG_BYTES,
              pngBytes: TINY_PNG_BYTES,
              mimeType: 'image/png',
              domMetrics: {
                horizontalOverflowPx: 0,
                clippedSelectors: [],
                lowContrastSelectors: [],
                brokenImages: [],
                runtimeErrors: [],
              },
            }
          : {
              mode: 'chromium',
              imageBytes: TINY_JPG_BYTES,
              mimeType: 'image/jpeg',
              domMetrics: {
                horizontalOverflowPx: 0,
                clippedSelectors: [],
                lowContrastSelectors: [],
                brokenImages: [],
                runtimeErrors: [],
              },
            };
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };

    const srv = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'spy.db'),
      screenshotRenderer: spyRenderer,
    });
    const c = new Client({ name: 'spy-client', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${srv.url}/mcp`)));

    try {
      const { board } = parseToolJson<{ board: { id: string } }>(
        await c.callTool({
          name: 'boards',
          arguments: {
            action: 'create',
            name: 'Static Default Board',
            designMd: '# Rules',
            tokensCss: ':root { --bg: #fff; --ink: #111; }',
          },
        }),
      );

      // Clean artboard with design system -> no nextAction, 0 Chromium calls, no image block
      const cleanCreate = await c.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            {
              title: 'Clean Screen',
              html: '<main style="background:var(--bg);color:var(--ink)"><h1>Clean</h1></main>',
            },
          ],
        },
      });
      const cleanPayload = parseToolJson<{
        artboardSummary: { id: string; html?: string };
        audit: ArtboardAuditReport;
        nextAction?: string;
        rubric?: unknown;
      }>(cleanCreate);
      expect(captureCount).toBe(0);
      expect(cleanPayload.artboardSummary.html).toBeUndefined();
      expect(cleanPayload.rubric).toBeUndefined();
      expect(cleanPayload.audit.mode).toBe('static');
      expect(cleanPayload.nextAction).toBeUndefined();
      expect((cleanCreate.content as Array<{ type: string }>).some((b) => b.type === 'image')).toBe(
        false,
      );

      // Static error triggers actionable nextAction
      const badCreate = parseToolJson<{
        artboardSummary: { id: string };
        audit: ArtboardAuditReport;
        nextAction?: string;
      }>(
        await c.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              { title: 'Lorem Screen', html: '<main><p>Lorem ipsum dolor sit amet</p></main>' },
            ],
          },
        }),
      );
      expect(captureCount).toBe(0);
      expect(badCreate.audit.issues.some((i) => i.ruleId === 'LOREM_IPSUM')).toBe(true);
      expect(badCreate.nextAction).toContain('blocking audit error');

      // Opt-in includeScreenshot: true -> JPEG checkpoint
      const optInJpeg = await c.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: cleanPayload.artboardSummary.id,
          edits: [{ oldText: 'Clean', newText: 'Refined' }],
          includeScreenshot: true,
        },
      });
      expect(captureCount).toBe(1);
      const jpegBlock = (optInJpeg.content as Array<{ type: string; mimeType?: string }>).find(
        (b) => b.type === 'image',
      );
      expect(jpegBlock?.mimeType).toBe('image/jpeg');

      // Opt-in includeScreenshot: true + fullRes: true -> PNG
      const optInPng = await c.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: cleanPayload.artboardSummary.id,
          edits: [{ oldText: 'Refined', newText: 'FullRes' }],
          includeScreenshot: true,
          fullRes: true,
        },
      });
      expect(captureCount).toBe(2);
      const pngBlock = (optInPng.content as Array<{ type: string; mimeType?: string }>).find(
        (b) => b.type === 'image',
      );
      expect(pngBlock?.mimeType).toBe('image/png');

      // Chromium failure degrades cleanly to static_fallback while persisting write
      shouldFail = true;
      const fallbackRes = await c.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: cleanPayload.artboardSummary.id,
          edits: [{ oldText: 'FullRes', newText: 'PersistedOnFallback' }],
          includeScreenshot: true,
        },
      });
      const fallbackPayload = parseToolJson<{ audit: ArtboardAuditReport }>(fallbackRes);
      expect(fallbackPayload.audit.mode).toBe('static_fallback');
      expect(fallbackPayload.audit.fallbackReason).toContain('Simulated Chromium outage');
      expect((fallbackRes.content as Array<{ type: string }>).some((b) => b.type === 'image')).toBe(
        false,
      );

      const persisted = parseToolJson<{ artboard: Artboard }>(
        await c.callTool({
          name: 'get_artboard',
          arguments: { artboardId: cleanPayload.artboardSummary.id },
        }),
      );
      expect(persisted.artboard.html).toContain('PersistedOnFallback');
    } finally {
      await c.close();
      await srv.close();
    }
  });

  it('patches HTML sequentially via update_artboard({ edits }) and rejects invalid edits atomically (AC-4)', async () => {
    const { board } = parseToolJson<{ board: { id: string } }>(
      await client.callTool({
        name: 'boards',
        arguments: { action: 'create', name: 'Edits Board' },
      }),
    );
    const { artboardSummary } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            {
              title: 'Patchable',
              html: '<main>\n  <h1>Alpha</h1>\n  <p>Tag</p>\n  <p>Tag</p>\n</main>',
            },
          ],
        },
      }),
    );

    const patched = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: artboardSummary.id,
          edits: [
            { oldText: '<h1>Alpha</h1>', newText: '<h1>Beta</h1>' },
            { oldText: '<h1>Beta</h1>', newText: '<h1>Gamma</h1>' },
            { oldText: '<p>Tag</p>', newText: '<p>Item</p>', replaceAll: true },
          ],
        },
      }),
    );
    expect(patched.artboardSummary.id).toBe(artboardSummary.id);

    const afterPatch = parseToolJson<{ artboard: Artboard; versions: ArtboardVersion[] }>(
      await client.callTool({
        name: 'get_artboard',
        arguments: { artboardId: artboardSummary.id },
      }),
    );
    expect(afterPatch.versions).toHaveLength(2);
    expect(afterPatch.artboard.html).toContain('<h1>Gamma</h1>');
    expect(afterPatch.artboard.html).toContain('<p>Item</p>\n  <p>Item</p>');

    // Reject html + edits, empty edits, empty oldText, 0 matches, ambiguous match atomically
    const badPayloads: Array<Record<string, unknown>> = [
      {
        artboardId: artboardSummary.id,
        html: '<p>x</p>',
        edits: [{ oldText: 'Gamma', newText: 'Delta' }],
      },
      { artboardId: artboardSummary.id, edits: [] },
      { artboardId: artboardSummary.id, edits: [{ oldText: '', newText: 'x' }] },
      {
        artboardId: artboardSummary.id,
        edits: [
          { oldText: 'Gamma', newText: 'WouldRevert' },
          { oldText: 'MissingText', newText: 'Nope' },
        ],
      },
      {
        artboardId: artboardSummary.id,
        edits: [{ oldText: '<p>Item</p>', newText: '<p>One</p>' }],
      },
    ];

    for (const args of badPayloads) {
      const res = await client.callTool({ name: 'update_artboard', arguments: args });
      expect(res.isError).toBe(true);
      expect(parseToolJson<{ code: string }>(res).code).toBe('VALIDATION_ERROR');
    }

    const afterRejections = parseToolJson<{ artboard: Artboard; versions: ArtboardVersion[] }>(
      await client.callTool({
        name: 'get_artboard',
        arguments: { artboardId: artboardSummary.id },
      }),
    );
    expect(afterRejections.versions).toHaveLength(2);
    expect(afterRejections.artboard.html).toContain('<h1>Gamma</h1>');
  });

  it('slices HTML in get_artboard via includeHtml, includeBoardTokens, search, and startLine/endLine (AC-5)', async () => {
    const { board } = parseToolJson<{ board: { id: string } }>(
      await client.callTool({
        name: 'boards',
        arguments: {
          action: 'create',
          name: 'Slice Board',
          tokensCss: ':root { --brand: #123456; }',
        },
      }),
    );
    const lines = Array.from({ length: 12 }, (_, i) => `<div>Line ${i + 1}</div>`);
    lines[7] = '<button data-cta="buy">Purchase Now</button>';
    const { artboardSummary } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: { boardId: board.id, screens: [{ title: 'Lines', html: lines.join('\n') }] },
      }),
    );

    // Default omits boardTokensCss
    const defaultGet = parseToolJson<{
      artboard: { html?: string };
      boardTokensCss?: string;
    }>(
      await client.callTool({
        name: 'get_artboard',
        arguments: { artboardId: artboardSummary.id },
      }),
    );
    expect(defaultGet.artboard.html).toContain('Purchase Now');
    expect(defaultGet.boardTokensCss).toBeUndefined();

    // includeHtml: false + includeBoardTokens: true
    const metaOnly = parseToolJson<{
      artboard: { id: string; html?: string };
      boardTokensCss?: string;
      versions: ArtboardVersion[];
    }>(
      await client.callTool({
        name: 'get_artboard',
        arguments: { artboardId: artboardSummary.id, includeHtml: false, includeBoardTokens: true },
      }),
    );
    expect(metaOnly.artboard.html).toBeUndefined();
    expect(metaOnly.boardTokensCss).toBe(':root { --brand: #123456; }');
    expect(metaOnly.versions).toHaveLength(1);

    // search mode
    const searchRes = parseToolJson<{
      artboard: { html?: string };
      htmlSlice: string;
      totalLines: number;
      returnedLines: number;
      truncated: boolean;
      matchCount: number;
      versionCount?: number;
      versions?: ArtboardVersion[];
    }>(
      await client.callTool({
        name: 'get_artboard',
        arguments: { artboardId: artboardSummary.id, search: 'purchase now' },
      }),
    );
    expect(searchRes.artboard.html).toBeUndefined();
    expect(searchRes.versions).toBeUndefined();
    expect(searchRes.versionCount).toBe(1);
    expect(searchRes.totalLines).toBe(12);
    expect(searchRes.matchCount).toBe(1);
    expect(searchRes.returnedLines).toBe(7); // lines 5..11
    expect(searchRes.truncated).toBe(true);
    expect(searchRes.htmlSlice).toContain('8: <button data-cta="buy">Purchase Now</button>');

    // startLine / endLine mode
    const rangeRes = parseToolJson<{
      htmlSlice: string;
      totalLines: number;
      returnedLines: number;
      truncated: boolean;
      versionCount?: number;
      versions?: ArtboardVersion[];
    }>(
      await client.callTool({
        name: 'get_artboard',
        arguments: { artboardId: artboardSummary.id, startLine: 2, endLine: 4 },
      }),
    );
    expect(rangeRes.versions).toBeUndefined();
    expect(rangeRes.versionCount).toBe(1);
    expect(rangeRes.htmlSlice).toBe(
      '2: <div>Line 2</div>\n3: <div>Line 3</div>\n4: <div>Line 4</div>',
    );
    expect(rangeRes.returnedLines).toBe(3);
    expect(rangeRes.truncated).toBe(true);

    // Invalid slice params
    for (const bad of [
      { artboardId: artboardSummary.id, startLine: 0 },
      { artboardId: artboardSummary.id, startLine: 5, endLine: 3 },
      { artboardId: artboardSummary.id, startLine: 99 },
      { artboardId: artboardSummary.id, search: '' },
      { artboardId: artboardSummary.id, search: 'Line', startLine: 1 },
    ]) {
      const res = await client.callTool({ name: 'get_artboard', arguments: bad });
      expect(res.isError).toBe(true);
      expect(parseToolJson<{ code: string }>(res).code).toBe('VALIDATION_ERROR');
    }
  });

  it('supports all four (includeScreenshot, domAudit) combinations on inspect_artboard (AC-6)', async () => {
    let captureCalls = 0;
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async ({ includeScreenshot, domAudit, format }) => {
        captureCalls += 1;
        return {
          mode: 'chromium',
          ...(includeScreenshot
            ? format === 'png'
              ? {
                  imageBytes: TINY_PNG_BYTES,
                  pngBytes: TINY_PNG_BYTES,
                  mimeType: 'image/png' as const,
                }
              : { imageBytes: TINY_JPG_BYTES, mimeType: 'image/jpeg' as const }
            : {}),
          ...(domAudit
            ? {
                domMetrics: {
                  horizontalOverflowPx: 0,
                  clippedSelectors: [],
                  lowContrastSelectors: [],
                  brokenImages: [],
                  runtimeErrors: [],
                },
              }
            : {}),
        };
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };

    const srv = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'inspect.db'),
      screenshotRenderer: spyRenderer,
    });
    const c = new Client({ name: 'inspect-client', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${srv.url}/mcp`)));

    try {
      const { board } = parseToolJson<{ board: { id: string } }>(
        await c.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Inspect Board' },
        }),
      );
      const { artboardSummary } = parseToolJson<{ artboardSummary: { id: string } }>(
        await c.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Screen', html: '<main><h1>Hi</h1></main>' }],
          },
        }),
      );

      // (true, true) -> JPEG + chromium DOM audit
      const tt = await c.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: artboardSummary.id },
      });
      expect(parseToolJson<{ audit: ArtboardAuditReport }>(tt).audit.mode).toBe('chromium');
      expect(
        (tt.content as Array<{ type: string; mimeType?: string }>).find((b) => b.type === 'image')
          ?.mimeType,
      ).toBe('image/jpeg');
      expect(captureCalls).toBe(1);

      // (false, true) -> chromium DOM audit, no image
      const ft = await c.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: artboardSummary.id, includeScreenshot: false, domAudit: true },
      });
      expect(parseToolJson<{ audit: ArtboardAuditReport }>(ft).audit.mode).toBe('chromium');
      expect((ft.content as Array<{ type: string }>).some((b) => b.type === 'image')).toBe(false);
      expect(captureCalls).toBe(2);

      // (true, false) -> static audit + JPEG
      const tf = await c.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: artboardSummary.id, includeScreenshot: true, domAudit: false },
      });
      expect(parseToolJson<{ audit: ArtboardAuditReport }>(tf).audit.mode).toBe('static');
      expect(
        (tf.content as Array<{ type: string; mimeType?: string }>).find((b) => b.type === 'image')
          ?.mimeType,
      ).toBe('image/jpeg');
      expect(captureCalls).toBe(3);

      // (false, false) -> static audit, 0 Chromium calls
      const ff = await c.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: artboardSummary.id, includeScreenshot: false, domAudit: false },
      });
      expect(parseToolJson<{ audit: ArtboardAuditReport }>(ff).audit.mode).toBe('static');
      expect((ff.content as Array<{ type: string }>).some((b) => b.type === 'image')).toBe(false);
      expect(captureCalls).toBe(3);
    } finally {
      await c.close();
      await srv.close();
    }
  });

  it('scopes get_board_feedback, filters non-default tweak states, and batches resolve_feedback atomically (AC-7)', async () => {
    const { board } = parseToolJson<{ board: { id: string } }>(
      await client.callTool({
        name: 'boards',
        arguments: {
          action: 'create',
          name: 'Feedback Board',
          tokensCss: ':root { --accent: #3b82f6; }',
        },
      }),
    );
    const { board: otherBoard } = parseToolJson<{ board: { id: string } }>(
      await client.callTool({
        name: 'boards',
        arguments: { action: 'create', name: 'Other Board' },
      }),
    );
    const { artboardSummary: otherArt } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: { boardId: otherBoard.id, screens: [{ title: 'Other', html: '<p>Other</p>' }] },
      }),
    );

    const flatTweaks = [
      {
        label: 'Accent',
        kind: 'color',
        target: '--accent',
        value: '#3b82f6',
      },
      {
        label: 'Density',
        kind: 'toggle',
        target: 'data-density',
        onValue: 'compact',
        offValue: 'normal',
        value: 'normal',
      },
    ];

    const { artboardSummary: a1 } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            {
              title: 'Pricing',
              html: '<main>Pricing</main>',
              tokensCss: ':root { --accent: #10b981; }',
            },
          ],
        },
      }),
    );
    const tweakRes = await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: a1.id,
        tweakControls: flatTweaks,
      },
    });
    expect(tweakRes.isError).not.toBe(true);
    expect((await handle.store.getArtboard(a1.id))?.tweakControls).toHaveLength(2);

    const { artboardSummary: a_clear } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'ClearTemp', html: '<main>Temp</main>' }],
        },
      }),
    );
    await client.callTool({
      name: 'update_artboard',
      arguments: { artboardId: a_clear.id, tweakControls: flatTweaks },
    });
    const clearedRes = await client.callTool({
      name: 'update_artboard',
      arguments: { artboardId: a_clear.id, tweakControls: [] },
    });
    expect(clearedRes.isError).not.toBe(true);
    expect((await handle.store.getArtboard(a_clear.id))?.tweakControls).toEqual([]);
    await client.callTool({ name: 'delete_artboard', arguments: { artboardId: a_clear.id } });
    const { artboardSummary: a2 } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: { boardId: board.id, screens: [{ title: 'About', html: '<main>About</main>' }] },
      }),
    );

    const c1 = await handle.store.createComment({
      artboardId: a1.id,
      selector: 'main',
      elementSnippet: 'Pricing',
      xPct: 10,
      yPct: 10,
      tag: 'contrast',
      body: 'Fix contrast on Pricing',
    });
    const c2 = await handle.store.createComment({
      artboardId: a2.id,
      selector: 'main',
      elementSnippet: 'About',
      xPct: 20,
      yPct: 20,
      body: 'Fix About copy',
    });
    // Cross-board artboardId rejected
    const wrongBoard = await client.callTool({
      name: 'board_feedback',
      arguments: { action: 'get', boardId: board.id, artboardId: otherArt.id },
    });
    expect(wrongBoard.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(wrongBoard).code).toBe('VALIDATION_ERROR');

    // Scoped feedback omits tokens/flows by default and includes non-default tweaks only
    const scoped = parseToolJson<{
      tokensCss?: string;
      artboardTokenOverrides?: unknown;
      flows?: unknown;
      openComments: Comment[];
      artboardTweakStates: Array<{ artboardId: string; controls: Array<{ id: string }> }>;
    }>(
      await client.callTool({
        name: 'board_feedback',
        arguments: { action: 'get', boardId: board.id, artboardId: a1.id },
      }),
    );
    expect(scoped.tokensCss).toBeUndefined();
    expect(scoped.artboardTokenOverrides).toBeUndefined();
    expect(scoped.flows).toBeUndefined();
    expect(scoped.openComments.map((c) => c.id)).toEqual([c1.id]);
    expect(scoped.artboardTweakStates[0]?.controls.map((c) => c.id)).toEqual(['accent']);

    // includeTokens: true restores tokensCss and overrides
    const withTokens = parseToolJson<{
      tokensCss?: string;
      artboardTokenOverrides?: Array<{ artboardId: string }>;
    }>(
      await client.callTool({
        name: 'board_feedback',
        arguments: { action: 'get', boardId: board.id, includeTokens: true },
      }),
    );
    expect(withTokens.tokensCss).toContain('--accent');
    expect(withTokens.artboardTokenOverrides).toHaveLength(1);

    // resolve_feedback rejects atomically on unknown ID
    const badBatch = await client.callTool({
      name: 'board_feedback',
      arguments: {
        action: 'resolve',
        boardId: board.id,
        commentIds: [c1.id, 'missing-id'],
      },
    });
    expect(badBatch.isError).toBe(true);
    expect(
      (await handle.store.listComments(board.id, { status: 'open' })).map((c) => c.id),
    ).toContain(c1.id);

    // resolve_feedback batch succeeds
    const resolvedBatch = parseToolJson<{
      resolvedCommentIds: string[];
    }>(
      await client.callTool({
        name: 'board_feedback',
        arguments: {
          action: 'resolve',
          boardId: board.id,
          commentIds: [c1.id, c2.id],
        },
      }),
    );
    expect(resolvedBatch.resolvedCommentIds).toEqual([c1.id, c2.id]);
    expect(await handle.store.listComments(board.id, { status: 'open' })).toHaveLength(0);
  });

  it('bounds board_references pagination/pages, handles degraded PDFs, and caps extract_design_system + compare_with_reference (AC-8)', async () => {
    const assetDir = join(tempDir, 'ref-assets');
    const assetStore = new LocalDiskAssetStore(assetDir);
    const stubRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => ({
        mode: 'chromium',
        imageBytes: TINY_JPG_BYTES,
        mimeType: 'image/jpeg',
        domMetrics: {
          horizontalOverflowPx: 0,
          clippedSelectors: [],
          lowContrastSelectors: [],
          brokenImages: [],
          runtimeErrors: [],
        },
      }),
      renderPdfPages: async () => [],
      close: async () => {},
    };

    const srv = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'refs.db'),
      assetsDir: assetDir,
      screenshotRenderer: stubRenderer,
    });
    const c = new Client({ name: 'refs-client', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${srv.url}/mcp`)));

    try {
      const { board } = parseToolJson<{ board: { id: string } }>(
        await c.callTool({ name: 'boards', arguments: { action: 'create', name: 'Refs Board' } }),
      );
      const { artboardSummary } = parseToolJson<{ artboardSummary: { id: string } }>(
        await c.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Screen', html: '<main><h1>Hi</h1></main>' }],
          },
        }),
      );

      // 3-page PDF with 6,500 chars text
      const p1 = await assetStore.put(TINY_JPG_BYTES, 'image/jpeg', 'jpg');
      const p2 = await assetStore.put(TINY_JPG_BYTES, 'image/jpeg', 'jpg');
      const p3 = await assetStore.put(TINY_JPG_BYTES, 'image/jpeg', 'jpg');
      const longText = 'A'.repeat(4000) + 'B'.repeat(2500);

      const pdfRef = await srv.store.createBoardReference({
        boardId: board.id,
        filename: 'guide.pdf',
        role: 'brand',
        kind: 'pdf',
        mimeType: 'application/pdf',
        bytes: 1234,
        assetKey: null,
        extractedText: longText,
        previewAssetKeys: [p1.assetKey, p2.assetKey, p3.assetKey],
        status: 'ready',
      });

      const degradedPdf = await srv.store.createBoardReference({
        boardId: board.id,
        filename: 'degraded.pdf',
        role: 'spec',
        kind: 'pdf',
        mimeType: 'application/pdf',
        bytes: 500,
        assetKey: null,
        extractedText: 'Degraded text only',
        previewAssetKeys: [],
        status: 'degraded',
      });

      const missingBlobImg = await srv.store.createBoardReference({
        boardId: board.id,
        filename: 'missing.png',
        role: 'inspiration',
        kind: 'image',
        mimeType: 'image/png',
        bytes: 100,
        assetKey: 'nonexistent-blob.png',
        extractedText: null,
        previewAssetKeys: [],
        status: 'ready',
      });

      // list omits extractedText
      const listed = parseToolJson<{
        references: Array<{
          id: string;
          extractedText?: string;
          extractedTextChars: number;
          previewPageCount: number;
        }>;
      }>(
        await c.callTool({
          name: 'board_references',
          arguments: { action: 'list', boardId: board.id },
        }),
      );
      expect(listed.references).toHaveLength(3);
      expect(listed.references[0]?.extractedText).toBeUndefined();
      expect(listed.references.find((r) => r.id === pdfRef.id)?.extractedTextChars).toBe(6500);
      expect(listed.references.find((r) => r.id === pdfRef.id)?.previewPageCount).toBe(3);

      // get defaults: maxTextChars=4000, maxPages=2
      const getDefault = await c.callTool({
        name: 'board_references',
        arguments: { action: 'get', referenceId: pdfRef.id },
      });
      const getDefaultJson = parseToolJson<{
        extractedText: string;
        totalChars: number;
        truncated: boolean;
        totalPages: number;
        returnedPages: number[];
      }>(getDefault);
      expect(getDefaultJson.extractedText).toHaveLength(4000);
      expect(getDefaultJson.totalChars).toBe(6500);
      expect(getDefaultJson.truncated).toBe(true);
      expect(getDefaultJson.totalPages).toBe(3);
      expect(getDefaultJson.returnedPages).toEqual([1, 2]);
      expect(
        (getDefault.content as Array<{ type: string }>).filter((b) => b.type === 'image'),
      ).toHaveLength(2);

      // textOffset pagination + pages=[3] + includeImages: false
      const page3Text2 = await c.callTool({
        name: 'board_references',
        arguments: {
          action: 'get',
          referenceId: pdfRef.id,
          textOffset: 4000,
          pages: [3],
        },
      });
      const p3Json = parseToolJson<{
        extractedText: string;
        truncated: boolean;
        returnedPages: number[];
      }>(page3Text2);
      expect(p3Json.extractedText).toBe('B'.repeat(2500));
      expect(p3Json.truncated).toBe(false);
      expect(p3Json.returnedPages).toEqual([3]);
      expect(
        (page3Text2.content as Array<{ type: string }>).filter((b) => b.type === 'image'),
      ).toHaveLength(1);

      const noImages = await c.callTool({
        name: 'board_references',
        arguments: { action: 'get', referenceId: pdfRef.id, includeImages: false },
      });
      expect(
        (noImages.content as Array<{ type: string }>).filter((b) => b.type === 'image'),
      ).toHaveLength(0);
      expect(parseToolJson<{ returnedPages: number[] }>(noImages).returnedPages).toEqual([]);

      // Degraded PDF returns text with totalPages: 0
      const degradedRes = parseToolJson<{
        extractedText: string;
        totalPages: number;
        returnedPages: number[];
      }>(
        await c.callTool({
          name: 'board_references',
          arguments: { action: 'get', referenceId: degradedPdf.id },
        }),
      );
      expect(degradedRes.extractedText).toBe('Degraded text only');
      expect(degradedRes.totalPages).toBe(0);
      expect(degradedRes.returnedPages).toEqual([]);

      // Invalid pages & missing disk blob reject cleanly
      for (const badPages of [[], [0], [4]]) {
        const res = await c.callTool({
          name: 'board_references',
          arguments: { action: 'get', referenceId: pdfRef.id, pages: badPages },
        });
        expect(res.isError).toBe(true);
        expect(parseToolJson<{ code: string }>(res).code).toBe('VALIDATION_ERROR');
      }

      const missingBlobRes = await c.callTool({
        name: 'board_references',
        arguments: { action: 'get', referenceId: missingBlobImg.id },
      });
      expect(missingBlobRes.isError).toBe(true);
      expect(parseToolJson<{ code: string }>(missingBlobRes).code).toBe('NOT_FOUND');

      // extract_design_system prompt caps PDF previews at 2 pages and warns on missing disk blob
      const extractPrompt = await c.getPrompt({
        name: 'extract_design_system',
        arguments: { boardId: board.id },
      });
      const pdfImgBlocks = extractPrompt.messages.filter((m) => m.content.type === 'image');
      expect(pdfImgBlocks).toHaveLength(2);
      expect(JSON.stringify(extractPrompt.messages)).toContain('missing.png');

      // compare_with_reference prompt emits JPEG artboard preview alongside reference image
      const comparePrompt = await c.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: artboardSummary.id, referenceId: pdfRef.id },
      });
      const compareImages = comparePrompt.messages
        .map((m) => m.content)
        .filter((b): b is { type: 'image'; data: string; mimeType: string } => b.type === 'image');
      expect(compareImages).toHaveLength(2);
      expect(compareImages[1]?.mimeType).toBe('image/jpeg');
    } finally {
      await c.close();
      await srv.close();
    }
  });

  it('rejects invalid payloads, recovers across server restart, returns 405 on GET/DELETE /mcp, and tracks AgentActivityTracker', async () => {
    const tracker = new AgentActivityTracker();
    const activitySnapshots: Array<{ status: string; toolName: string | null }> = [];
    tracker.subscribe((snap) => {
      activitySnapshots.push({ status: snap.status, toolName: snap.toolName });
    });

    const trackedStore = new SqliteCanvasStore(':memory:');
    const trackedServer = createCanvasMcpServer({ store: trackedStore, agentActivity: tracker });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const trackedClient = new Client({ name: 'tracked-client', version: '1.0.0' });
    await Promise.all([trackedServer.connect(sTrans), trackedClient.connect(cTrans)]);
    try {
      await trackedClient.callTool({
        name: 'boards',
        arguments: { action: 'create', name: 'Tracked' },
      });
    } finally {
      await trackedClient.close();
      await trackedServer.close();
      trackedStore.close();
    }
    expect(activitySnapshots.some((s) => s.status === 'creating' && s.toolName === 'boards')).toBe(
      true,
    );
    expect(activitySnapshots.at(-1)?.status).toBe('creating');
    expect(tracker.getSnapshot().activeCount).toBe(0);
    tracker.dispose();

    const { board } = parseToolJson<{ board: { id: string } }>(
      await client.callTool({ name: 'boards', arguments: { action: 'create', name: 'Resilient' } }),
    );

    // >512KB HTML rejected
    const oversized = await client.callTool({
      name: 'create_artboards',
      arguments: {
        boardId: board.id,
        screens: [{ title: 'Huge', html: 'x'.repeat(MAX_ARTBOARD_HTML_BYTES + 1) }],
      },
    });
    expect(oversized.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(oversized).code).toBe('PAYLOAD_TOO_LARGE');

    // 405 Allow: POST on GET/DELETE /mcp
    const getRes = await fetch(`${handle.url}/mcp`, { method: 'GET' });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('allow')).toBe('POST');

    const delRes = await fetch(`${handle.url}/mcp`, { method: 'DELETE' });
    expect(delRes.status).toBe(405);
    expect(delRes.headers.get('allow')).toBe('POST');

    // Restart server against same SQLite DB
    await client.close();
    await handle.close();
    handle = await startCanvasServer({ port: 0, dbPath });
    client = new Client({ name: 'test-http-client-2', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${handle.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    const { boards } = parseToolJson<{ boards: Array<{ id: string }> }>(
      await client.callTool({ name: 'boards', arguments: { action: 'list' } }),
    );
    expect(boards.map((b) => b.id)).toEqual([board.id]);

    // Also verify base64 image upload via REST still works with board_references
    const refRes = await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: handle.url },
      body: JSON.stringify({
        filename: 'shot.png',
        role: 'inspiration',
        dataUrl: TINY_PNG_DATA_URL,
      }),
    });
    expect(refRes.status).toBe(201);
  });

  it('populates action, screenTitles, totalScreens, and resolved boardId in /api/agent-activity (AC-8)', async () => {
    const bRes = await fetch(`${handle.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: handle.url },
      body: JSON.stringify({ name: 'Activity Metadata Board' }),
    });
    const { board } = (await bRes.json()) as { board: { id: string } };

    // 1. Read call sets waitingUntil and action='get'
    await client.callTool({
      name: 'boards',
      arguments: { action: 'get', boardId: board.id },
    });
    const { activity: afterRead } = (await (
      await fetch(`${handle.url}/api/agent-activity`)
    ).json()) as {
      activity: {
        waitingUntil?: string | null;
        recentEvents: Array<{
          toolName: string;
          action?: string | null;
          boardId: string | null;
          screenTitles?: string[];
          totalScreens?: number | null;
          summary: string;
        }>;
      };
    };
    expect(typeof afterRead.waitingUntil).toBe('string');
    expect(afterRead.recentEvents[0]?.toolName).toBe('boards');
    expect(afterRead.recentEvents[0]?.action).toBe('get');
    expect(afterRead.recentEvents[0]?.boardId).toBe(board.id);

    // 2. create_artboards clears waitingUntil and records screenTitles + totalScreens
    const createRes = parseToolJson<{ artboards: Array<{ id: string }> }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            { title: 'Home — Landing', html: '<main><h1>Home</h1></main>' },
            { title: 'Pricing', html: '<main><h1>Pricing</h1></main>' },
          ],
        },
      }),
    );
    const createdId = createRes.artboards[0]!.id;

    // 3. get_artboard without boardId resolves boardId and screenTitles from store
    await client.callTool({
      name: 'get_artboard',
      arguments: { artboardId: createdId, includeHtml: false },
    });

    const { activity: afterGetArtboard } = (await (
      await fetch(`${handle.url}/api/agent-activity`)
    ).json()) as {
      activity: {
        waitingUntil?: string | null;
        recentEvents: Array<{
          toolName: string;
          boardId: string | null;
          artboardId: string | null;
          screenTitles?: string[];
          totalScreens?: number | null;
        }>;
      };
    };
    expect(typeof afterGetArtboard.waitingUntil).toBe('string');
    expect(afterGetArtboard.recentEvents[0]?.toolName).toBe('get_artboard');
    expect(afterGetArtboard.recentEvents[0]?.boardId).toBe(board.id);
    expect(afterGetArtboard.recentEvents[0]?.screenTitles).toEqual(['Home — Landing']);

    const createEv = afterGetArtboard.recentEvents.find((e) => e.toolName === 'create_artboards');
    expect(createEv?.totalScreens).toBe(2);
    expect(createEv?.screenTitles).toEqual(['Home — Landing', 'Pricing']);

    // 4. update_artboard without boardId resolves boardId and clears waitingUntil
    await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: createdId,
        html: '<main><h1>Updated Home</h1></main>',
      },
    });
    const { activity: afterUpdate } = (await (
      await fetch(`${handle.url}/api/agent-activity`)
    ).json()) as {
      activity: {
        waitingUntil?: string | null;
        recentEvents: Array<{
          toolName: string;
          boardId: string | null;
          screenTitles?: string[];
        }>;
      };
    };
    expect(afterUpdate.waitingUntil).toBeNull();
    expect(afterUpdate.recentEvents[0]?.toolName).toBe('update_artboard');
    expect(afterUpdate.recentEvents[0]?.boardId).toBe(board.id);
    expect(afterUpdate.recentEvents[0]?.screenTitles).toEqual(['Home — Landing']);
  });
});
