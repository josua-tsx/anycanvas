import { describe, expect, it } from 'vitest';
import {
  auditArtboardStatic,
  foldDomAuditMetrics,
  isAuditPassing,
} from '../../src/shared/artboard-audit.js';
import type { Artboard } from '../../src/shared/types.js';

function makeArtboard(overrides: Partial<Artboard> = {}): Artboard {
  return {
    id: 'art-1',
    boardId: 'board-1',
    idempotencyKey: null,
    title: 'Sample',
    html: '<main style="background:#ffffff;color:#111827;font-family:var(--font-sans)"><h1 style="color:var(--ink)">Dashboard</h1><img src="/oc-assets/abc.png" alt="Sales chart" /></main>',
    tokensCss: null,
    tweakControls: [],
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
    viewportPreset: 'desktop',
    status: 'draft',
    source: { agent: 'codex', model: 'gpt-5' },
    currentVersionId: 'ver-1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('Artboard static anti-slop audit & DOM metric folding (AC-7, AC-9)', () => {
  it('passes clean tokenized HTML with zero errors and score >= 80', () => {
    const boardTokens = `:root { --bg: #faf8f5; --ink: #171412; --font-sans: "Plus Jakarta Sans", sans-serif; }`;
    const artboard = makeArtboard({
      html: `<main style="background:var(--bg);color:var(--ink);font-family:var(--font-sans)"><h1>Studio Ledger</h1><img src="/oc-assets/logo.png" alt="Studio mark" /></main>`,
    });
    const report = auditArtboardStatic(artboard, boardTokens);
    expect(report.mode).toBe('static');
    expect(report.issues).toEqual([]);
    expect(report.score).toBe(100);
    expect(isAuditPassing(report)).toBe(true);
  });

  it('detects all static anti-slop rules with deterministic scoring', () => {
    const boardTokens = `:root { --font-sans: "Plus Jakarta Sans", sans-serif; --ink: #111111; }`;
    const artboard = makeArtboard({
      html: `
        <style>
          body { font-family: Inter, Roboto, sans-serif; background: linear-gradient(135deg, #6366f1, #a855f7); }
          .card { color: #123456; }
        </style>
        <div>
          <p style="color:#d1d5db;background:#ffffff">Lorem ipsum dolor sit amet</p>
          <img src="photo.png" />
        </div>
      `,
    });

    const report = auditArtboardStatic(artboard, boardTokens);
    const ruleIds = new Set(report.issues.map((i) => i.ruleId));

    expect(ruleIds.has('LOW_CONTRAST_LITERAL')).toBe(true);
    expect(ruleIds.has('LOREM_IPSUM')).toBe(true);
    expect(ruleIds.has('MISSING_ALT')).toBe(true);
    expect(ruleIds.has('HARDCODED_COLOR')).toBe(true);
    expect(ruleIds.has('AI_SLOP_GRADIENT')).toBe(true);
    expect(ruleIds.has('CLICHE_FONT')).toBe(true);
    expect(isAuditPassing(report)).toBe(false);
    expect(report.score).toBeLessThan(80);
  });

  it('flags MISSING_TOKENS when neither board nor artboard declares :root tokens', () => {
    const artboard = makeArtboard({
      html: '<main><h1>Hello World</h1></main>',
      tokensCss: null,
    });
    const report = auditArtboardStatic(artboard, '');
    expect(report.issues.some((i) => i.ruleId === 'MISSING_TOKENS' && i.severity === 'warn')).toBe(
      true,
    );
    expect(report.score).toBe(92);
  });

  it('exempts pasted screenshot frames (source.agent === "screenshot") from static anti-slop rules', () => {
    const artboard = makeArtboard({
      source: { agent: 'screenshot' },
      html: '<div class="bg-[#100e0c]"><img src="/oc-assets/abc.png" /></div>',
    });
    const report = auditArtboardStatic(artboard, '');
    expect(report.score).toBe(100);
    expect(report.issues).toEqual([]);
  });

  it('folds computed DOM metrics into issues and recomputes score floored at 0', () => {
    const baseReport = auditArtboardStatic(
      makeArtboard({
        html: '<main style="background:var(--bg);color:var(--ink)"><h1>Clean</h1></main>',
      }),
      ':root { --bg: #ffffff; --ink: #111111; }',
    );
    expect(baseReport.score).toBe(100);

    const folded = foldDomAuditMetrics(baseReport, {
      horizontalOverflowPx: 48,
      clippedSelectors: ['#card-title'],
      lowContrastSelectors: [{ selector: '#subtle-note', ratio: 2.1, required: 4.5 }],
      brokenImages: ['/oc-assets/missing.png'],
      runtimeErrors: ['ReferenceError: foo is not defined'],
    });

    expect(folded.mode).toBe('chromium');
    const ruleIds = new Set(folded.issues.map((i) => i.ruleId));
    expect(ruleIds.has('HORIZONTAL_OVERFLOW')).toBe(true);
    expect(ruleIds.has('CLIPPED_TEXT')).toBe(true);
    expect(ruleIds.has('LOW_CONTRAST_COMPUTED')).toBe(true);
    expect(ruleIds.has('BROKEN_IMAGE')).toBe(true);
    expect(ruleIds.has('RUNTIME_ERROR')).toBe(true);
    // 4 errors (-80) + 1 warn (-8) = 12
    expect(folded.score).toBe(12);
    expect(isAuditPassing(folded)).toBe(false);
  });

  it('folds VIEWPORT_UNDERFILL and FLAT_TYPOGRAPHY warnings only when thresholds are breached (AC-6)', () => {
    const baseReport = auditArtboardStatic(
      makeArtboard({
        html: '<main style="background:var(--bg);color:var(--ink)"><h1>Clean</h1></main>',
      }),
      ':root { --bg: #ffffff; --ink: #111111; }',
    );

    const underfilledAndFlat = foldDomAuditMetrics(baseReport, {
      horizontalOverflowPx: 0,
      clippedSelectors: [],
      lowContrastSelectors: [],
      brokenImages: [],
      runtimeErrors: [],
      contentFillRatio: 0.25,
      typographyScaleRatio: 1.1,
    });

    const underfillIssue = underfilledAndFlat.issues.find((i) => i.ruleId === 'VIEWPORT_UNDERFILL');
    const flatIssue = underfilledAndFlat.issues.find((i) => i.ruleId === 'FLAT_TYPOGRAPHY');
    expect(underfillIssue?.severity).toBe('warn');
    expect(underfillIssue?.fixHint.length).toBeGreaterThan(10);
    expect(flatIssue?.severity).toBe('warn');
    expect(flatIssue?.fixHint.length).toBeGreaterThan(10);
    // 2 warns (-16) = 84
    expect(underfilledAndFlat.score).toBe(84);

    const balanced = foldDomAuditMetrics(baseReport, {
      horizontalOverflowPx: 0,
      clippedSelectors: [],
      lowContrastSelectors: [],
      brokenImages: [],
      runtimeErrors: [],
      contentFillRatio: 0.65,
      typographyScaleRatio: 1.8,
    });
    expect(balanced.issues).toEqual([]);
    expect(balanced.score).toBe(100);

    const omitted = foldDomAuditMetrics(baseReport, {
      horizontalOverflowPx: 0,
      clippedSelectors: [],
      lowContrastSelectors: [],
      brokenImages: [],
      runtimeErrors: [],
    });
    expect(omitted.issues).toEqual([]);
    expect(omitted.score).toBe(100);
  });

  it('ignores :root[data-*] variant token blocks in stripRootBlocks without false HARDCODED_COLOR warnings', () => {
    const boardTokens =
      ':root { --bg: #ffffff; --ink: #111827; --font-sans: "Plus Jakarta Sans", sans-serif; }';
    const cleanVariantArt = makeArtboard({
      html: `<style>
        :root[data-theme="dark"] { --bg: #0f172a; --ink: #f8fafc; }
        :root[data-density="compact"][data-theme="dark"] { --bg: #020617; }
        main { background: var(--bg); color: var(--ink); font-family: var(--font-sans); }
      </style><main><h1>Variant Ready</h1></main>`,
    });
    const cleanReport = auditArtboardStatic(cleanVariantArt, boardTokens);
    expect(cleanReport.issues.some((i) => i.ruleId === 'HARDCODED_COLOR')).toBe(false);

    const badRuleArt = makeArtboard({
      html: `<style>
        :root[data-theme="dark"] { --bg: #0f172a; }
        .card { color: #ff00ff; }
      </style><main><div class="card">Bad</div></main>`,
    });
    const badReport = auditArtboardStatic(badRuleArt, boardTokens);
    expect(badReport.issues.some((i) => i.ruleId === 'HARDCODED_COLOR')).toBe(true);
  });

  it('lists all unique hardcoded hex literals in one pass and formats low-contrast snippets with floor rounding', () => {
    const boardTokens = ':root { --bg: #ffffff; --ink: #111827; }';
    const art = makeArtboard({
      html: `<style>
        .a { color: #123456; background: #abcdef; }
        .b { border-color: #123456; fill: #fedcba; }
      </style><main><p>Demo</p></main>`,
    });
    const staticReport = auditArtboardStatic(art, boardTokens);
    const hexIssue = staticReport.issues.find((i) => i.ruleId === 'HARDCODED_COLOR');
    expect(hexIssue?.message).toContain('3 hardcoded hex color literal(s)');
    expect(hexIssue?.message).toContain('#123456');
    expect(hexIssue?.message).toContain('#abcdef');
    expect(hexIssue?.message).toContain('#fedcba');

    const folded = foldDomAuditMetrics(
      { score: 100, mode: 'static', issues: [] },
      {
        horizontalOverflowPx: 0,
        clippedSelectors: [],
        lowContrastSelectors: [
          { selector: 'span.badge', ratio: 4.496, required: 4.5, textSnippet: 'Connected' },
        ],
        brokenImages: [],
        runtimeErrors: [],
      },
    );
    const contrastIssue = folded.issues.find((i) => i.ruleId === 'LOW_CONTRAST_COMPUTED');
    expect(contrastIssue?.message).toContain('span.badge ("Connected")');
    expect(contrastIssue?.message).toContain('4.49:1');
    expect(contrastIssue?.message).not.toContain('4.50:1');
  });

  it('detects new slop rules on curated boards and suppresses taste warnings in neutral mode', () => {
    const boardTokens = `:root { --bg: #fff; --ink: #111; --font-sans: "Plus Jakarta Sans", sans-serif; }`;
    const slop = makeArtboard({
      html: `
        <style>
          .glow { box-shadow: 0 0 24px 8px #a855f7; }
          .clip { background: linear-gradient(#6366f1, #ec4899); -webkit-background-clip: text; }
        </style>
        <div class="w-2 h-2 rounded-full" style="width:8px;height:8px;border-radius:50%"></div>
        <div class="text-2xl">One</div>
        <div class="text-3xl">Two</div>
        <span class="text-4xl">Three</span>
        <p>Unlock the power of a seamless experience with Sarah Chen.</p>
      `,
    });
    const curated = auditArtboardStatic(slop, boardTokens);
    const curatedIds = new Set(curated.issues.map((i) => i.ruleId));
    expect(curatedIds.has('DECORATIVE_MINI_DOT')).toBe(true);
    expect(curatedIds.has('UNSEMANTIC_HEADING_OR_EMPTY')).toBe(true);
    expect(curatedIds.has('GENERIC_AI_CLICHE_COPY')).toBe(true);
    expect(curatedIds.has('EXCESSIVE_GLOW_OR_GLASS')).toBe(true);

    const cleanSkill = makeArtboard({
      html: `<main style="background:var(--bg);color:var(--ink);font-family:var(--font-sans)"><h1>Studio Ledger</h1><p>Invoice #1842 is due on 12 May for $4,200.</p><img src="/oc-assets/logo.png" alt="Studio mark" /></main>`,
    });
    expect(auditArtboardStatic(cleanSkill, boardTokens).issues).toEqual([]);

    const taste = makeArtboard({
      html: `
        <style>
          body { font-family: Inter, sans-serif; background: linear-gradient(135deg, #6366f1, #a855f7); color: #ff00ff; }
        </style>
        <div class="w-2 h-2 rounded-full" style="width:8px;height:8px;border-radius:50%"></div>
        <div class="text-2xl">A</div><div class="text-3xl">B</div><span class="text-4xl">C</span>
        <p>Elevate your seamless experience for the billing dashboard used by finance teams every Monday morning.</p>
        <img src="x.png" alt="Chart" />
      `,
    });
    const suppressed = auditArtboardStatic(taste, '', { neutralSkill: true });
    const suppressedIds = new Set(suppressed.issues.map((i) => i.ruleId));
    expect(suppressedIds.has('CLICHE_FONT')).toBe(false);
    expect(suppressedIds.has('AI_SLOP_GRADIENT')).toBe(false);
    expect(suppressedIds.has('DECORATIVE_MINI_DOT')).toBe(false);
    expect(suppressedIds.has('EXCESSIVE_GLOW_OR_GLASS')).toBe(false);
    expect(suppressedIds.has('GENERIC_AI_CLICHE_COPY')).toBe(false);
    expect(suppressedIds.has('MISSING_TOKENS')).toBe(false);
    expect(suppressedIds.has('HARDCODED_COLOR')).toBe(false);
    expect(suppressedIds.has('UNSEMANTIC_HEADING_OR_EMPTY')).toBe(false);

    const empty = makeArtboard({ html: '<main><p>Hi</p></main>' });
    const emptyReport = auditArtboardStatic(empty, '', { neutralSkill: true });
    expect(emptyReport.issues.some((i) => i.ruleId === 'UNSEMANTIC_HEADING_OR_EMPTY')).toBe(true);
    expect(emptyReport.issues.some((i) => i.ruleId === 'LOREM_IPSUM')).toBe(false);
  });
});
