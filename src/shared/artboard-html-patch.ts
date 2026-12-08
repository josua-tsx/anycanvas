import { StoreError } from './types.js';

export const DEFAULT_HTML_SEARCH_CONTEXT_LINES = 3;

export interface ArtboardHtmlEdit {
  oldText: string;
  newText: string;
  replaceAll?: boolean;
}

export interface ApplyArtboardHtmlEditsResult {
  html: string;
  appliedEdits: number;
  replacements: number;
}

export interface SliceArtboardHtmlOptions {
  search?: string;
  startLine?: number;
  endLine?: number;
  contextLines?: number;
}

export interface SliceArtboardHtmlResult {
  htmlSlice: string;
  totalLines: number;
  returnedLines: number;
  truncated: boolean;
  matchCount?: number;
}

function countLiteralOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let fromIndex = 0;
  while (true) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) {
      break;
    }
    count += 1;
    fromIndex = idx + needle.length;
  }
  return count;
}

/**
 * Applies sequential literal text edits to an artboard's HTML in memory.
 * Rejects atomically with StoreError('VALIDATION_ERROR') on empty edits,
 * empty oldText, 0 matches, or >1 matches without replaceAll: true.
 */
export function applyArtboardHtmlEdits(
  html: string,
  edits: readonly ArtboardHtmlEdit[],
): ApplyArtboardHtmlEditsResult {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'edits must be a non-empty array');
  }

  let current = html;
  let totalReplacements = 0;

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i];
    if (!edit || typeof edit.oldText !== 'string' || edit.oldText.length === 0) {
      throw new StoreError('VALIDATION_ERROR', `edits[${i}].oldText must be a non-empty string`);
    }
    if (typeof edit.newText !== 'string') {
      throw new StoreError('VALIDATION_ERROR', `edits[${i}].newText must be a string`);
    }

    const matches = countLiteralOccurrences(current, edit.oldText);
    if (matches === 0) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `edits[${i}].oldText matched 0 locations in artboard HTML`,
      );
    }
    if (matches > 1 && !edit.replaceAll) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `edits[${i}].oldText matched ${matches} locations; pass replaceAll: true or include more context`,
      );
    }

    if (edit.replaceAll) {
      // split/join avoids String.prototype.replace interpreting $& / $1 / $$ in newText
      current = current.split(edit.oldText).join(edit.newText);
      totalReplacements += matches;
    } else {
      const idx = current.indexOf(edit.oldText);
      current = current.slice(0, idx) + edit.newText + current.slice(idx + edit.oldText.length);
      totalReplacements += 1;
    }
  }

  return {
    html: current,
    appliedEdits: edits.length,
    replacements: totalReplacements,
  };
}

function validateLineBound(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a positive integer (>= 1)`);
  }
  return value;
}

/**
 * Slices artboard HTML by either case-insensitive literal substring search
 * (with merged context hunks) or 1-based startLine/endLine range.
 */
export function sliceArtboardHtml(
  html: string,
  options: SliceArtboardHtmlOptions,
): SliceArtboardHtmlResult {
  const hasSearch = options.search !== undefined;
  const hasRange = options.startLine !== undefined || options.endLine !== undefined;

  if (hasSearch && hasRange) {
    throw new StoreError('VALIDATION_ERROR', 'Cannot combine search with startLine or endLine');
  }
  if (!hasSearch && !hasRange) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'Provide either search or startLine/endLine to slice artboard HTML',
    );
  }

  const lines = html.split(/\r?\n/);
  const totalLines = lines.length;

  if (hasSearch) {
    const rawSearch = options.search;
    if (typeof rawSearch !== 'string' || rawSearch.trim().length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'search must be a non-empty string');
    }

    const contextLines = options.contextLines ?? DEFAULT_HTML_SEARCH_CONTEXT_LINES;
    if (!Number.isInteger(contextLines) || contextLines < 0) {
      throw new StoreError('VALIDATION_ERROR', 'contextLines must be a non-negative integer');
    }

    const needle = rawSearch.toLowerCase();
    const matchedLineNumbers: number[] = [];
    for (let i = 0; i < totalLines; i++) {
      if (lines[i]!.toLowerCase().includes(needle)) {
        matchedLineNumbers.push(i + 1);
      }
    }

    if (matchedLineNumbers.length === 0) {
      return {
        htmlSlice: '',
        totalLines,
        returnedLines: 0,
        truncated: totalLines > 0,
        matchCount: 0,
      };
    }

    const hunks: Array<{ start: number; end: number }> = [];
    for (const ln of matchedLineNumbers) {
      const start = Math.max(1, ln - contextLines);
      const end = Math.min(totalLines, ln + contextLines);
      const prev = hunks[hunks.length - 1];
      if (prev && start <= prev.end + 1) {
        prev.end = Math.max(prev.end, end);
      } else {
        hunks.push({ start, end });
      }
    }

    let returnedLines = 0;
    const formattedHunks = hunks.map((hunk) => {
      const hunkLines: string[] = [];
      for (let ln = hunk.start; ln <= hunk.end; ln++) {
        hunkLines.push(`${ln}: ${lines[ln - 1]}`);
        returnedLines += 1;
      }
      return hunkLines.join('\n');
    });

    return {
      htmlSlice: formattedHunks.join('\n...\n'),
      totalLines,
      returnedLines,
      truncated: returnedLines < totalLines,
      matchCount: matchedLineNumbers.length,
    };
  }

  const start =
    options.startLine !== undefined ? validateLineBound(options.startLine, 'startLine') : 1;
  const end =
    options.endLine !== undefined ? validateLineBound(options.endLine, 'endLine') : totalLines;

  if (end < start) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `endLine (${end}) must be greater than or equal to startLine (${start})`,
    );
  }
  if (start > totalLines) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `startLine (${start}) exceeds totalLines (${totalLines})`,
    );
  }

  const effectiveEnd = Math.min(end, totalLines);
  const slicedLines: string[] = [];
  for (let ln = start; ln <= effectiveEnd; ln++) {
    slicedLines.push(`${ln}: ${lines[ln - 1]}`);
  }

  const returnedLines = slicedLines.length;
  return {
    htmlSlice: slicedLines.join('\n'),
    totalLines,
    returnedLines,
    truncated: returnedLines < totalLines,
  };
}
