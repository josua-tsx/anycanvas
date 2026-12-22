import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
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

// Watermark ceilings after extracting CanvasStage.tsx and useStudioModals.ts.
// Ratchet these downward as additional hooks/components are extracted out of App.tsx.
const MAX_APP_LINES = 1600;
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

  it('requires dynamic cloudCsp and assetBaseUrl on every renderArtboardDocument() call', () => {
    const violations: string[] = [];

    for (const file of collectClientFiles(CLIENT_DIR)) {
      const source = readFileSync(file, 'utf8');
      if (!source.includes('renderArtboardDocument(')) {
        continue;
      }
      const relPath = relative(REPO_ROOT, file).replaceAll('\\', '/');
      const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sourceFile = ts.createSourceFile(
        relPath,
        source,
        ts.ScriptTarget.Latest,
        true,
        scriptKind,
      );

      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'renderArtboardDocument' &&
          node.arguments.length > 0 &&
          ts.isObjectLiteralExpression(node.arguments[0]!)
        ) {
          const arg = node.arguments[0]!;
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          const props = new Map<string, ts.ObjectLiteralElementLike>();
          for (const prop of arg.properties) {
            if (
              (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
              ts.isIdentifier(prop.name)
            ) {
              props.set(prop.name.text, prop);
            }
          }

          const cloudCspProp = props.get('cloudCsp');
          if (!cloudCspProp) {
            violations.push(`${relPath}:${line + 1} omits cloudCsp`);
          } else if (
            ts.isPropertyAssignment(cloudCspProp) &&
            (cloudCspProp.initializer.kind === ts.SyntaxKind.FalseKeyword ||
              cloudCspProp.initializer.kind === ts.SyntaxKind.TrueKeyword)
          ) {
            violations.push(`${relPath}:${line + 1} hardcodes literal cloudCsp`);
          }

          const assetBaseUrlProp = props.get('assetBaseUrl');
          if (!assetBaseUrlProp) {
            violations.push(`${relPath}:${line + 1} omits assetBaseUrl`);
          } else if (
            ts.isPropertyAssignment(assetBaseUrlProp) &&
            (assetBaseUrlProp.initializer.kind === ts.SyntaxKind.NullKeyword ||
              ((ts.isStringLiteral(assetBaseUrlProp.initializer) ||
                ts.isNoSubstitutionTemplateLiteral(assetBaseUrlProp.initializer)) &&
                assetBaseUrlProp.initializer.text === ''))
          ) {
            violations.push(`${relPath}:${line + 1} hardcodes null/empty assetBaseUrl`);
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    expect(
      violations,
      `Pass runtimeConfig.capabilities.cloudCsp and runtimeConfig.assetBaseUrl into renderArtboardDocument(...) so Cloud CSP and asset URLs are never silently bypassed.\nFound:\n  - ${violations.join('\n  - ')}`,
    ).toEqual([]);
  });

  it('forbids raw .postMessage() calls with oc: message types outside iframe-bridge modules', () => {
    const violations: string[] = [];

    for (const file of collectClientFiles(CLIENT_DIR)) {
      const relPath = relative(REPO_ROOT, file).replaceAll('\\', '/');
      if (relPath.startsWith('src/client/lib/iframe-bridge')) {
        continue;
      }
      const source = readFileSync(file, 'utf8');
      if (!source.includes('.postMessage(')) {
        continue;
      }
      const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sourceFile = ts.createSourceFile(
        relPath,
        source,
        ts.ScriptTarget.Latest,
        true,
        scriptKind,
      );

      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'postMessage'
        ) {
          const argText = node.arguments.map((a) => a.getText(sourceFile)).join(' ');
          if (/['"`]oc:/.test(argText)) {
            const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
            violations.push(`${relPath}:${line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    expect(
      violations,
      `Use postToIframe(win, message) from src/client/lib/iframe-bridge.ts instead of raw .postMessage({ type: 'oc:...' }, '*') so host-to-iframe messages stay type-checked.\nFound:\n  - ${violations.join('\n  - ')}`,
    ).toEqual([]);
  });

  it('forbids combining opacity-0 with disabled:opacity-* on the same element', () => {
    const violations: string[] = [];
    const pattern =
      /className\s*=\s*(?:"[^"]*opacity-0[^"]*disabled:opacity-[^"]*"|'[^']*opacity-0[^']*disabled:opacity-[^']*'|`[^`]*opacity-0[^`]*disabled:opacity-[^`]*`|"[^"]*disabled:opacity-[^"]*opacity-0[^"]*"|'[^']*disabled:opacity-[^']*opacity-0[^']*'|`[^`]*disabled:opacity-[^`]*opacity-0[^`]*`)/g;

    for (const file of collectClientFiles(CLIENT_DIR)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(pattern)) {
        const line = source.slice(0, match.index ?? 0).split('\n').length;
        violations.push(`${relative(REPO_ROOT, file)}:${line}`);
      }
    }

    expect(
      violations,
      `Combining opacity-0 with disabled:opacity-* on the same element makes disabled hover-actions permanently visible at rest. Wrap hover actions in an opacity-0 group-hover:opacity-100 container instead.\nFound:\n  - ${violations.join('\n  - ')}`,
    ).toEqual([]);
  });
});
