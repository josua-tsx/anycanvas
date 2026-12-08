import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import {
  MAX_TWEAK_CONTROLS_PER_ARTBOARD,
  type StoreChangeEvent,
  StoreError,
  type TweakControl,
} from '../../src/shared/types.js';

let tempDir = '';
let dbPath = '';
let store: SqliteCanvasStore;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-store-'));
  dbPath = join(tempDir, 'canvas.db');
  store = new SqliteCanvasStore(dbPath);
});

afterEach(() => {
  store.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function expectStoreError(
  promise: Promise<unknown>,
  code: StoreError['code'],
): Promise<void> {
  try {
    await promise;
    expect.fail(`Expected StoreError(${code}) but promise resolved`);
  } catch (err) {
    expect(err).toBeInstanceOf(StoreError);
    expect((err as StoreError).code).toBe(code);
  }
}

describe('SqliteCanvasStore tweakControls and v3.1 migration', () => {
  it('persists tweakControls CRUD, preserves on omit, clears on null/[], skips version on tweak-only update, and respects idempotencyKey', async () => {
    const board = await store.createBoard({ name: 'Tweak Controls Board' });

    const defaultArt = await store.createArtboard({
      boardId: board.id,
      title: 'Default',
      html: '<main>Default</main>',
    });
    expect(defaultArt.tweakControls).toEqual([]);

    const controls: TweakControl[] = [
      {
        id: 'gap',
        label: 'Section Gap',
        group: 'Layout',
        kind: 'slider',
        target: { type: 'css-var', name: '--section-gap' },
        min: 8,
        max: 64,
        step: 4,
        unit: 'px',
        value: '24px',
        defaultValue: '24px',
      },
      {
        id: 'scale',
        label: 'Opacity Scale',
        kind: 'slider',
        target: { type: 'css-var', name: '--opacity-scale' },
        min: 0.2,
        max: 1,
        step: 0.1,
        value: '0.8',
        defaultValue: '1',
      },
      {
        id: 'accent',
        label: 'Accent Color',
        group: 'Theme',
        kind: 'color',
        target: { type: 'css-var', name: '--accent' },
        value: '#2563eb',
        defaultValue: '#1d4ed8',
      },
      {
        id: 'density',
        label: 'Density',
        group: 'Layout',
        kind: 'select',
        target: { type: 'data-attr', name: 'data-density' },
        options: [
          { label: 'Compact', value: 'compact' },
          { label: 'Comfortable', value: 'comfortable' },
        ],
        value: 'compact',
        defaultValue: 'comfortable',
      },
      {
        id: 'dark-mode',
        label: 'Dark Mode',
        kind: 'toggle',
        target: { type: 'data-attr', name: 'data-theme' },
        onValue: 'dark',
        offValue: 'light',
        value: 'dark',
        defaultValue: 'light',
      },
    ];

    const created = await store.createArtboard({
      boardId: board.id,
      idempotencyKey: 'idem-tweak-1',
      title: 'Tweakable',
      html: '<main>Tweakable</main>',
      tweakControls: controls,
    });
    expect(created.tweakControls).toEqual(controls);

    const fetched = await store.getArtboard(created.id);
    expect(fetched?.tweakControls).toEqual(controls);
    const listed = await store.listArtboards(board.id);
    expect(listed.find((a) => a.id === created.id)?.tweakControls).toEqual(controls);

    // Idempotent create returns existing artboard unchanged without overwriting tweakControls
    const idempotentRetry = await store.createArtboard({
      boardId: board.id,
      idempotencyKey: 'idem-tweak-1',
      title: 'Changed Title',
      html: '<main>Changed</main>',
      tweakControls: [],
    });
    expect(idempotentRetry.id).toBe(created.id);
    expect(idempotentRetry.tweakControls).toEqual(controls);

    // Omitting tweakControls on updateArtboard preserves existing controls
    const renamed = await store.updateArtboard(created.id, { title: 'Tweakable Renamed' });
    expect(renamed.tweakControls).toEqual(controls);
    expect(renamed.currentVersionId).toBe(created.currentVersionId);

    // Updating tweakControls + tokensCss without html does NOT append an ArtboardVersion and emits post-commit event
    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((evt) => events.push(evt));
    const updatedControls: TweakControl[] = [controls[0]!, controls[3]!];
    const tweakSaved = await store.updateArtboard(created.id, {
      tokensCss: ':root { --section-gap: 32px; }',
      tweakControls: updatedControls,
    });
    expect(tweakSaved.tweakControls).toEqual(updatedControls);
    expect(tweakSaved.tokensCss).toBe(':root { --section-gap: 32px; }');
    expect(tweakSaved.currentVersionId).toBe(created.currentVersionId);
    expect(await store.listArtboardVersions(created.id)).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('artboard:changed');
    expect(events[0]?.entityId).toBe(created.id);
    unsub();

    // Clearing with [] and null both result in []
    const clearedEmpty = await store.updateArtboard(created.id, { tweakControls: [] });
    expect(clearedEmpty.tweakControls).toEqual([]);

    await store.updateArtboard(created.id, { tweakControls: updatedControls });
    const clearedNull = await store.updateArtboard(created.id, { tweakControls: null });
    expect(clearedNull.tweakControls).toEqual([]);

    // Padded css-var select and toggle values normalize cleanly
    const paddedCssVarSaved = await store.updateArtboard(created.id, {
      tweakControls: [
        {
          id: 'sel-pad',
          label: 'Radius',
          kind: 'select',
          target: { type: 'css-var', name: '--radius' },
          options: [
            { label: 'Small', value: ' 12px ' },
            { label: 'Large', value: '24px' },
          ],
          value: ' 12px ',
          defaultValue: ' 12px ',
        },
        {
          id: 'tog-pad',
          label: 'Border',
          kind: 'toggle',
          target: { type: 'css-var', name: '--border-w' },
          onValue: ' 2px ',
          offValue: '0px',
          value: ' 2px ',
          defaultValue: ' 2px ',
        },
      ],
    });
    expect(paddedCssVarSaved.tweakControls[0]?.value).toBe('12px');
    expect(paddedCssVarSaved.tweakControls[0]?.defaultValue).toBe('12px');
    expect(paddedCssVarSaved.tweakControls[1]?.value).toBe('2px');
    expect(paddedCssVarSaved.tweakControls[1]?.defaultValue).toBe('2px');
  });

  it('validates tweakControls constraints atomically without mutating state or emitting events', async () => {
    const board = await store.createBoard({ name: 'Tweak Validation Board' });
    const initialControl: TweakControl = {
      id: 'c1',
      label: 'Accent',
      kind: 'color',
      target: { type: 'css-var', name: '--accent' },
      value: '#111111',
      defaultValue: '#111111',
    };
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Validated',
      html: '<main>Validated</main>',
      tweakControls: [initialControl],
    });

    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((evt) => events.push(evt));

    // Max 24 accepted
    const maxValid: TweakControl[] = Array.from(
      { length: MAX_TWEAK_CONTROLS_PER_ARTBOARD },
      (_, idx) => ({
        id: `ctrl-${idx}`,
        label: `Control ${idx}`,
        kind: 'color' as const,
        target: { type: 'css-var' as const, name: `--token-${idx}` },
        value: '#000000',
        defaultValue: '#000000',
      }),
    );
    const saved24 = await store.updateArtboard(artboard.id, { tweakControls: maxValid });
    expect(saved24.tweakControls).toHaveLength(MAX_TWEAK_CONTROLS_PER_ARTBOARD);
    events.length = 0;

    const invalidPayloads: unknown[] = [
      // Non-array
      'not-an-array',
      // > 24 controls
      [
        ...maxValid,
        {
          id: 'ctrl-24',
          label: 'Control 24',
          kind: 'color',
          target: { type: 'css-var', name: '--token-24' },
          value: '#000000',
          defaultValue: '#000000',
        },
      ],
      // Empty id / label
      [{ ...initialControl, id: '   ' }],
      [{ ...initialControl, label: '' }],
      // Duplicate id
      [initialControl, { ...initialControl, target: { type: 'css-var', name: '--other' } }],
      // Duplicate (target.type, target.name)
      [initialControl, { ...initialControl, id: 'c2', label: 'Other' }],
      [
        {
          id: 'd1',
          label: 'D1',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-mode' },
          onValue: 'a',
          offValue: 'b',
          value: 'a',
          defaultValue: 'b',
        },
        {
          id: 'd2',
          label: 'D2',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-mode' },
          onValue: 'a',
          offValue: 'b',
          value: 'a',
          defaultValue: 'b',
        },
      ],
      // Invalid css-var target names
      [{ ...initialControl, target: { type: 'css-var', name: 'accent' } }],
      [{ ...initialControl, target: { type: 'css-var', name: '--bad space' } }],
      // Invalid & reserved data-attr target names
      [
        {
          id: 't1',
          label: 'T1',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'density' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      [
        {
          id: 't2',
          label: 'T2',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-BadCase' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      [
        {
          id: 't3',
          label: 'T3',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-open-canvas-layer' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      [
        {
          id: 't4',
          label: 'T4',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-open-canvas-id' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      // Forbidden css-var value characters (;, {, }, \r, \n)
      [{ ...initialControl, value: '#fff; color: red' }],
      [{ ...initialControl, defaultValue: '#fff{}' }],
      [
        {
          id: 'sel-bad',
          label: 'Sel',
          kind: 'select',
          target: { type: 'css-var', name: '--font' },
          options: [
            { label: 'A', value: 'a\nb' },
            { label: 'B', value: 'b' },
          ],
          value: 'a\nb',
          defaultValue: 'b',
        },
      ],
      [
        {
          id: 'tog-bad',
          label: 'Tog',
          kind: 'toggle',
          target: { type: 'css-var', name: '--pad' },
          onValue: '10px\r',
          offValue: '20px',
          value: '20px',
          defaultValue: '20px',
        },
      ],
      // Invalid slider cases
      [
        {
          id: 's1',
          label: 'S1',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 10,
          max: 10,
          step: 1,
          value: '10px',
          defaultValue: '10px',
          unit: 'px',
        },
      ],
      [
        {
          id: 's2',
          label: 'S2',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 0,
          value: '5px',
          defaultValue: '5px',
          unit: 'px',
        },
      ],
      [
        {
          id: 's3',
          label: 'S3',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px;',
          value: '5px;',
          defaultValue: '5px;',
        },
      ],
      [
        {
          id: 's4',
          label: 'S4',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: '123',
          value: '5123',
          defaultValue: '5123',
        },
      ],
      [
        {
          id: 's5',
          label: 'S5',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'toolongunit',
          value: '5toolongunit',
          defaultValue: '5toolongunit',
        },
      ],
      [
        {
          id: 's6',
          label: 'S6',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px',
          value: '12px',
          defaultValue: '5px',
        },
      ],
      [
        {
          id: 's7',
          label: 'S7',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px',
          value: '5rem',
          defaultValue: '5px',
        },
      ],
      [
        {
          id: 's8',
          label: 'S8',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: Number.NaN,
          max: 10,
          step: 1,
          value: '5',
          defaultValue: '5',
        },
      ],
      [
        {
          id: 's9',
          label: 'S9',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px',
          value: '1.px',
          defaultValue: '1px',
        },
      ],
      // Invalid color
      [{ ...initialControl, value: '   ' }],
      // Invalid select
      [
        {
          id: 'sel1',
          label: 'Sel1',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-v' },
          options: [{ label: 'Only', value: 'only' }],
          value: 'only',
          defaultValue: 'only',
        },
      ],
      [
        {
          id: 'sel2',
          label: 'Sel2',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-v' },
          options: [
            { label: 'A1', value: 'dup' },
            { label: 'A2', value: 'dup' },
          ],
          value: 'dup',
          defaultValue: 'dup',
        },
      ],
      [
        {
          id: 'sel3',
          label: 'Sel3',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-v' },
          options: [
            { label: 'A', value: 'a' },
            { label: 'B', value: 'b' },
          ],
          value: 'c',
          defaultValue: 'a',
        },
      ],
      // Invalid toggle
      [
        {
          id: 'tog1',
          label: 'Tog1',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-flag' },
          onValue: 'same',
          offValue: 'same',
          value: 'same',
          defaultValue: 'same',
        },
      ],
      [
        {
          id: 'tog2',
          label: 'Tog2',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-flag' },
          onValue: 'on',
          offValue: 'off',
          value: 'other',
          defaultValue: 'off',
        },
      ],
    ];

    for (const payload of invalidPayloads) {
      await expectStoreError(
        store.updateArtboard(artboard.id, { tweakControls: payload as never }),
        'VALIDATION_ERROR',
      );
    }

    // Stored state remained untouched and zero events emitted
    expect(events).toHaveLength(0);
    const untouched = await store.getArtboard(artboard.id);
    expect(untouched?.tweakControls).toEqual(maxValid);
    unsub();
  });

  it('migrates pre-v3.1 SQLite database missing artboards.tweak_controls_json idempotently', async () => {
    const preV31Path = join(tempDir, 'pre-v31.db');
    const rawDb = new DatabaseSync(preV31Path);
    rawDb.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        decided_artboard_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE artboards (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        idempotency_key TEXT,
        title TEXT NOT NULL,
        html TEXT NOT NULL,
        tokens_css TEXT,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        viewport_preset TEXT NOT NULL,
        source_json TEXT NOT NULL,
        current_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(board_id, idempotency_key)
      );
      CREATE TABLE artboard_versions (
        id TEXT PRIMARY KEY,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        html TEXT NOT NULL,
        note TEXT,
        source_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(artboard_id, version_number)
      );
      CREATE TABLE comments (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        selector TEXT NOT NULL,
        element_snippet TEXT NOT NULL,
        x_pct REAL NOT NULL,
        y_pct REAL NOT NULL,
        tag TEXT,
        w_pct REAL,
        h_pct REAL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE TABLE board_briefs (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        intent TEXT NOT NULL,
        fidelity TEXT NOT NULL,
        prompt TEXT NOT NULL,
        target_artboard_ids TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        completed_at TEXT
      );
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, decided_artboard_id, created_at, updated_at)
      VALUES ('b1', 'Legacy V3 Board', '# DS', NULL, ':root{}', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO artboards (id, board_id, idempotency_key, title, html, tokens_css, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
      VALUES ('a1', 'b1', 'k1', 'Legacy Screen', '<main>Old</main>', NULL, 0, 0, 1280, 800, 'desktop', '{}', 'v1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
      VALUES ('v1', 'a1', 1, '<main>Old</main>', 'init', '{}', '2026-01-01T00:00:00Z');
      INSERT INTO comments (id, board_id, artboard_id, selector, element_snippet, x_pct, y_pct, tag, w_pct, h_pct, body, status, created_at, resolved_at)
      VALUES ('c1', 'b1', 'a1', 'main', 'Old', 10, 20, 'copy', NULL, NULL, 'Keep me', 'open', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO board_briefs (id, board_id, intent, fidelity, prompt, target_artboard_ids, status, created_at, completed_at)
      VALUES ('br1', 'b1', 'polish', 'high-fi', 'Polish copy', '["a1"]', 'pending', '2026-01-01T00:00:00Z', NULL);
    `);
    rawDb.close();

    const migrated = new SqliteCanvasStore(preV31Path);
    try {
      expect(await migrated.getBoard('b1')).not.toBeNull();
      const legacyArt = await migrated.getArtboard('a1');
      expect(legacyArt?.tweakControls).toEqual([]);
      expect(await migrated.listArtboardVersions('a1')).toHaveLength(1);
      expect(await migrated.listComments('b1')).toHaveLength(1);
      expect(await migrated.listBoardBriefs('b1')).toHaveLength(1);

      const control: TweakControl = {
        id: 'density',
        label: 'Density',
        kind: 'toggle',
        target: { type: 'data-attr', name: 'data-density' },
        onValue: 'compact',
        offValue: 'normal',
        value: 'compact',
        defaultValue: 'normal',
      };
      const updated = await migrated.updateArtboard('a1', { tweakControls: [control] });
      expect(updated.tweakControls).toEqual([control]);
    } finally {
      migrated.close();
    }

    const reopened = new SqliteCanvasStore(preV31Path);
    try {
      const persisted = await reopened.getArtboard('a1');
      expect(persisted?.tweakControls).toHaveLength(1);
      expect(persisted?.tweakControls[0]?.id).toBe('density');
    } finally {
      reopened.close();
    }
  });
});
