import { describe, expect, it } from 'vitest';
import {
  applyArtboardHtmlEdits,
  DEFAULT_HTML_SEARCH_CONTEXT_LINES,
  sliceArtboardHtml,
} from '../../src/shared/artboard-html-patch.js';
import { StoreError } from '../../src/shared/types.js';

function expectValidationError(fn: () => unknown): void {
  try {
    fn();
    expect.fail('Expected StoreError(VALIDATION_ERROR) but did not throw');
  } catch (err) {
    expect(err).toBeInstanceOf(StoreError);
    expect((err as StoreError).code).toBe('VALIDATION_ERROR');
  }
}

describe('artboard-html-patch (AC-4, AC-5)', () => {
  describe('applyArtboardHtmlEdits', () => {
    it('applies sequential edits where later edits match text introduced by earlier edits', () => {
      const html = '<main>\n  <h1>Draft Title</h1>\n  <p>Old Subtitle</p>\n</main>';
      const result = applyArtboardHtmlEdits(html, [
        { oldText: 'Draft Title', newText: 'Final Heading' },
        { oldText: 'Final Heading', newText: 'Final Heading v2' },
        { oldText: 'Old Subtitle', newText: 'New Subtitle' },
      ]);

      expect(result.appliedEdits).toBe(3);
      expect(result.replacements).toBe(3);
      expect(result.html).toBe(
        '<main>\n  <h1>Final Heading v2</h1>\n  <p>New Subtitle</p>\n</main>',
      );
    });

    it('supports replaceAll: true and counts total replacements accurately', () => {
      const html = '<ul><li>item</li><li>item</li><li>item</li></ul>';
      const result = applyArtboardHtmlEdits(html, [
        { oldText: '<li>item</li>', newText: '<li>updated</li>', replaceAll: true },
      ]);

      expect(result.appliedEdits).toBe(1);
      expect(result.replacements).toBe(3);
      expect(result.html).toBe('<ul><li>updated</li><li>updated</li><li>updated</li></ul>');
    });

    it('treats newText literally without expanding $& / $1 / $$ replacement patterns', () => {
      const html = '<div class="price">PRICE_HERE</div><span class="note">NOTE_HERE</span>';
      const result = applyArtboardHtmlEdits(html, [
        { oldText: 'PRICE_HERE', newText: '$& $1 $$100' },
        { oldText: 'NOTE_HERE', newText: '$$total = $`' },
      ]);

      expect(result.html).toBe(
        '<div class="price">$& $1 $$100</div><span class="note">$$total = $`</span>',
      );
    });

    it('rejects empty edits, empty oldText, 0 matches, and ambiguous matches without replaceAll', () => {
      const html = '<div><p>dup</p><p>dup</p></div>';

      expectValidationError(() => applyArtboardHtmlEdits(html, []));
      expectValidationError(() => applyArtboardHtmlEdits(html, [{ oldText: '', newText: 'x' }]));
      expectValidationError(() =>
        applyArtboardHtmlEdits(html, [{ oldText: 'missing', newText: 'x' }]),
      );
      expectValidationError(() => applyArtboardHtmlEdits(html, [{ oldText: 'dup', newText: 'x' }]));
    });

    it('fails atomically when a later edit fails after an earlier edit succeeded in memory', () => {
      const original = '<section><h1>One</h1><p>Two</p></section>';
      expectValidationError(() =>
        applyArtboardHtmlEdits(original, [
          { oldText: '<h1>One</h1>', newText: '<h1>Updated</h1>' },
          { oldText: '<h1>Nonexistent</h1>', newText: '<h1>Nope</h1>' },
        ]),
      );
      expect(original).toBe('<section><h1>One</h1><p>Two</p></section>');
    });
  });

  describe('sliceArtboardHtml', () => {
    const sampleLines = [
      '<!DOCTYPE html>',
      '<html>',
      '<head>',
      '  <title>Demo</title>',
      '</head>',
      '<body>',
      '  <header id="top">',
      '    <button data-id="a+b">Save</button>',
      '  </header>',
      '  <main>',
      '    <p>Line 11</p>',
      '    <p>Line 12</p>',
      '    <p>Line 13</p>',
      '    <p>Line 14</p>',
      '    <p>Line 15</p>',
      '    <button class="secondary">SAVE</button>',
      '  </main>',
      '</body>',
      '</html>',
    ];
    const sampleHtml = sampleLines.join('\n');

    it('slices by 1-based startLine/endLine with defaults, clamping, and truncated flag', () => {
      const ranged = sliceArtboardHtml(sampleHtml, { startLine: 7, endLine: 9 });
      expect(ranged).toEqual({
        htmlSlice: [
          '7:   <header id="top">',
          '8:     <button data-id="a+b">Save</button>',
          '9:   </header>',
        ].join('\n'),
        totalLines: sampleLines.length,
        returnedLines: 3,
        truncated: true,
      });

      const fromStart = sliceArtboardHtml(sampleHtml, { endLine: 2 });
      expect(fromStart.htmlSlice).toBe('1: <!DOCTYPE html>\n2: <html>');
      expect(fromStart.returnedLines).toBe(2);
      expect(fromStart.truncated).toBe(true);

      const toEndClamped = sliceArtboardHtml(sampleHtml, { startLine: 18, endLine: 999 });
      expect(toEndClamped.htmlSlice).toBe('18: </body>\n19: </html>');
      expect(toEndClamped.returnedLines).toBe(2);
      expect(toEndClamped.truncated).toBe(true);

      const full = sliceArtboardHtml(sampleHtml, { startLine: 1 });
      expect(full.returnedLines).toBe(sampleLines.length);
      expect(full.truncated).toBe(false);
    });

    it('searches case-insensitively as literal substring with 3 context lines and merges overlapping hunks', () => {
      expect(DEFAULT_HTML_SEARCH_CONTEXT_LINES).toBe(3);

      // Literal regex metacharacters data-id="a+b"
      const literalMatch = sliceArtboardHtml(sampleHtml, { search: 'DATA-ID="A+B"' });
      expect(literalMatch.matchCount).toBe(1);
      expect(literalMatch.totalLines).toBe(sampleLines.length);
      expect(literalMatch.returnedLines).toBe(7); // lines 5..11
      expect(literalMatch.truncated).toBe(true);
      expect(literalMatch.htmlSlice).toBe(
        [
          '5: </head>',
          '6: <body>',
          '7:   <header id="top">',
          '8:     <button data-id="a+b">Save</button>',
          '9:   </header>',
          '10:   <main>',
          '11:     <p>Line 11</p>',
        ].join('\n'),
      );

      // Two separated matches: line 8 (hunk 5..11) and line 16 (hunk 13..19)
      const twoHunks = sliceArtboardHtml(sampleHtml, { search: 'save' });
      expect(twoHunks.matchCount).toBe(2);
      expect(twoHunks.returnedLines).toBe(14);
      expect(twoHunks.truncated).toBe(true);
      expect(twoHunks.htmlSlice).toContain('\n...\n');

      // Overlapping/adjacent hunks merge without duplicate lines
      const overlapHtml = ['1', 'hit', '3', '4', 'hit', '6', '7'].join('\n');
      const merged = sliceArtboardHtml(overlapHtml, { search: 'hit' });
      expect(merged.matchCount).toBe(2);
      expect(merged.returnedLines).toBe(7);
      expect(merged.truncated).toBe(false);
      expect(merged.htmlSlice).not.toContain('...');
    });

    it('returns empty slice with matchCount 0 when search has no matches', () => {
      const noMatch = sliceArtboardHtml(sampleHtml, { search: 'nonexistent-needle' });
      expect(noMatch).toEqual({
        htmlSlice: '',
        totalLines: sampleLines.length,
        returnedLines: 0,
        truncated: true,
        matchCount: 0,
      });
    });

    it('rejects invalid bounds, empty search, mixed search/range, or missing slice options', () => {
      expectValidationError(() => sliceArtboardHtml(sampleHtml, {}));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { startLine: 0 }));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { startLine: 1.5 }));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { endLine: 0 }));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { startLine: 5, endLine: 3 }));
      expectValidationError(() =>
        sliceArtboardHtml(sampleHtml, { startLine: sampleLines.length + 1 }),
      );
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { search: '' }));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { search: '   ' }));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { search: 'Save', startLine: 1 }));
      expectValidationError(() => sliceArtboardHtml(sampleHtml, { search: 'Save', endLine: 5 }));
    });
  });
});
