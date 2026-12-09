import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { buildOpenCanvasSkillMd } from '../../src/client/lib/agent-snippets.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';

const TINY_JPG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

function textChars(result: Awaited<ReturnType<Client['callTool']>>): number {
  return (result.content as Array<{ type: string; text?: string }>)
    .filter((b) => b.type === 'text')
    .reduce((sum, b) => sum + (b.text?.length ?? 0), 0);
}

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

describe('MCP token-budget guardrail (AC-1, AC-10)', () => {
  it('enforces schema/instruction/SKILL.md ceilings and bounds a 3-screen + 3-patch + feedback + checkpoint workflow', async () => {
    const store = new SqliteCanvasStore(':memory:');
    let captureCount = 0;
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => {
        captureCount += 1;
        return {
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

    const server = createCanvasMcpServer({ store, screenshotRenderer: spyRenderer });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'budget-guardrail', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    try {
      const toolsRes = await client.listTools();
      const promptsRes = await client.listPrompts();
      const instructions = client.getInstructions() ?? '';

      expect(toolsRes.tools).toHaveLength(15);
      const schemaOverheadChars =
        JSON.stringify(toolsRes.tools).length +
        instructions.length +
        JSON.stringify(promptsRes.prompts).length;
      expect(schemaOverheadChars).toBeLessThanOrEqual(9_400);

      const skillMd = buildOpenCanvasSkillMd('http://127.0.0.1:4321/mcp');
      expect(skillMd.length).toBeLessThanOrEqual(2_800);
      expect(instructions).toBe(OPEN_CANVAS_MCP_INSTRUCTIONS);
      expect(instructions).toContain('export_handoff');
      expect(instructions).toContain('tokensCss');
      expect(instructions).toContain('assets');
      expect(skillMd).toContain('export_handoff');
      expect(skillMd).toContain('tokensCss');

      let workflowResponseChars = 0;

      const boardRes = await client.callTool({
        name: 'create_board',
        arguments: {
          name: 'Budget Board',
          designMd: '# Tokens\nClean editorial UI',
          tokensCss: ':root { --bg: #fff; --ink: #111; }',
        },
      });
      workflowResponseChars += textChars(boardRes);
      const { board } = parseJson<{ board: { id: string } }>(boardRes);

      const artboardIds: string[] = [];
      for (const title of ['Home', 'Catalog', 'Checkout']) {
        const res = await client.callTool({
          name: 'create_artboard',
          arguments: {
            boardId: board.id,
            title,
            html: `<main style="background:var(--bg);color:var(--ink)"><h1>${title}</h1><p>Real copy</p></main>`,
          },
        });
        workflowResponseChars += textChars(res);
        artboardIds.push(parseJson<{ artboardSummary: { id: string } }>(res).artboardSummary.id);
      }

      const comment = await store.createComment({
        artboardId: artboardIds[0]!,
        selector: 'h1',
        elementSnippet: 'Home',
        xPct: 10,
        yPct: 10,
        body: 'Refine title',
      });
      const brief = await store.createBoardBrief({
        boardId: board.id,
        intent: 'polish',
        prompt: 'Tighten copy',
      });

      const fbRes = await client.callTool({
        name: 'get_board_feedback',
        arguments: { boardId: board.id },
      });
      workflowResponseChars += textChars(fbRes);

      for (const [idx, artboardId] of artboardIds.entries()) {
        const patchRes = await client.callTool({
          name: 'update_artboard',
          arguments: {
            artboardId,
            edits: [{ oldText: '<p>Real copy</p>', newText: `<p>Updated copy ${idx + 1}</p>` }],
          },
        });
        workflowResponseChars += textChars(patchRes);
      }

      const resolveRes = await client.callTool({
        name: 'resolve_feedback',
        arguments: { commentIds: [comment.id], briefIds: [brief.id] },
      });
      workflowResponseChars += textChars(resolveRes);

      // 0 Chromium calls during creates + patches
      expect(captureCount).toBe(0);

      // 1 checkpoint inspect_artboard
      const inspectRes = await client.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: artboardIds[0]! },
      });
      workflowResponseChars += textChars(inspectRes);
      expect(captureCount).toBe(1);

      expect(workflowResponseChars).toBeLessThanOrEqual(12_000);
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });
});
