import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const APP_FILE = join(REPO_ROOT, 'src', 'client', 'App.tsx');

// Watermark ceilings after extracting useStudioModals.ts.
// Ratchet these downward as additional hooks/components are extracted out of App.tsx.
const MAX_APP_LINES = 1750;
const MAX_APP_USE_STATE_CALLS = 40;

const HINT =
  'Keep `src/client/App.tsx` as a composition shell. Extract new feature state machines and handlers into `src/client/hooks/use<Feature>.ts` or a cohesive sibling component instead of adding more state to `App.tsx`.';

describe('app-shell guardrail', () => {
  it('prevents src/client/App.tsx from accumulating new useState calls or unbounded line growth', () => {
    const source = readFileSync(APP_FILE, 'utf8');
    const lineCount = source.split('\n').length;
    const useStateCalls = Array.from(source.matchAll(/\buseState\s*(?:<[^>]*>)?\s*\(/g)).length;

    expect(
      lineCount,
      `src/client/App.tsx grew to ${lineCount} lines (ceiling: ${MAX_APP_LINES}). ${HINT}`,
    ).toBeLessThanOrEqual(MAX_APP_LINES);

    expect(
      useStateCalls,
      `src/client/App.tsx grew to ${useStateCalls} useState() calls (ceiling: ${MAX_APP_USE_STATE_CALLS}). ${HINT}`,
    ).toBeLessThanOrEqual(MAX_APP_USE_STATE_CALLS);
  });
});
