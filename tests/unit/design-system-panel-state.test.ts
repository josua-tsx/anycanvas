import { describe, expect, it } from 'vitest';
import {
  applyTokensDraftUpdate,
  keepDraftsWhenSelectingNeutral,
  mergeOrReplaceDesignMd,
  mergeOrReplaceTokensCss,
  shouldSyncIncomingBoardDraft,
  stageCuratedSkillDraft,
} from '../../src/client/hooks/useDesignSystemPanel.js';
import { DESIGN_SKILLS } from '../../src/shared/design-skills.js';

describe('useDesignSystemPanel helpers (AC-6)', () => {
  it('merges or replaces tokensCss cleanly', () => {
    const existing = ':root {\n  --brand: #0ea5e9;\n  --radius: 8px;\n}';
    const incoming = ':root {\n  --brand: #0369a1;\n  --surface: #ffffff;\n}';

    const merged = mergeOrReplaceTokensCss(existing, incoming, 'merge');
    expect(merged).toContain('--brand: #0369a1;');
    expect(merged).toContain('--radius: 8px;');
    expect(merged).toContain('--surface: #ffffff;');

    const replaced = mergeOrReplaceTokensCss(existing, incoming, 'replace');
    expect(replaced).toContain('--brand: #0369a1;');
    expect(replaced).toContain('--surface: #ffffff;');
    expect(replaced).not.toContain('--radius: 8px;');
  });

  it('preserves validated Google css2 @import above :root on merge and replace', () => {
    const existing = `@import url("https://fonts.googleapis.com/css2?family=Fraunces");\n:root {\n  --brand: #0ea5e9;\n}`;
    const incoming = `@import url("https://fonts.googleapis.com/css2?family=Newsreader");\n:root {\n  --radius: 8px;\n}`;

    const merged = mergeOrReplaceTokensCss(existing, incoming, 'merge');
    expect(
      merged.indexOf('@import url("https://fonts.googleapis.com/css2?family=Fraunces");'),
    ).toBe(0);
    expect(merged).toContain('@import url("https://fonts.googleapis.com/css2?family=Newsreader");');
    expect(merged).toContain('--brand: #0ea5e9;');
    expect(merged).toContain('--radius: 8px;');

    const replaced = mergeOrReplaceTokensCss(existing, incoming, 'replace');
    expect(replaced).toContain(
      '@import url("https://fonts.googleapis.com/css2?family=Newsreader");',
    );
    expect(replaced).not.toContain('Fraunces');
    expect(replaced).toContain('--radius: 8px;');
    expect(replaced).not.toContain('--brand: #0ea5e9;');
  });

  it('merges or replaces designMd cleanly', () => {
    expect(mergeOrReplaceDesignMd('# Existing', '# Incoming', 'replace')).toBe('# Incoming');
    expect(mergeOrReplaceDesignMd('', '# Incoming', 'merge')).toBe('# Incoming');
    expect(mergeOrReplaceDesignMd('# Existing', '# Incoming', 'merge')).toBe(
      '# Existing\n\n# Incoming',
    );
  });

  it('preserves dirty drafts across incoming WS board:changed updates for the same board', () => {
    expect(
      shouldSyncIncomingBoardDraft({
        prevBoardId: 'b1',
        nextBoardId: 'b1',
        dirty: true,
      }),
    ).toBe(false);

    expect(
      shouldSyncIncomingBoardDraft({
        prevBoardId: 'b1',
        nextBoardId: 'b1',
        dirty: false,
      }),
    ).toBe(true);

    expect(
      shouldSyncIncomingBoardDraft({
        prevBoardId: 'b1',
        nextBoardId: 'b2',
        dirty: true,
      }),
    ).toBe(true);
  });

  it('marks draft dirty when applying token updates', () => {
    const next = applyTokensDraftUpdate(':root { --a: 1; }', ':root { --a: 2; }');
    expect(next.tokensCss).toBe(':root { --a: 2; }');
    expect(next.dirty).toBe(true);
  });

  it('keeps staged tokens and DESIGN.md when switching to Neutral (AC-5)', () => {
    const kept = keepDraftsWhenSelectingNeutral({
      draftTokensCss: ':root { --brand: #0ea5e9; }',
      draftDesignMd: '# Existing',
    });
    expect(kept.draftDesignSkillId).toBe('neutral');
    expect(kept.draftTokensCss).toBe(':root { --brand: #0ea5e9; }');
    expect(kept.draftDesignMd).toBe('# Existing');
  });

  it('stages a curated skill into Merge|Replace drafts without wiping Neutral token drafts (AC-5)', () => {
    const appleHig = DESIGN_SKILLS.find((skill) => skill.id === 'apple-hig');
    expect(appleHig).toBeDefined();
    const staged = stageCuratedSkillDraft({
      existingTokensCss: ':root {\n  --brand: #0ea5e9;\n}',
      existingDesignMd: '# Existing',
      skill: appleHig!,
      mode: 'merge',
    });
    expect(staged.designSkillId).toBe('apple-hig');
    expect(staged.tokensCss).toContain('--brand: #0ea5e9;');
    expect(staged.tokensCss).toContain('--accent: #0071e3;');
    expect(staged.designMd).toContain('# Existing');
    expect(staged.designMd).toContain('Apple HIG / Liquid Craft');
  });
});
