import { describe, expect, it } from 'vitest';
import { quotaLimitMessage } from '../../src/server/quota-messages.js';

describe('quotaLimitMessage', () => {
  it('reports at-ceiling and over-ceiling cases differently', () => {
    // At the ceiling: the original wording, which reads correctly.
    expect(
      quotaLimitMessage({ subject: 'Workspace board', unit: 'boards', current: 3, limit: 3 }),
    ).toBe('Workspace board limit reached (3 boards max).');

    // Over the ceiling, which an owner's Pro -> Free downgrade can produce: saying
    // "limit reached (3 boards max)" to a workspace holding 10 reads like data loss.
    const over = quotaLimitMessage({
      subject: 'Workspace board',
      unit: 'boards',
      current: 10,
      limit: 3,
    });
    expect(over).toContain('limit is 3 boards on this plan');
    expect(over).toContain('already has 10');
    expect(over).toContain('Existing content stays editable');
    expect(over).not.toContain('limit reached');
  });

  it('uses a caller-supplied remedy when "remove some <unit>" reads badly', () => {
    const assets = quotaLimitMessage({
      subject: 'Workspace asset storage',
      unit: 'bytes',
      current: 2_000_000,
      limit: 1_000_000,
      remedy: 'remove unused assets',
    });
    expect(assets).toContain('remove unused assets or raise the plan limit');
    expect(assets).not.toContain('remove some bytes');
  });

  it('carries the subject and unit through for artboards and tokens', () => {
    expect(
      quotaLimitMessage({ subject: 'Board artboard', unit: 'artboards', current: 15, limit: 15 }),
    ).toBe('Board artboard limit reached (15 artboards max).');
    expect(
      quotaLimitMessage({
        subject: 'Personal Access Token',
        unit: 'active tokens',
        current: 20,
        limit: 3,
      }),
    ).toContain(
      'Personal Access Token limit is 3 active tokens on this plan, and this workspace already has 20.',
    );
  });
});
