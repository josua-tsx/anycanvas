import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { isArtboardInSection } from '../../src/shared/section-geometry.js';
import {
  type BoardSection,
  DEFAULT_SECTION_HEIGHT,
  DEFAULT_SECTION_WIDTH,
  SECTION_COLORS,
} from '../../src/shared/types.js';

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

describe('MCP sections, atomic create_artboard(sectionId), and status filtering (AC-2)', () => {
  it('supports update_board section CRUD, atomic create_artboard({ sectionId }), idempotency, parallel placement, list_artboards filtering, and StoreError rejections', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const server = createCanvasMcpServer({ store });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'sections-mcp-test', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'create_board',
          arguments: { name: 'Multi-Spec Board' },
        }),
      );
      const { board: otherBoard } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'create_board',
          arguments: { name: 'Other Board' },
        }),
      );

      // 1. Create sections via update_board
      const secARes = await client.callTool({
        name: 'update_board',
        arguments: {
          boardId: board.id,
          section: { action: 'create', title: 'Spec A' },
        },
      });
      expect(secARes.isError).not.toBe(true);
      const { section: secA } = parseJson<{ section: BoardSection }>(secARes);
      expect(secA.title).toBe('Spec A');
      expect(secA.width).toBe(DEFAULT_SECTION_WIDTH);
      expect(secA.height).toBe(DEFAULT_SECTION_HEIGHT);
      expect(secA.color).toBe(SECTION_COLORS[0]);

      const secBRes = await client.callTool({
        name: 'update_board',
        arguments: {
          boardId: board.id,
          section: { action: 'create', title: 'Spec B' },
        },
      });
      const { section: secB } = parseJson<{ section: BoardSection }>(secBRes);
      expect(secB.x).toBeGreaterThanOrEqual(secA.x + secA.width);

      // 2. Update section via update_board
      const secAUpdated = parseJson<{ section: BoardSection }>(
        await client.callTool({
          name: 'update_board',
          arguments: {
            boardId: board.id,
            section: {
              action: 'update',
              id: secA.id,
              title: 'Spec A — Auth',
              width: 700,
              height: 540,
              color: '#10b981',
            },
          },
        }),
      ).section;
      expect(secAUpdated.title).toBe('Spec A — Auth');
      expect(secAUpdated.color).toBe('#10b981');

      // 3. Structured StoreError JSON rejections on update_board({ section })
      const invalidDim = await client.callTool({
        name: 'update_board',
        arguments: {
          boardId: board.id,
          section: { action: 'create', title: 'Too Small', width: 100, height: 100 },
        },
      });
      expect(invalidDim.isError).toBe(true);
      expect(parseJson<{ code: string }>(invalidDim).code).toBe('VALIDATION_ERROR');

      const dryRunSection = await client.callTool({
        name: 'update_board',
        arguments: {
          boardId: board.id,
          dryRun: true,
          section: { action: 'create', title: 'Nope' },
        },
      });
      expect(dryRunSection.isError).toBe(true);
      expect(parseJson<{ code: string }>(dryRunSection).code).toBe('VALIDATION_ERROR');

      const crossBoardSec = await client.callTool({
        name: 'update_board',
        arguments: {
          boardId: otherBoard.id,
          section: { action: 'update', id: secA.id, title: 'Hijack' },
        },
      });
      expect(crossBoardSec.isError).toBe(true);
      expect(parseJson<{ code: string }>(crossBoardSec).code).toBe('VALIDATION_ERROR');

      const unknownSec = await client.callTool({
        name: 'update_board',
        arguments: {
          boardId: board.id,
          section: { action: 'delete', id: 'missing-sec' },
        },
      });
      expect(unknownSec.isError).toBe(true);
      expect(parseJson<{ code: string }>(unknownSec).code).toBe('NOT_FOUND');

      // 4. Atomic create_artboard({ sectionId, status, idempotencyKey })
      const a1Res = parseJson<{
        artboardSummary: {
          id: string;
          x: number;
          y: number;
          width: number;
          height: number;
          status: string;
        };
      }>(
        await client.callTool({
          name: 'create_artboard',
          arguments: {
            boardId: board.id,
            title: 'Login',
            html: '<main>Login</main>',
            sectionId: secA.id,
            status: 'decided',
            idempotencyKey: 'login-v1',
          },
        }),
      );
      expect(a1Res.artboardSummary.status).toBe('decided');
      const secAAfterA1 = (await store.getBoardSection(secA.id))!;
      const art1Full = (await store.getArtboard(a1Res.artboardSummary.id))!;
      expect(isArtboardInSection(art1Full, secAAfterA1)).toBe(true);
      expect(secAAfterA1.width).toBeGreaterThan(700);
      expect(secAAfterA1.height).toBeGreaterThan(540);

      // Idempotency retry is a strict no-op (same artboard ID, section bounds unchanged)
      const a1Retry = parseJson<{ artboardSummary: { id: string } }>(
        await client.callTool({
          name: 'create_artboard',
          arguments: {
            boardId: board.id,
            title: 'Login Retry',
            html: '<main>Retry</main>',
            sectionId: secA.id,
            idempotencyKey: 'login-v1',
          },
        }),
      );
      expect(a1Retry.artboardSummary.id).toBe(a1Res.artboardSummary.id);
      expect(await store.getBoardSection(secA.id)).toEqual(secAAfterA1);

      // Parallel create_artboard({ sectionId }) places both without overlap and expands section
      const [p1Res, p2Res] = await Promise.all([
        client.callTool({
          name: 'create_artboard',
          arguments: {
            boardId: board.id,
            title: 'Signup',
            html: '<main>Signup</main>',
            sectionId: secA.id,
          },
        }),
        client.callTool({
          name: 'create_artboard',
          arguments: {
            boardId: board.id,
            title: 'Reset',
            html: '<main>Reset</main>',
            sectionId: secA.id,
            status: 'decided',
          },
        }),
      ]);
      const p1Id = parseJson<{ artboardSummary: { id: string } }>(p1Res).artboardSummary.id;
      const p2Id = parseJson<{ artboardSummary: { id: string } }>(p2Res).artboardSummary.id;
      const p1Art = (await store.getArtboard(p1Id))!;
      const p2Art = (await store.getArtboard(p2Id))!;
      const secAAfterParallel = (await store.getBoardSection(secA.id))!;
      expect(isArtboardInSection(p1Art, secAAfterParallel)).toBe(true);
      expect(isArtboardInSection(p2Art, secAAfterParallel)).toBe(true);
      expect(p1Art.x).not.toBe(p2Art.x);

      // Invalid sectionId / status on create_artboard
      const crossSectionCreate = await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: otherBoard.id,
          title: 'Cross',
          html: '<main>Cross</main>',
          sectionId: secA.id,
        },
      });
      expect(crossSectionCreate.isError).toBe(true);
      expect(parseJson<{ code: string }>(crossSectionCreate).code).toBe('VALIDATION_ERROR');

      const missingSectionCreate = await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Missing',
          html: '<main>Missing</main>',
          sectionId: 'missing-sec',
        },
      });
      expect(missingSectionCreate.isError).toBe(true);
      expect(parseJson<{ code: string }>(missingSectionCreate).code).toBe('NOT_FOUND');

      const badStatusCreate = await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'BadStatus',
          html: '<main>Bad</main>',
          status: 'approved',
        },
      });
      expect(badStatusCreate.isError).toBe(true);
      expect(parseJson<{ code: string }>(badStatusCreate).code).toBe('VALIDATION_ERROR');

      // 5. list_artboards({ boardId, sectionId?, status? })
      const allListed = parseJson<{
        sections: BoardSection[];
        artboards: Array<{ id: string; status: string }>;
      }>(
        await client.callTool({
          name: 'list_artboards',
          arguments: { boardId: board.id },
        }),
      );
      expect(allListed.sections).toHaveLength(2);
      expect(allListed.artboards).toHaveLength(3);

      const decidedInSecA = parseJson<{
        sections: BoardSection[];
        artboards: Array<{ id: string; status: string }>;
      }>(
        await client.callTool({
          name: 'list_artboards',
          arguments: { boardId: board.id, sectionId: secA.id, status: 'decided' },
        }),
      );
      expect(decidedInSecA.artboards.map((a) => a.id)).toEqual([a1Res.artboardSummary.id, p2Id]);

      const inSecB = parseJson<{ artboards: Array<{ id: string }> }>(
        await client.callTool({
          name: 'list_artboards',
          arguments: { boardId: board.id, sectionId: secB.id },
        }),
      );
      expect(inSecB.artboards).toHaveLength(0);

      const badStatusList = await client.callTool({
        name: 'list_artboards',
        arguments: { boardId: board.id, status: 'invalid' },
      });
      expect(badStatusList.isError).toBe(true);
      expect(parseJson<{ code: string }>(badStatusList).code).toBe('VALIDATION_ERROR');

      // 6. update_artboard({ status })
      const updatedStatus = parseJson<{ artboardSummary: { id: string; status: string } }>(
        await client.callTool({
          name: 'update_artboard',
          arguments: { artboardId: p1Id, status: 'decided' },
        }),
      );
      expect(updatedStatus.artboardSummary.status).toBe('decided');
      expect((await store.getArtboard(p2Id))?.status).toBe('decided');

      const dsGet = parseJson<{
        decidedArtboardId: string | null;
        decidedArtboardTitle: string | null;
        decidedArtboards: Array<{ id: string; title: string }>;
      }>(
        await client.callTool({
          name: 'design_system',
          arguments: { action: 'get', boardId: board.id },
        }),
      );
      expect(dsGet.decidedArtboards.map((a) => a.id)).toContain(p1Id);
      expect(dsGet.decidedArtboards.map((a) => a.id)).toContain(p2Id);
      expect(dsGet.decidedArtboardId).toBeTruthy();
      expect(dsGet.decidedArtboardTitle).toBeTruthy();

      const badStatusUpdate = await client.callTool({
        name: 'update_artboard',
        arguments: { artboardId: p1Id, status: 'nope' },
      });
      expect(badStatusUpdate.isError).toBe(true);
      expect(parseJson<{ code: string }>(badStatusUpdate).code).toBe('VALIDATION_ERROR');

      // 7. Delete section via update_board
      const delRes = parseJson<{ deletedSectionId: string }>(
        await client.callTool({
          name: 'update_board',
          arguments: {
            boardId: board.id,
            section: { action: 'delete', id: secB.id },
          },
        }),
      );
      expect(delRes.deletedSectionId).toBe(secB.id);
      expect(await store.getBoardSection(secB.id)).toBeNull();
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });
});
