import { describe, expect, it } from 'vitest';
import { buildOpenCanvasSkillMd } from '../../src/client/lib/agent-snippets.js';
import {
  buildBriefPrompt,
  buildFeedbackPrompt,
  buildSingleCommentPrompt,
} from '../../src/client/lib/feedback-prompt.js';
import {
  EMPTY_HISTORY,
  type HistoryStack,
  pushHistory,
  remapHistoryArtboardId,
  snapshotArtboard,
} from '../../src/client/lib/history.js';
import { computeSnapPosition } from '../../src/client/lib/snap-guides.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';
import type {
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardBrief,
  Comment,
} from '../../src/shared/types.js';

describe('Canvas snap guides, scoped prompts, and undo stack helpers', () => {
  it('snaps moving artboard edges and 64px gaps against sibling frames', () => {
    const siblings = [{ id: 'a1', x: 0, y: 0, width: 1280, height: 800 }];

    // Near left-edge alignment (x=5) and 64px below bottom (y=860 near 864)
    const snapped = computeSnapPosition(
      { x: 5, y: 860, width: 1280, height: 800 },
      siblings,
      10,
      64,
    );
    expect(snapped.x).toBe(0);
    expect(snapped.y).toBe(864);
    expect(snapped.guides).toHaveLength(2);
  });

  it('scopes feedback prompt to selected artboards and formats single comment prompt', () => {
    const board: Board = {
      id: 'b1',
      name: 'App Redesign',
      designMd: '# Rules',
      linkedDesignMdPath: null,
      tokensCss: ':root { --brand: #e85d04; }',
      designSkillId: 'neutral',
      decidedArtboardId: null,
      prototypeStartArtboardId: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art1: Artboard = {
      id: 'a1',
      boardId: 'b1',
      idempotencyKey: null,
      title: 'Home',
      html: '<div>Home</div>',
      tokensCss: ':root { --radius: 12px; }',
      tweakControls: [],
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      status: 'draft',
      source: {},
      currentVersionId: 'v1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art2: Artboard = {
      ...art1,
      id: 'a2',
      title: 'Settings',
      tokensCss: ':root { --radius: 4px; }',
    };
    const comments: Comment[] = [
      {
        id: 'c1',
        boardId: 'b1',
        artboardId: 'a1',
        selector: '#hero',
        elementSnippet: 'Home',
        xPct: 10,
        yPct: 10,
        tag: null,
        wPct: null,
        hPct: null,
        body: 'Refine Home contrast',
        authorUserId: null,
        authorName: null,
        authorType: 'owner',
        status: 'open',
        createdAt: '2026-01-01T00:00:00Z',
        resolvedAt: null,
      },
      {
        id: 'c2',
        boardId: 'b1',
        artboardId: 'a2',
        selector: '#nav',
        elementSnippet: 'Settings',
        xPct: 20,
        yPct: 20,
        tag: null,
        wPct: null,
        hPct: null,
        body: 'Fix Settings padding',
        authorUserId: null,
        authorName: null,
        authorType: 'owner',
        status: 'open',
        createdAt: '2026-01-01T00:00:00Z',
        resolvedAt: null,
      },
    ];

    const scoped = buildFeedbackPrompt({
      board,
      openComments: comments,
      artboards: [art1, art2],
      scopedArtboardIds: ['a1'],
    });
    expect(scoped).toContain('Open comments: 1');
    expect(scoped).toContain('Scoped artboards: Home (a1)');
    expect(scoped).toContain('artboardId: "a1"');
    expect(scoped).toContain('board_feedback');
    expect(scoped).toContain('board_feedback');
    expect(scoped).not.toContain('Fix Settings padding');
    expect(scoped).not.toContain('Settings (a2)');
    expect(scoped).not.toContain('--brand: #e85d04');
    expect(scoped).not.toContain('--radius: 12px');

    const single = buildSingleCommentPrompt(board, art2, comments[1]!);
    expect(single).toContain('Comment ID: c2');
    expect(single).toContain('Fix Settings padding');
    expect(single).toContain('update_artboard');
    expect(single).toContain('board_feedback');
  });

  it('caps history stack cleanly and clears redo future on new push', () => {
    let stack: HistoryStack = {
      ...EMPTY_HISTORY,
      future: [{ type: 'text-notes', label: 'redo me', before: [], after: [] }],
    };
    stack = pushHistory(stack, { type: 'text-notes', label: 'cmd1', before: [], after: [] }, 2);
    stack = pushHistory(stack, { type: 'text-notes', label: 'cmd2', before: [], after: [] }, 2);
    stack = pushHistory(stack, { type: 'text-notes', label: 'cmd3', before: [], after: [] }, 2);

    expect(stack.future).toEqual([]);
    expect(stack.past.map((c) => c.label)).toEqual(['cmd2', 'cmd3']);
  });

  it('includes open audit issues in feedback prompt and 4-step workflow in SKILL.md', () => {
    const board: Board = {
      id: 'b1',
      name: 'Brand Refresh',
      designMd: '# Rules',
      linkedDesignMdPath: null,
      tokensCss: ':root { --ink: #111111; }',
      designSkillId: 'neutral',
      decidedArtboardId: null,
      prototypeStartArtboardId: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art1: Artboard = {
      id: 'a1',
      boardId: 'b1',
      idempotencyKey: null,
      title: 'Hero',
      html: '<div>Hero</div>',
      tokensCss: null,
      tweakControls: [],
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      status: 'draft',
      source: {},
      currentVersionId: 'v1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const auditByArtboardId: Record<string, ArtboardAuditReport> = {
      a1: {
        score: 72,
        mode: 'static',
        issues: [
          {
            ruleId: 'LOREM_IPSUM',
            severity: 'error',
            message: 'Replace placeholder lorem ipsum text with realistic domain copy.',
            fixHint: 'Write realistic product copy.',
          },
          {
            ruleId: 'HARDCODED_COLOR',
            severity: 'warn',
            message: 'Hardcoded hex #ff00ff bypasses :root tokens.',
            fixHint: 'Use var(--brand) instead.',
          },
        ],
      },
    };

    const prompt = buildFeedbackPrompt({
      board,
      openComments: [],
      artboards: [art1],
      auditByArtboardId,
    });
    expect(prompt).toContain('Open audit issues: 2');
    expect(prompt).toContain('board_feedback');
    expect(prompt).not.toContain('LOREM_IPSUM');
    expect(prompt).not.toContain('HARDCODED_COLOR');

    const skill = buildOpenCanvasSkillMd('http://127.0.0.1:4321/mcp');
    expect(skill.length).toBeLessThanOrEqual(2_800);
    expect(skill).toContain('board_references');
    expect(skill).toContain('design_system');
    expect(skill).toContain('inspect_artboard');
    expect(skill).toContain('referenceId');
    expect(skill).toContain('board_feedback');
    expect(skill).toContain('includeScreenshot');

    expect(OPEN_CANVAS_MCP_INSTRUCTIONS.length).toBeGreaterThan(100);
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('design_system');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('board_references');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('referenceId');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('`board_references`(`add`');
    expect(skill).toContain(OPEN_CANVAS_MCP_INSTRUCTIONS.trim().split('\n')[0]!);

    // Source-first precedence & removal of legacy 6 aesthetic preset IDs (v2.1b AC-8)
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('scan_codebase');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('extract_design_system');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('boards');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('list_skills');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('apply_skill');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('board_feedback');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS.toLowerCase()).toContain('mini-dot');

    for (const surface of [OPEN_CANVAS_MCP_INSTRUCTIONS, skill]) {
      expect(surface).not.toContain('editorial-print');
      expect(surface).not.toContain('swiss-technical');
      expect(surface).not.toContain('warm-studio-craft');
      expect(surface).not.toContain('dense-data-terminal');
      expect(surface).not.toContain('soft-consumer-mobile');
      expect(surface).not.toContain('mono-brutalist');
    }
  });

  it('formats buildBriefPrompt and tagged/region comments + pendingBriefs in buildFeedbackPrompt', () => {
    const board: Board = {
      id: 'b1',
      name: 'Editorial Studio',
      designMd: '# Editorial',
      linkedDesignMdPath: null,
      tokensCss: '',
      designSkillId: 'neutral',
      decidedArtboardId: null,
      prototypeStartArtboardId: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art1: Artboard = {
      id: 'a1',
      boardId: 'b1',
      title: 'Editorial Landing',
      viewportPreset: 'desktop',
      status: 'draft',
      width: 1280,
      height: 800,
      x: 0,
      y: 0,
      idempotencyKey: null,
      html: '<main></main>',
      tokensCss: null,
      tweakControls: [],
      source: { agent: 'antigravity', model: 'gemini' },
      currentVersionId: 'v1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const regionComment: Comment = {
      id: 'c-reg',
      boardId: 'b1',
      artboardId: 'a1',
      selector: 'section.hero',
      elementSnippet: 'Hero',
      xPct: 12,
      yPct: 18,
      tag: 'layout',
      wPct: 45,
      hPct: 30,
      body: 'Tighten hero grid gap',
      authorUserId: null,
      authorName: null,
      authorType: 'owner',
      status: 'open',
      createdAt: '2026-01-01T00:00:00Z',
      resolvedAt: null,
    };
    const brief: BoardBrief = {
      id: 'br-1',
      boardId: 'b1',
      intent: 'polish',
      fidelity: 'high-fi',
      prompt: 'Align footer columns and tighten vertical rhythm',
      targetArtboardIds: ['a1'],
      status: 'pending',
      createdAt: '2026-01-01T00:00:00Z',
      completedAt: null,
    };

    const briefPrompt = buildBriefPrompt({
      board,
      intent: brief.intent,
      fidelity: brief.fidelity,
      prompt: brief.prompt,
      targetArtboards: [art1],
    });
    expect(briefPrompt).toContain('polish');
    expect(briefPrompt).toContain('high-fi');
    expect(briefPrompt).toContain('Editorial Landing');
    expect(briefPrompt).toContain('design_system');
    expect(briefPrompt).toContain('board_feedback');

    const singlePrompt = buildSingleCommentPrompt(board, art1, regionComment);
    expect(singlePrompt).toContain('#layout');
    expect(singlePrompt).toContain('45.0%x30.0%');

    const feedbackPrompt = buildFeedbackPrompt({
      board,
      openComments: [regionComment],
      pendingBriefs: [brief],
      artboards: [art1],
    });
    expect(feedbackPrompt).toContain('Open comments: 1');
    expect(feedbackPrompt).toContain('Pending briefs (1)');
    expect(feedbackPrompt).toContain(brief.id);
  });

  it('includes active tweakControls in buildFeedbackPrompt, documents tweakControls in instructions/SKILL.md, and remaps tweaks history', () => {
    const board: Board = {
      id: 'b1',
      name: 'Tweak Board',
      designMd: '',
      linkedDesignMdPath: null,
      tokensCss: ':root { --accent: #3b82f6; }',
      designSkillId: 'neutral',
      decidedArtboardId: null,
      prototypeStartArtboardId: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art1: Artboard = {
      id: 'a1',
      boardId: 'b1',
      idempotencyKey: null,
      title: 'Pricing',
      html: '<main>Pricing</main>',
      tokensCss: ':root { --accent: #10b981; }',
      tweakControls: [
        {
          id: 'accent',
          label: 'Accent',
          kind: 'color',
          target: { type: 'css-var', name: '--accent' },
          value: '#3b82f6',
          defaultValue: '#3b82f6',
        },
        {
          id: 'density',
          label: 'Density',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-density' },
          options: [
            { label: 'Compact', value: 'compact' },
            { label: 'Comfortable', value: 'comfortable' },
          ],
          value: 'compact',
          defaultValue: 'comfortable',
        },
      ],
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      status: 'draft',
      source: {},
      currentVersionId: 'v1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art2: Artboard = {
      ...art1,
      id: 'a2',
      title: 'About',
      tokensCss: null,
      tweakControls: [
        {
          id: 'mode',
          label: 'Mode',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-mode' },
          onValue: 'dark',
          offValue: 'light',
          value: 'dark',
          defaultValue: 'light',
        },
      ],
    };

    const scopedPrompt = buildFeedbackPrompt({
      board,
      openComments: [],
      artboards: [art1, art2],
      scopedArtboardIds: ['a1'],
    });
    expect(scopedPrompt).toContain('Scoped artboards: Pricing (a1)');
    expect(scopedPrompt).toContain('board_feedback');
    expect(scopedPrompt).not.toContain('Accent (--accent)');
    expect(scopedPrompt).not.toContain('data-mode');

    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('tweakControls');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain(':root[data-');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('artboardTweakStates');

    const skillMd = buildOpenCanvasSkillMd('http://127.0.0.1:4321/mcp');
    expect(skillMd).toContain('tweakControls');
    expect(skillMd).toContain('artboardTweakStates');

    const snap = snapshotArtboard(art1);
    expect(snap.tweakControls).toEqual(art1.tweakControls);
    expect(snap.tweakControls).not.toBe(art1.tweakControls);

    let stack: HistoryStack = EMPTY_HISTORY;
    stack = pushHistory(stack, {
      type: 'tweaks',
      label: 'Save tweaks',
      artboardId: 'a1',
      beforeCss: null,
      afterCss: art1.tokensCss,
      beforeTweakControls: [],
      afterTweakControls: art1.tweakControls,
    });
    const remapped = remapHistoryArtboardId(stack, 'a1', 'a1-new');
    expect(remapped.past[0]?.type === 'tweaks' && remapped.past[0].artboardId).toBe('a1-new');
  });
});
