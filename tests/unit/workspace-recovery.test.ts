import { describe, expect, it } from 'vitest';
import { buildRecoveryCopy } from '../../src/client/lib/workspace-recovery.js';

describe('workspace-recovery copy builders (R07, R08, R09)', () => {
  it('builds R07 invalid invite copy without leaking workspace names', () => {
    const copy = buildRecoveryCopy('invalid', 'Secret Studio');
    expect(copy.title).toBe('This link is invalid');
    expect(copy.showWorkspaceMark).toBe(false);
    expect(copy.explanation).not.toContain('Secret Studio');
    expect(copy.draftMessage).not.toContain('Secret Studio');
  });

  it('builds R08 expired invite copy referencing workspaceName', () => {
    const copy = buildRecoveryCopy('expired', 'Studio North');
    expect(copy.title).toBe('This invitation expired');
    expect(copy.showWorkspaceMark).toBe(true);
    expect(copy.explanation).toContain('Studio North');
    expect(copy.draftMessage).toContain('Studio North');
  });

  it('builds R09 revoked membership copy referencing workspaceName with fallback', () => {
    const copy = buildRecoveryCopy('revoked', 'River Studio');
    expect(copy.title).toBe('Your access was removed');
    expect(copy.showWorkspaceMark).toBe(true);
    expect(copy.explanation).toContain('River Studio');
    expect(copy.draftMessage).toContain('River Studio');

    const fallback = buildRecoveryCopy('revoked', null);
    expect(fallback.explanation).toContain('this team workspace');
  });
});
