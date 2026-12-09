import { describe, expect, it } from 'vitest';
import {
  canUndoEntryId,
  EMPTY_HISTORY,
  getTopHistoryEntryId,
  pushHistory,
} from '../../src/client/lib/history.js';
import { formatFlowToastText, truncateToastSegment } from '../../src/client/lib/toast-utils.js';

describe('toast-utils per-segment truncation (Spec A: AC-5)', () => {
  it('truncates long artboard title segments independently at <= 20 chars', () => {
    const short = truncateToastSegment('Login', 20);
    expect(short).toBe('Login');

    const long = truncateToastSegment('Checkout Payment Confirmation Modal View', 20);
    expect(long.length).toBeLessThanOrEqual(20);
    expect(long.endsWith('…')).toBe(true);

    const formatted = formatFlowToastText(
      'Onboarding Welcome Step 1 Very Long Title',
      'Dashboard Analytics Overview Very Long Title',
    );
    expect(formatted).toContain(' → ');
    const [fromPart, toPart] = formatted.replace(/^Connected\s+/, '').split(' → ');
    expect(fromPart!.length).toBeLessThanOrEqual(20);
    expect(toPart!.length).toBeLessThanOrEqual(20);
  });
});

describe('targeted history entryId tracking (Spec A: AC-5)', () => {
  it('assigns monotonic entryId on pushHistory and checks top match', () => {
    const s1 = pushHistory(EMPTY_HISTORY, {
      type: 'rename',
      label: 'Rename',
      artboardId: 'a1',
      beforeTitle: 'Old',
      afterTitle: 'New',
    });
    const id1 = getTopHistoryEntryId(s1);
    expect(typeof id1).toBe('number');
    expect(canUndoEntryId(s1, id1!)).toBe(true);

    const s2 = pushHistory(s1, {
      type: 'rename',
      label: 'Rename 2',
      artboardId: 'a1',
      beforeTitle: 'New',
      afterTitle: 'Newer',
    });
    const id2 = getTopHistoryEntryId(s2);
    expect(id2).toBeGreaterThan(id1!);
    expect(canUndoEntryId(s2, id1!)).toBe(false);
    expect(canUndoEntryId(s2, id2!)).toBe(true);
  });
});
