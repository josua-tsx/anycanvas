import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { StoreError } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

describe('boards.design_skill_id migration (AC-4, AC-9)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('defaults new boards to neutral and migrates legacy DBs without wiping tokens', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'oc-skill-'));
    dirs.push(tempDir);

    const store = new SqliteCanvasStore(join(tempDir, 'fresh.db'));
    try {
      const board = await store.createBoard({
        name: 'Fresh',
        designMd: '# Keep',
        tokensCss: ':root { --brand: #111; }',
      });
      expect(board.designSkillId).toBe('neutral');
      expect(board.tokensCss).toContain('--brand');
      await expect(
        store.updateBoard(board.id, { designSkillId: 'nope' as never }),
      ).rejects.toBeInstanceOf(StoreError);
    } finally {
      store.close();
    }

    const legacyPath = join(tempDir, 'legacy.db');
    const raw = new DatabaseSync(legacyPath);
    raw.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, created_at, updated_at)
      VALUES ('legacy-b1', 'Legacy', '# Legacy DS', NULL, ':root { --keep: 1; }', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    raw.close();

    const migrated = new SqliteCanvasStore(legacyPath);
    try {
      const board = await migrated.getBoard('legacy-b1');
      expect(board?.designSkillId).toBe('neutral');
      expect(board?.designMd).toBe('# Legacy DS');
      expect(board?.tokensCss).toBe(':root { --keep: 1; }');
    } finally {
      migrated.close();
    }
  });
});
