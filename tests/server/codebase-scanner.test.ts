import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodebaseScanError, scanCodebaseDesignSystem } from '../../src/server/codebase-scanner.js';

let tempDir = '';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-scanner-test-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

async function expectScanError(promise: Promise<unknown>, code: CodebaseScanError['code']) {
  try {
    await promise;
    expect.fail(`Expected CodebaseScanError(${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(CodebaseScanError);
    expect((err as CodebaseScanError).code).toBe(code);
  }
}

describe('Static codebase design system scanner (AC-3, AC-4)', () => {
  it('scans DESIGN.md, CSS :root / @theme, *tokens.json, and package.json deps while skipping ignored dirs and JS configs', async () => {
    const repo = join(tempDir, 'sample-repo');
    mkdirSync(join(repo, 'src', 'styles'), { recursive: true });
    mkdirSync(join(repo, 'node_modules', 'fake-pkg'), { recursive: true });
    mkdirSync(join(repo, 'dist'), { recursive: true });
    mkdirSync(join(repo, '.git'), { recursive: true });

    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify({
        name: 'sample-repo',
        dependencies: {
          react: '^19.0.0',
          'lucide-react': '^1.0.0',
          '@fontsource/plus-jakarta-sans': '^5.0.0',
        },
        devDependencies: {
          tailwindcss: '^4.0.0',
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(repo, 'DESIGN.md'),
      '# Sample Repo System\n\n## Palette\n- Surface `#f8fafc`\n- Brand `#0f766e`',
      'utf8',
    );
    writeFileSync(
      join(repo, 'src', 'styles', 'theme.css'),
      '@import "tailwindcss";\n@theme {\n  --color-brand: #0f766e;\n  --radius-card: 12px;\n}\n:root {\n  --surface-canvas: #f8fafc;\n}',
      'utf8',
    );
    writeFileSync(
      join(repo, 'src', 'styles', 'design-tokens.json'),
      JSON.stringify({ ink: { primary: { $value: '#0f172a', $type: 'color' } } }),
      'utf8',
    );
    // Executable JS config must NEVER be executed or imported
    writeFileSync(
      join(repo, 'tailwind.config.js'),
      'throw new Error("MUST_NOT_EXECUTE_JS"); export default {};',
      'utf8',
    );
    // Ignored directories must be skipped
    writeFileSync(
      join(repo, 'node_modules', 'fake-pkg', 'tokens.css'),
      ':root { --should-be-ignored: #ff00ff; }',
      'utf8',
    );
    writeFileSync(join(repo, 'dist', 'bundle.css'), ':root { --dist-ignored: #ff0000; }', 'utf8');

    const scan = await scanCodebaseDesignSystem(repo);
    expect(scan.rootPath).toBe(repo);
    expect(scan.scannedFiles).toContain('DESIGN.md');
    expect(scan.scannedFiles).toContain('package.json');
    expect(scan.scannedFiles.some((f) => f.endsWith('theme.css'))).toBe(true);
    expect(scan.scannedFiles.some((f) => f.endsWith('design-tokens.json'))).toBe(true);
    expect(scan.scannedFiles.some((f) => f.includes('node_modules') || f.includes('dist'))).toBe(
      false,
    );

    expect(scan.detectedStack).toEqual(
      expect.arrayContaining(['react', 'tailwindcss', 'lucide-react']),
    );
    expect(scan.designMd).toContain('# Sample Repo System');
    expect(scan.tokensCss).toContain('--color-brand: #0f766e;');
    expect(scan.tokensCss).toContain('--surface-canvas: #f8fafc;');
    expect(scan.tokensCss).toContain('--ink-primary: #0f172a;');
    expect(scan.tokensCss).not.toContain('--should-be-ignored');
    expect(scan.tokensCss).not.toContain('--dist-ignored');
    expect(scan.tokenCount).toBeGreaterThanOrEqual(4);
  });

  it('rejects invalid paths, missing/non-directory paths, unreadable paths, and signal-empty folders (AC-4)', async () => {
    await expectScanError(scanCodebaseDesignSystem('   '), 'INVALID_PATH');
    await expectScanError(
      scanCodebaseDesignSystem(join(tempDir, 'does-not-exist')),
      'PATH_NOT_FOUND',
    );

    const regularFile = join(tempDir, 'file.txt');
    writeFileSync(regularFile, 'hello', 'utf8');
    await expectScanError(scanCodebaseDesignSystem(regularFile), 'NOT_DIRECTORY');

    const emptyDir = join(tempDir, 'empty-dir');
    mkdirSync(emptyDir, { recursive: true });
    await expectScanError(scanCodebaseDesignSystem(emptyDir), 'NO_DESIGN_SIGNALS');

    const barePkgDir = join(tempDir, 'bare-pkg');
    mkdirSync(barePkgDir, { recursive: true });
    writeFileSync(
      join(barePkgDir, 'package.json'),
      JSON.stringify({ name: 'cli-tool', dependencies: { commander: '^12.0.0' } }),
      'utf8',
    );
    await expectScanError(scanCodebaseDesignSystem(barePkgDir), 'NO_DESIGN_SIGNALS');

    // Unreadable directory check (skip if running as root)
    if (process.getuid && process.getuid() !== 0) {
      const lockedDir = join(tempDir, 'locked-dir');
      mkdirSync(lockedDir, { recursive: true });
      chmodSync(lockedDir, 0o000);
      try {
        await expectScanError(scanCodebaseDesignSystem(lockedDir), 'PATH_UNREADABLE');
      } finally {
        chmodSync(lockedDir, 0o755);
      }
    }
  });

  it('ignores lowercase docs/design.md while recognizing exact uppercase docs/DESIGN.md (AC-6)', async () => {
    const archRepo = join(tempDir, 'arch-only-repo');
    mkdirSync(join(archRepo, 'docs'), { recursive: true });
    writeFileSync(
      join(archRepo, 'docs', 'design.md'),
      '# System Architecture\n\n## Components\n- API server\n- SQLite store',
      'utf8',
    );
    await expectScanError(scanCodebaseDesignSystem(archRepo), 'NO_DESIGN_SIGNALS');

    const rootLowerRepo = join(tempDir, 'root-lower-repo');
    mkdirSync(rootLowerRepo, { recursive: true });
    writeFileSync(join(rootLowerRepo, 'design.md'), '# Lowercase architecture doc', 'utf8');
    await expectScanError(scanCodebaseDesignSystem(rootLowerRepo), 'NO_DESIGN_SIGNALS');

    const upperDocsRepo = join(tempDir, 'upper-docs-repo');
    mkdirSync(join(upperDocsRepo, 'docs'), { recursive: true });
    writeFileSync(
      join(upperDocsRepo, 'docs', 'DESIGN.md'),
      '# Visual System\n\n## Palette\n- Canvas `#0f172a`',
      'utf8',
    );
    const scan = await scanCodebaseDesignSystem(upperDocsRepo);
    expect(scan.scannedFiles).toContain('docs/DESIGN.md');
    expect(scan.designMd).toContain('# Visual System');
  });
});
