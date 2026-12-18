import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildOpenCanvasSkillMd } from '../../src/client/lib/agent-snippets.js';
import { buildFeedbackPrompt } from '../../src/client/lib/feedback-prompt.js';
import {
  computeFlowArrowGeometry,
  computeRubberBandPath,
  groupFlowsBySource,
  resolvePrototypeStartArtboardId,
} from '../../src/client/lib/flow-geometry.js';
import {
  EMPTY_HISTORY,
  pushHistory,
  remapHistoryArtboardId,
  remapHistoryFlowId,
  snapshotArtboard,
  snapshotFlow,
} from '../../src/client/lib/history.js';
import { buildHandoffPayload } from '../../src/server/handoff.js';
import { buildHandoffZip } from '../../src/server/handoff-zip.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';
import type { Artboard, Board, Flow } from '../../src/shared/types.js';

function makeBoard(overrides: Partial<Board> = {}): Board {
  return {
    id: 'b1',
    name: 'Checkout Flow',
    designMd: '',
    linkedDesignMdPath: null,
    tokensCss: '',
    designSkillId: 'neutral',
    decidedArtboardId: null,
    prototypeStartArtboardId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeArtboard(id: string, title: string, x = 0, y = 0): Artboard {
  return {
    id,
    boardId: 'b1',
    idempotencyKey: null,
    title,
    html: '<div>Screen</div>',
    tokensCss: null,
    tweakControls: [],
    x,
    y,
    width: 390,
    height: 800,
    viewportPreset: 'mobile',
    status: 'draft',
    source: {},
    currentVersionId: `${id}-v1`,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

function makeFlow(
  id: string,
  fromArtboardId: string,
  toArtboardId: string,
  overrides: Partial<Flow> = {},
): Flow {
  return {
    id,
    boardId: 'b1',
    fromArtboardId,
    toArtboardId,
    triggerSelector: '#btn',
    triggerSnippet: 'Continue',
    label: 'Continue',
    transition: 'fade',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('flow-geometry, start screen, history, prompt & handoff (AC-2, AC-3, AC-7, AC-8, AC-9)', () => {
  it('routes horizontal & vertical edge-anchored arrows and separates parallel edges', () => {
    const left = { x: 0, y: 0, width: 390, height: 800 };
    const right = { x: 500, y: 0, width: 390, height: 800 };
    const bottom = { x: 0, y: 1000, width: 390, height: 800 };

    const horiz = computeFlowArrowGeometry(left, right);
    expect(horiz.startX).toBeCloseTo(390);
    expect(horiz.endX).toBeCloseTo(500);
    expect(horiz.pathD).toMatch(/^M 390\.0 400\.0 C /);

    const vert = computeFlowArrowGeometry(left, bottom);
    expect(vert.startY).toBeCloseTo(800);
    expect(vert.endY).toBeCloseTo(1000);
    expect(vert.arrowAngleDeg).toBeCloseTo(90, 0);

    const p0 = computeFlowArrowGeometry(left, right, 0, 2);
    const p1 = computeFlowArrowGeometry(left, right, 1, 2);
    expect(p0.midY).not.toBeCloseTo(p1.midY);

    const biForward = computeFlowArrowGeometry(left, right, 0, 2);
    const biReverse = computeFlowArrowGeometry(right, left, 1, 2);
    expect(biForward.midY).not.toBeCloseTo(biReverse.midY);
  });

  it('detours horizontally- and vertically-blocked chords around obstacle rects with finite coordinates', () => {
    const a = { x: 0, y: 100, width: 390, height: 844 };
    const b = { x: 460, y: 100, width: 390, height: 844 };
    const c = { x: 920, y: 100, width: 390, height: 844 };

    const horizDetour = computeFlowArrowGeometry(a, c, 0, 1, [b]);
    expect(horizDetour.midY < b.y || horizDetour.midY > b.y + b.height).toBe(true);
    expect(Number.isFinite(horizDetour.midX)).toBe(true);
    expect(Number.isFinite(horizDetour.midY)).toBe(true);
    expect(horizDetour.pathD).not.toContain('NaN');

    const p0 = computeFlowArrowGeometry(a, c, 0, 2, [b]);
    const p1 = computeFlowArrowGeometry(a, c, 1, 2, [b]);
    expect(p0.midY).not.toBeCloseTo(p1.midY);

    const top = { x: 100, y: 0, width: 390, height: 844 };
    const mid = { x: 100, y: 920, width: 390, height: 844 };
    const bot = { x: 100, y: 1840, width: 390, height: 844 };

    const vertDetour = computeFlowArrowGeometry(top, bot, 0, 1, [mid]);
    expect(vertDetour.midX < mid.x || vertDetour.midX > mid.x + mid.width).toBe(true);
    expect(Number.isFinite(vertDetour.midX)).toBe(true);
    expect(Number.isFinite(vertDetour.midY)).toBe(true);
    expect(vertDetour.pathD).not.toContain('NaN');

    // Overlapping source/target fallback produces finite coordinates
    const overlap = computeFlowArrowGeometry(a, { x: 50, y: 120, width: 390, height: 844 }, 0, 1, [
      b,
    ]);
    expect(Number.isFinite(overlap.midX)).toBe(true);
    expect(overlap.pathD).not.toContain('NaN');
  });

  it('resolves Start Screen deterministically: pinned -> selected -> natural entry -> first', () => {
    const a1 = makeArtboard('a1', 'Splash', 0, 0);
    const a2 = makeArtboard('a2', 'Home', 450, 0);
    const a3 = makeArtboard('a3', 'Detail', 900, 0);
    const artboards = [a1, a2, a3];
    // a2 -> a3 makes a2 have outDegree=1, inDegree=0 while a1 has outDegree=0
    const flows = [makeFlow('f1', 'a2', 'a3')];

    expect(
      resolvePrototypeStartArtboardId({
        board: makeBoard({ prototypeStartArtboardId: 'a3' }),
        artboards,
        selectedArtboardIds: ['a2'],
        flows,
      }),
    ).toBe('a3');

    expect(
      resolvePrototypeStartArtboardId({
        board: makeBoard({ prototypeStartArtboardId: 'missing' }),
        artboards,
        selectedArtboardIds: ['a1'],
        flows,
      }),
    ).toBe('a1');

    expect(
      resolvePrototypeStartArtboardId({
        board: makeBoard(),
        artboards,
        selectedArtboardIds: [],
        flows,
      }),
    ).toBe('a2');

    expect(
      resolvePrototypeStartArtboardId({
        board: makeBoard(),
        artboards,
        selectedArtboardIds: [],
        flows: [],
      }),
    ).toBe('a1');
  });

  it('remaps artboard and flow IDs in history stacks for flow and multi-artboard delete undo', () => {
    const a1 = makeArtboard('a1', 'Home');
    const a2 = makeArtboard('a2', 'Cart');
    const f1 = makeFlow('f1', 'a1', 'a2');

    let stack = EMPTY_HISTORY;
    stack = pushHistory(stack, {
      type: 'flow-create',
      label: 'Create flow',
      flowId: 'f1',
      snapshot: snapshotFlow(f1),
    });
    stack = pushHistory(stack, {
      type: 'delete',
      label: 'Delete 2 screens',
      snapshots: [
        { oldId: 'a1', snapshot: snapshotArtboard(a1) },
        { oldId: 'a2', snapshot: snapshotArtboard(a2) },
      ],
      deletedFlows: [{ oldFlowId: 'f1', snapshot: snapshotFlow(f1) }],
    });

    stack = remapHistoryArtboardId(stack, 'a1', 'a1-new');
    stack = remapHistoryArtboardId(stack, 'a2', 'a2-new');
    stack = remapHistoryFlowId(stack, 'f1', 'f1-new');

    const flowCreateCmd = stack.past[0]!;
    expect(flowCreateCmd.type).toBe('flow-create');
    if (flowCreateCmd.type === 'flow-create') {
      expect(flowCreateCmd.flowId).toBe('f1-new');
      expect(flowCreateCmd.snapshot.fromArtboardId).toBe('a1-new');
      expect(flowCreateCmd.snapshot.toArtboardId).toBe('a2-new');
    }

    const delCmd = stack.past[1]!;
    expect(delCmd.type).toBe('delete');
    if (delCmd.type === 'delete') {
      expect(delCmd.deletedFlows?.[0]?.oldFlowId).toBe('f1-new');
      expect(delCmd.deletedFlows?.[0]?.snapshot.fromArtboardId).toBe('a1-new');
      expect(delCmd.deletedFlows?.[0]?.snapshot.toArtboardId).toBe('a2-new');
    }
  });

  it('includes flows, Start Screen, and data-flow authoring guidance in feedback prompt, MCP instructions, and SKILL.md', () => {
    const a1 = makeArtboard('a1', 'Home');
    const a2 = makeArtboard('a2', 'Cart');
    const board = makeBoard({ prototypeStartArtboardId: 'a1' });
    const flow = makeFlow('f1', 'a1', 'a2', {
      triggerSelector: '[data-flow="open-cart"]',
      label: 'Open Cart',
      transition: 'slide-left',
    });

    const prompt = buildFeedbackPrompt({
      board,
      openComments: [],
      artboards: [a1, a2],
      flows: [flow],
    });
    expect(prompt).toContain('Prototype Start Screen: Home (a1)');
    expect(prompt).toContain('Screen flows: 1');
    expect(prompt).toContain('includeFlows: true');
    expect(prompt).not.toContain('Home → Cart');

    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('manage_flows');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('boards');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('data-flow');

    const skill = buildOpenCanvasSkillMd('http://127.0.0.1:4321/mcp');
    expect(skill).toContain('manage_flows');
    expect(skill).toContain('boards');
  });

  it('includes flows in handoff payload and handoff.zip manifest.json, filtering subset exports', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'open-canvas-handoff-flows-'));
    const store = new SqliteCanvasStore(join(dir, 'canvas.db'));
    try {
      const board = await store.createBoard({ name: 'Handoff Flows' });
      const a1 = await store.createArtboard({
        boardId: board.id,
        title: 'S1',
        html: '<div>1</div>',
      });
      const a2 = await store.createArtboard({
        boardId: board.id,
        title: 'S2',
        html: '<div>2</div>',
      });
      const a3 = await store.createArtboard({
        boardId: board.id,
        title: 'S3',
        html: '<div>3</div>',
      });
      await store.updateBoard(board.id, { prototypeStartArtboardId: a1.id });
      const f12 = await store.createFlow({
        boardId: board.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        label: 'To S2',
      });
      await store.createFlow({
        boardId: board.id,
        fromArtboardId: a2.id,
        toArtboardId: a3.id,
        label: 'To S3',
      });

      const full = await buildHandoffPayload(store, { boardId: board.id });
      expect(full.flows).toHaveLength(2);
      expect(full.board.prototypeStartArtboardId).toBe(a1.id);

      const subset = await buildHandoffPayload(store, {
        boardId: board.id,
        artboardIds: [a1.id, a2.id],
      });
      expect(subset.flows.map((f) => f.id)).toEqual([f12.id]);

      const zipBytes = buildHandoffZip(subset);
      const unzipped = unzipSync(zipBytes);
      const manifest = JSON.parse(Buffer.from(unzipped['manifest.json']!).toString('utf8')) as {
        flows: Flow[];
        board: Board;
      };
      expect(manifest.board.prototypeStartArtboardId).toBe(a1.id);
      expect(manifest.flows.map((f) => f.id)).toEqual([f12.id]);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('computes rubber-band Bezier paths and groups flows by source artboard', () => {
    const path = computeRubberBandPath(100, 200, 420, 240);
    expect(path).toMatch(/^M 100\.0 200\.0 C /);
    expect(path).toContain('420.0 240.0');

    const a1 = makeArtboard('a1', 'Home', 0, 0);
    const a2 = makeArtboard('a2', 'Cart', 500, 0);
    const a3 = makeArtboard('a3', 'Empty', 1000, 0);
    const f1 = makeFlow('f1', 'a1', 'a2');
    const f2 = makeFlow('f2', 'a2', 'a1');

    const grouped = groupFlowsBySource([a1, a2, a3], [f2, f1]);
    expect(grouped.map((g) => g.sourceArtboard.id)).toEqual(['a1', 'a2']);
    expect(grouped[0]?.flows.map((f) => f.id)).toEqual(['f1']);
    expect(grouped[1]?.flows.map((f) => f.id)).toEqual(['f2']);
  });
});
