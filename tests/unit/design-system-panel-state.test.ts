import { describe, expect, it } from 'vitest';
import {
  applyTokensDraftUpdate,
  mergeOrReplaceDesignMd,
  mergeOrReplaceTokensCss,
  shouldSyncIncomingBoardDraft,
} from '../../src/client/hooks/useDesignSystemPanel.js';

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
});
