import { type Dirent, promises as fsPromises, type Stats } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { serializeRootTokensCss } from '../shared/css-tokens.js';
import { parseDesignTokens } from '../shared/token-importer.js';
import type { CodebaseScanResult } from '../shared/types.js';
import { readValidatedUtf8TextFile } from './design-md-file.js';

export type CodebaseScanErrorCode =
  | 'INVALID_PATH'
  | 'PATH_NOT_FOUND'
  | 'PATH_UNREADABLE'
  | 'NOT_DIRECTORY'
  | 'NO_DESIGN_SIGNALS';

const ERROR_STATUS: Record<CodebaseScanErrorCode, number> = {
  INVALID_PATH: 400,
  PATH_NOT_FOUND: 422,
  PATH_UNREADABLE: 422,
  NOT_DIRECTORY: 422,
  NO_DESIGN_SIGNALS: 422,
};

export class CodebaseScanError extends Error {
  readonly code: CodebaseScanErrorCode;
  readonly status: number;

  constructor(code: CodebaseScanErrorCode, message: string) {
    super(message);
    this.name = 'CodebaseScanError';
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

const MAX_SCAN_DEPTH = 5;
const MAX_SCAN_ENTRIES = 500;
const MAX_CANDIDATE_FILES = 20;
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const TOKEN_JSON_RE = /(?:^|[._-])tokens?\.json$/i;

const UI_DEP_EXACT = new Set([
  'tailwindcss',
  'lucide-react',
  'lucide',
  'react',
  'react-dom',
  'next',
  'vue',
  'nuxt',
  'svelte',
  'solid-js',
  'shadcn',
  'shadcn-ui',
  'class-variance-authority',
  'clsx',
  'tailwind-merge',
  'styled-components',
  'sass',
  'postcss',
  'framer-motion',
  'motion',
  'daisyui',
  'unocss',
]);

const UI_DEP_PREFIXES = [
  '@tailwindcss/',
  '@radix-ui/',
  '@fontsource/',
  '@fontsource-variable/',
  '@mui/',
  '@chakra-ui/',
  '@mantine/',
  '@emotion/',
  '@headlessui/',
  '@ariakit/',
];

function isRecognizedUiDep(name: string): boolean {
  const lower = name.toLowerCase();
  return UI_DEP_EXACT.has(lower) || UI_DEP_PREFIXES.some((p) => lower.startsWith(p));
}

function isCandidateDesignFile(
  relPath: string,
): 'design-md' | 'package-json' | 'css' | 'tokens-json' | null {
  const normalized = relPath.replace(/\\/g, '/');
  if (normalized === 'DESIGN.md' || normalized === 'docs/DESIGN.md') {
    return 'design-md';
  }
  const lower = normalized.toLowerCase();
  if (normalized === 'package.json') {
    return 'package-json';
  }
  if (lower.endsWith('.css')) {
    return 'css';
  }
  const file = basename(normalized);
  if (TOKEN_JSON_RE.test(file)) {
    return 'tokens-json';
  }
  return null;
}

/**
 * Safely scans a local codebase directory (read-only, zero JS/TS execution) for DESIGN.md,
 * CSS :root / Tailwind @theme variables, *tokens.json, and UI/styling/font stack dependencies (AC-3, AC-4).
 */
export async function scanCodebaseDesignSystem(rootPath: string): Promise<CodebaseScanResult> {
  if (typeof rootPath !== 'string' || rootPath.trim().length === 0) {
    throw new CodebaseScanError('INVALID_PATH', 'rootPath must be a non-empty directory path');
  }
  const resolvedRoot = resolve(rootPath.trim());

  let rootStat: Stats;
  try {
    rootStat = await fsPromises.stat(resolvedRoot);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new CodebaseScanError('PATH_NOT_FOUND', `Directory not found: ${resolvedRoot}`);
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw new CodebaseScanError('PATH_UNREADABLE', `Directory is not readable: ${resolvedRoot}`);
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new CodebaseScanError(
      'PATH_UNREADABLE',
      `Cannot inspect directory (${resolvedRoot}): ${detail}`,
    );
  }

  if (!rootStat.isDirectory()) {
    throw new CodebaseScanError('NOT_DIRECTORY', `Path is not a directory: ${resolvedRoot}`);
  }

  try {
    await fsPromises.readdir(resolvedRoot);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new CodebaseScanError(
      'PATH_UNREADABLE',
      `Directory is not readable (${resolvedRoot}): ${detail}`,
    );
  }

  const warnings: string[] = [];
  const candidates: Array<{
    absPath: string;
    relPath: string;
    kind: 'design-md' | 'package-json' | 'css' | 'tokens-json';
  }> = [];

  const queue: Array<{ dir: string; depth: number }> = [{ dir: resolvedRoot, depth: 0 }];
  let visitedEntries = 0;

  while (
    queue.length > 0 &&
    visitedEntries < MAX_SCAN_ENTRIES &&
    candidates.length < MAX_CANDIDATE_FILES
  ) {
    const current = queue.shift()!;
    let entries: Dirent[];
    try {
      entries = await fsPromises.readdir(current.dir, { withFileTypes: true });
    } catch (err) {
      const rel = relative(resolvedRoot, current.dir) || '.';
      warnings.push(
        `Skipped unreadable directory ${rel}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (visitedEntries >= MAX_SCAN_ENTRIES || candidates.length >= MAX_CANDIDATE_FILES) {
        break;
      }
      visitedEntries += 1;
      const absPath = join(current.dir, entry.name);
      const relPath = relative(resolvedRoot, absPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) {
          continue;
        }
        if (current.depth + 1 <= MAX_SCAN_DEPTH) {
          queue.push({ dir: absPath, depth: current.depth + 1 });
        }
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const kind = isCandidateDesignFile(relPath);
      if (kind) {
        candidates.push({ absPath, relPath, kind });
      }
    }
  }

  const scannedFiles: string[] = [];
  const detectedStack: string[] = [];
  const mergedTokens: Record<string, string> = {};
  let discoveredDesignMd = '';

  for (const candidate of candidates) {
    let text: string;
    try {
      text = await readValidatedUtf8TextFile(candidate.absPath, candidate.relPath);
    } catch (err) {
      warnings.push(
        `Skipped ${candidate.relPath}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    if (candidate.kind === 'design-md') {
      if (text.trim().length > 0 && !discoveredDesignMd) {
        discoveredDesignMd = text.trim();
        scannedFiles.push(candidate.relPath);
      }
      continue;
    }

    if (candidate.kind === 'package-json') {
      try {
        const pkg = JSON.parse(text) as {
          dependencies?: Record<string, unknown>;
          devDependencies?: Record<string, unknown>;
          peerDependencies?: Record<string, unknown>;
        };
        const depNames = new Set([
          ...Object.keys(pkg.dependencies ?? {}),
          ...Object.keys(pkg.devDependencies ?? {}),
          ...Object.keys(pkg.peerDependencies ?? {}),
        ]);
        const matched = Array.from(depNames).filter(isRecognizedUiDep).sort();
        if (matched.length > 0) {
          for (const dep of matched) {
            if (!detectedStack.includes(dep)) {
              detectedStack.push(dep);
            }
          }
          scannedFiles.push(candidate.relPath);
        }
      } catch (err) {
        warnings.push(
          `Skipped ${candidate.relPath}: invalid JSON (${err instanceof Error ? err.message : String(err)})`,
        );
      }
      continue;
    }

    if (candidate.kind === 'css') {
      if (!/:root\b|@theme\b/i.test(text)) {
        continue;
      }
      try {
        const parsed = parseDesignTokens(text, 'auto');
        Object.assign(mergedTokens, parsed);
        scannedFiles.push(candidate.relPath);
      } catch (err) {
        warnings.push(
          `Skipped ${candidate.relPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      continue;
    }

    if (candidate.kind === 'tokens-json') {
      try {
        const parsed = parseDesignTokens(text, 'json');
        Object.assign(mergedTokens, parsed);
        scannedFiles.push(candidate.relPath);
      } catch (err) {
        warnings.push(
          `Skipped ${candidate.relPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  const tokenCount = Object.keys(mergedTokens).length;
  const tokensCss = serializeRootTokensCss(mergedTokens);

  if (!discoveredDesignMd && tokenCount === 0 && detectedStack.length === 0) {
    throw new CodebaseScanError(
      'NO_DESIGN_SIGNALS',
      `No DESIGN.md, CSS/:root/@theme tokens, *tokens.json, or recognized UI/styling dependencies found in ${resolvedRoot}`,
    );
  }

  let designMd = discoveredDesignMd;
  if (!designMd) {
    const sections = [`# Codebase Design System (${basename(resolvedRoot) || resolvedRoot})`];
    if (detectedStack.length > 0) {
      sections.push(`## Detected Stack\n${detectedStack.map((d) => `- \`${d}\``).join('\n')}`);
    }
    if (tokenCount > 0) {
      const sampleKeys = Object.keys(mergedTokens)
        .slice(0, 12)
        .map((k) => `- \`${k}\`: \`${mergedTokens[k]}\``);
      sections.push(`## Extracted Tokens (${tokenCount})\n${sampleKeys.join('\n')}`);
    }
    if (scannedFiles.length > 0) {
      sections.push(`## Source Files\n${scannedFiles.map((f) => `- \`${f}\``).join('\n')}`);
    }
    designMd = sections.join('\n\n');
  }

  return {
    rootPath: resolvedRoot,
    scannedFiles,
    detectedStack,
    designMd,
    tokensCss,
    tokenCount,
    warnings,
  };
}
