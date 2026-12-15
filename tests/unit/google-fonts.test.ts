import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLED_FONT_FACES } from '../../src/shared/bundled-fonts.js';
import { extractGoogleFontImports } from '../../src/shared/google-fonts.js';

const EXPECTED_FAMILIES = [
  'Plus Jakarta Sans',
  'DM Sans',
  'Geist Sans',
  'Space Grotesk',
  'Bricolage Grotesque',
  'Unbounded',
  'Instrument Serif',
  'Newsreader',
  'Fraunces',
  'JetBrains Mono',
  'IBM Plex Mono',
] as const;

describe('bundled offline fonts (AC-6)', () => {
  it('covers all 11 families and every listed woff2 exists on disk', () => {
    const families = new Set(BUNDLED_FONT_FACES.map((face) => face.family));
    expect(families).toEqual(new Set(EXPECTED_FAMILIES));

    for (const face of BUNDLED_FONT_FACES) {
      expect(face.filename.endsWith('.woff2')).toBe(true);
      expect(existsSync(join(process.cwd(), face.packageRelativePath))).toBe(true);
    }
  });
});

describe('extractGoogleFontImports (AC-7)', () => {
  it('extracts strictly validated fonts.googleapis.com/css2 urls and leaves other css', () => {
    const css = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap");
@import url('https://fonts.googleapis.com/css2?family=Newsreader');
:root { --brand: #111; }
`;
    const result = extractGoogleFontImports(css);
    expect(result.googleFontUrls).toEqual([
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap',
      'https://fonts.googleapis.com/css2?family=Newsreader',
    ]);
    expect(result.cleanedCss).toContain(':root { --brand: #111; }');
    expect(result.cleanedCss).not.toContain('@import');
  });

  it('rejects non-https, non-google, non-/css2, and quote-breaking urls', () => {
    const css = `
@import url("http://fonts.googleapis.com/css2?family=Inter");
@import url("https://fonts.gstatic.com/css2?family=Inter");
@import url("https://evil.com/css2?family=Inter");
@import url("https://fonts.googleapis.com/css?family=Inter");
@import url("https://fonts.googleapis.com/css2/extra?family=Inter");
@import url("https://fonts.googleapis.com.evil.com/css2?family=Inter");
@import url("https://fonts.googleapis.com/css2?family=Inter\\");alert(1)");
:root { --ok: 1; }
`;
    const result = extractGoogleFontImports(css);
    expect(result.googleFontUrls).toEqual([]);
    expect(result.cleanedCss).toContain('@import');
    expect(result.cleanedCss).toContain(':root { --ok: 1; }');
  });
});
