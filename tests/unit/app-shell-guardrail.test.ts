import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const CLIENT_DIR = join(REPO_ROOT, 'src', 'client');

function collectClientFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectClientFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

// Watermark ceilings after extracting useStudioModals.ts.
// Ratchet these downward as additional hooks/components are extracted out of App.tsx.
const MAX_APP_LINES = 1680;
const MAX_APP_USE_STATE_CALLS = 40;

const HINT =
  'Keep `src/client/App.tsx` as a composition shell. Extract new feature state machines and handlers into `src/client/hooks/use<Feature>.ts` or a cohesive sibling component instead of adding more state to `App.tsx`.';

describe('app-shell guardrail', () => {
  it('prevents src/client/App.tsx from accumulating new useState calls or unbounded line growth', () => {
    const source = readFileSync(join(CLIENT_DIR, 'App.tsx'), 'utf8');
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

  it('prevents passing relative vendorBaseUrl paths (e.g. "/vendor") in client components', () => {
    const badFiles: string[] = [];
    for (const file of collectClientFiles(CLIENT_DIR)) {
      const source = readFileSync(file, 'utf8');
      if (/\bvendorBaseUrl\s*=\s*["']\/[^"']*["']/.test(source)) {
        badFiles.push(relative(REPO_ROOT, file));
      }
    }
    expect(
      badFiles,
      `Pass window.location.origin as vendorBaseUrl; buildArtboardSrcdoc appends /vendor/... Found relative path in: ${badFiles.join(', ')}`,
    ).toEqual([]);
  });
});
