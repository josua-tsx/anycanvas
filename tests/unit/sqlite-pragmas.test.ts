import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';

function readPragma(db: DatabaseSync, name: string): string | number {
  const row = db.prepare(`PRAGMA ${name};`).get() as Record<string, string | number> | undefined;
  if (!row) {
    throw new Error(`PRAGMA ${name} returned no row`);
  }
  const value = Object.values(row)[0];
  if (value === undefined) {
    throw new Error(`PRAGMA ${name} returned empty row`);
  }
  return value;
}

function expectPerformancePragmas(
  db: DatabaseSync,
  expectedJournalMode: 'wal' | 'memory',
  options?: { checkMmap?: boolean },
): void {
  expect(String(readPragma(db, 'journal_mode')).toLowerCase()).toBe(expectedJournalMode);
  expect(Number(readPragma(db, 'busy_timeout'))).toBe(5000);
  expect(Number(readPragma(db, 'foreign_keys'))).toBe(1);
  // SQLite reports synchronous=NORMAL as 1
  expect(Number(readPragma(db, 'synchronous'))).toBe(1);
  expect(Number(readPragma(db, 'cache_size'))).toBe(-32000);
  // SQLite reports temp_store=MEMORY as 2
  expect(Number(readPragma(db, 'temp_store'))).toBe(2);
  if (options?.checkMmap ?? true) {
    expect(Number(readPragma(db, 'mmap_size'))).toBe(134217728);
  }
}

describe('SQLite performance PRAGMAs (AC-1)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('applies WAL and performance PRAGMAs on file-backed SqliteCanvasStore and SqliteAuthStore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-sqlite-pragmas-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');

    const canvasStore = new SqliteCanvasStore(dbPath);
    const authStore = new SqliteAuthStore(dbPath);
    try {
      expectPerformancePragmas(canvasStore.getDatabase(), 'wal');
      expectPerformancePragmas(authStore.getDatabase(), 'wal');
    } finally {
      authStore.close();
      canvasStore.close();
    }
  });

  it('applies performance PRAGMAs without erroring on :memory: SqliteCanvasStore and SqliteAuthStore', () => {
    const canvasStore = new SqliteCanvasStore(':memory:');
    const authStore = new SqliteAuthStore(':memory:');
    try {
      expectPerformancePragmas(canvasStore.getDatabase(), 'memory', { checkMmap: false });
      expectPerformancePragmas(authStore.getDatabase(), 'memory', { checkMmap: false });
    } finally {
      authStore.close();
      canvasStore.close();
    }
  });
});
