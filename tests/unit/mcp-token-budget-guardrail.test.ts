import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { buildAnyCanvasSkillMd } from '../../src/client/lib/agent-snippets.js';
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

      expect(toolsRes.tools).toHaveLength(12);
      const schemaOverheadChars =
        JSON.stringify(toolsRes.tools).length +
        instructions.length +
        JSON.stringify(promptsRes.prompts).length;
      expect(schemaOverheadChars).toBeLessThanOrEqual(10_400);

      const skillMd = buildAnyCanvasSkillMd('http://127.0.0.1:4321/mcp');
      expect(skillMd.length).toBeLessThanOrEqual(2_800);
      expect(instructions).toBe(OPEN_CANVAS_MCP_INSTRUCTIONS);
      expect(instructions).toContain('export_handoff');
      expect(instructions).toContain('tokensCss');
      expect(instructions).toContain('assets');
      expect(skillMd).toContain('export_handoff');
      expect(skillMd).toContain('tokensCss');

      let workflowResponseChars = 0;

      const boardRes = await client.callTool({
        name: 'boards',
        arguments: {
          action: 'create',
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
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              {
                title,
                html: `<main style="background:var(--bg);color:var(--ink)"><h1>${title}</h1><p>Real copy</p></main>`,
              },
            ],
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

      const fbRes = await client.callTool({
        name: 'board_feedback',
        arguments: { action: 'get', boardId: board.id },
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
        name: 'board_feedback',
        arguments: { action: 'resolve', boardId: board.id, commentIds: [comment.id] },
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

  it('exposes strict OpenAPI-safe JSON schemas across all 12 tools (AC-1)', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const server = createCanvasMcpServer({ store });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'schema-strictness', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    function assertStrictSchema(node: unknown, path: string): void {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (let idx = 0; idx < node.length; idx += 1) {
          assertStrictSchema(node[idx], `${path}[${idx}]`);
        }
        return;
      }
      const obj = node as Record<string, unknown>;
      expect(obj, `${path} must not contain propertyNames`).not.toHaveProperty('propertyNames');
      if (
        obj.additionalProperties &&
        typeof obj.additionalProperties === 'object' &&
        !Array.isArray(obj.additionalProperties) &&
        Object.keys(obj.additionalProperties as Record<string, unknown>).length === 0
      ) {
        throw new Error(`${path}.additionalProperties must not be {}`);
      }
      if (
        obj.items &&
        typeof obj.items === 'object' &&
        !Array.isArray(obj.items) &&
        Object.keys(obj.items as Record<string, unknown>).length === 0
      ) {
        throw new Error(`${path}.items must not be {}`);
      }
      if (Array.isArray(obj.anyOf)) {
        const hasArrayBranch = obj.anyOf.some(
          (branch) =>
            branch &&
            typeof branch === 'object' &&
            (branch as Record<string, unknown>).type === 'array',
        );
        expect(hasArrayBranch, `${path}.anyOf must not wrap an array`).toBe(false);
      }
      for (const [k, v] of Object.entries(obj)) {
        assertStrictSchema(v, `${path}.${k}`);
      }
    }

    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(12);
      for (const tool of tools) {
        assertStrictSchema(tool.inputSchema, tool.name);
      }

      const organizeBoard = tools.find((t) => t.name === 'organize_board');
      const organizeProps = (
        organizeBoard?.inputSchema as {
          properties?: {
            sections?: { items?: { properties?: Record<string, unknown> } };
          };
        }
      )?.properties;
      expect(organizeProps?.sections?.items?.properties).toHaveProperty('title');
      expect(organizeProps?.sections?.items?.properties).toHaveProperty('artboardIds');

      const createArtboards = tools.find((t) => t.name === 'create_artboards');
      const createProps = (
        createArtboards?.inputSchema as {
          properties?: {
            screens?: { items?: { properties?: Record<string, unknown> } };
            flows?: { items?: { properties?: Record<string, unknown> } };
          };
        }
      )?.properties;
      expect(createProps?.screens?.items?.properties).toHaveProperty('title');
      expect(createProps?.screens?.items?.properties).toHaveProperty('html');
      expect(createProps?.flows?.items?.properties).toHaveProperty('fromRef');
      expect(createProps?.flows?.items?.properties).toHaveProperty('toRef');

      const updateArtboard = tools.find((t) => t.name === 'update_artboard');
      const updateProps = (
        updateArtboard?.inputSchema as {
          properties?: {
            tweakControls?: { items?: { properties?: Record<string, unknown> } };
            source?: { properties?: Record<string, unknown> };
          };
        }
      )?.properties;
      expect(updateProps?.tweakControls?.items?.properties).toHaveProperty('label');
      expect(updateProps?.tweakControls?.items?.properties).toHaveProperty('target');
      expect(updateProps?.source?.properties).toHaveProperty('agent');
      expect(updateProps?.source?.properties).toHaveProperty('model');
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });
});
