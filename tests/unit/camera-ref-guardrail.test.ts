import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const CLIENT_SRC_DIR = join(REPO_ROOT, 'src', 'client');
const ALLOWED_REL_PATH = 'src/client/hooks/useCamera.ts';

const HINT_MESSAGE =
  'Call `applyCameraToDom(next)` or `commitCamera(next)` from `src/client/hooks/useCamera.ts` instead of assigning `cameraRef.current` directly. Assigning `cameraRef.current` outside `applyCameraToDom` causes snap-back flicker during mid-gesture React updates.';

interface CameraRefViolation {
  file: string;
  line: number;
  snippet: string;
}

function isCameraRefCurrentAccess(expr: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(expr) &&
    expr.name.text === 'current' &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'cameraRef'
  );
}

function isInsideApplyCameraToDom(node: ts.Node): boolean {
  let curr: ts.Node | undefined = node.parent;
  while (curr) {
    if (
      ts.isVariableDeclaration(curr) &&
      ts.isIdentifier(curr.name) &&
      curr.name.text === 'applyCameraToDom'
    ) {
      return true;
    }
    if (ts.isFunctionDeclaration(curr) && curr.name?.text === 'applyCameraToDom') {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

function findCameraRefMutationViolations(
  source: string,
  fileLabel: string,
  allowInsideApplyCameraToDom: boolean,
): CameraRefViolation[] {
  const scriptKind = fileLabel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileLabel,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const violations: CameraRefViolation[] = [];
  const lines = source.split('\n');

  const visit = (node: ts.Node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (isCameraRefCurrentAccess(node.left) ||
        (ts.isPropertyAccessExpression(node.left) &&
          isCameraRefCurrentAccess(node.left.expression)))
    ) {
      if (!allowInsideApplyCameraToDom || !isInsideApplyCameraToDom(node)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        violations.push({
          file: fileLabel,
          line: line + 1,
          snippet: (lines[line] ?? '').trim(),
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

function formatViolationError(violations: CameraRefViolation[]): string {
  const details = violations.map((v) => `  - ${v.file}:${v.line}: ${v.snippet}`).join('\n');
  return `Forbidden direct mutation of cameraRef.current:\n${details}\n\nHint: ${HINT_MESSAGE}`;
}

function collectClientFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectClientFiles(fullPath));
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('cameraRef.current single-writer guardrail', () => {
  it('flags direct cameraRef.current mutations outside applyCameraToDom', () => {
    const badFixture = [
      'function App() {',
      '  cameraRef.current = camera;',
      '  cameraRef.current.zoom = 1;',
      '}',
    ].join('\n');

    const violations = findCameraRefMutationViolations(badFixture, 'src/client/App.tsx', false);
    expect(violations).toHaveLength(2);
    expect(violations.map((v) => v.line)).toEqual([2, 3]);
    expect(formatViolationError(violations)).toContain('applyCameraToDom');
  });

  it('allows cameraRef.current assignment strictly inside applyCameraToDom in useCamera.ts', () => {
    const okFixture = [
      'const applyCameraToDom = useCallback((next: CameraState) => {',
      '  cameraRef.current = next;',
      '}, []);',
      'const readZoom = () => cameraRef.current.zoom;',
    ].join('\n');

    expect(findCameraRefMutationViolations(okFixture, ALLOWED_REL_PATH, true)).toEqual([]);
  });

  it('passes across all src/client/**/*.{ts,tsx} files', () => {
    const files = collectClientFiles(CLIENT_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    const violations: CameraRefViolation[] = [];
    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      const relPath = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
      violations.push(
        ...findCameraRefMutationViolations(source, relPath, relPath === ALLOWED_REL_PATH),
      );
    }

    if (violations.length > 0) {
      throw new Error(formatViolationError(violations));
    }
  });
});
