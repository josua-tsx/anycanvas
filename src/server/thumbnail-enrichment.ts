import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { Artboard, Board, BoardFont } from '../shared/types.js';
import type { AssetStore } from './asset-store.js';
import type { CanvasStore } from './store/canvas-store.js';
import { SqliteCanvasStore } from './store/sqlite-canvas-store.js';
import type { ArtboardRow, ArtboardThumbnailRow } from './store/sqlite-schema.js';
import { mapArtboard } from './store/sqlite-schema.js';
import { computeArtboardRenderHash } from './thumbnail-hash.js';
import { resolveCoverArtboard } from './thumbnail-service.js';

function getDb(store: CanvasStore): DatabaseSyncType | null {
  return store instanceof SqliteCanvasStore ? store.getDatabase() : null;
}

function loadThumbnailRowsMap(
  db: DatabaseSyncType,
  artboardIds: readonly string[],
): Map<string, ArtboardThumbnailRow> {
  const map = new Map<string, ArtboardThumbnailRow>();
  if (artboardIds.length === 0) {
    return map;
  }
  const placeholders = artboardIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT * FROM artboard_thumbnails WHERE artboard_id IN (${placeholders})`)
    .all(...artboardIds) as unknown as ArtboardThumbnailRow[];
  for (const row of rows) {
    map.set(row.artboard_id, row);
  }
  return map;
}

export function enrichArtboardsWithThumbnails(
  store: CanvasStore,
  assetStore: AssetStore,
  board: Pick<Board, 'tokensCss'>,
  boardFonts: readonly BoardFont[],
  artboards: Artboard[],
): Artboard[] {
  const db = getDb(store);
  if (!db || artboards.length === 0) {
    return artboards;
  }
  const thumbMap = loadThumbnailRowsMap(
    db,
    artboards.map((a) => a.id),
  );
  const fontKeys = boardFonts.map((f) => f.assetKey);

  return artboards.map((artboard) => {
    const row = thumbMap.get(artboard.id);
    if (!row) {
      return {
        ...artboard,
        thumbnailUrl: null,
        thumbnailRenderHash: null,
        thumbnailStale: true,
      };
    }
    const currentHash = computeArtboardRenderHash({
      html: artboard.html,
      tokensCss: artboard.tokensCss,
      tweakControls: artboard.tweakControls,
      width: artboard.width,
      height: artboard.height,
      boardTokensCss: board.tokensCss,
      boardFontAssetKeys: fontKeys,
    });
    return {
      ...artboard,
      thumbnailUrl: assetStore.getUrl(row.asset_key),
      thumbnailRenderHash: row.render_hash,
      thumbnailStale: row.render_hash !== currentHash,
    };
  });
}

export async function enrichSingleArtboardWithThumbnail(
  store: CanvasStore,
  assetStore: AssetStore,
  artboard: Artboard,
): Promise<Artboard> {
  const [board, boardFonts] = await Promise.all([
    store.getBoard(artboard.boardId),
    store.listBoardFonts(artboard.boardId),
  ]);
  const [enriched] = enrichArtboardsWithThumbnails(
    store,
    assetStore,
    board ?? { tokensCss: '' },
    boardFonts,
    [artboard],
  );
  return enriched ?? artboard;
}

export function enrichBoardsWithThumbnails(
  store: CanvasStore,
  assetStore: AssetStore,
  boards: Board[],
): Board[] {
  const db = getDb(store);
  if (!db || boards.length === 0) {
    return boards;
  }

  const boardIds = boards.map((b) => b.id);
  const placeholders = boardIds.map(() => '?').join(', ');

  const artboardRows = db
    .prepare(
      `SELECT * FROM artboards WHERE board_id IN (${placeholders}) ORDER BY created_at ASC, rowid ASC`,
    )
    .all(...boardIds) as unknown as ArtboardRow[];

  const artboardsByBoard = new Map<string, Artboard[]>();
  for (const row of artboardRows) {
    const list = artboardsByBoard.get(row.board_id) ?? [];
    list.push(mapArtboard(row));
    artboardsByBoard.set(row.board_id, list);
  }

  const fontRows = db
    .prepare(`SELECT board_id, asset_key FROM board_fonts WHERE board_id IN (${placeholders})`)
    .all(...boardIds) as Array<{ board_id: string; asset_key: string }>;
  const fontKeysByBoard = new Map<string, string[]>();
  for (const row of fontRows) {
    const list = fontKeysByBoard.get(row.board_id) ?? [];
    list.push(row.asset_key);
    fontKeysByBoard.set(row.board_id, list);
  }

  const coverByBoard = new Map<string, Artboard>();
  const coverIds: string[] = [];
  for (const board of boards) {
    const cover = resolveCoverArtboard(board, artboardsByBoard.get(board.id) ?? []);
    if (cover) {
      coverByBoard.set(board.id, cover);
      coverIds.push(cover.id);
    }
  }

  const thumbMap = loadThumbnailRowsMap(db, coverIds);

  return boards.map((board) => {
    const cover = coverByBoard.get(board.id);
    if (!cover) {
      return {
        ...board,
        previewThumbnailUrl: null,
        previewArtboardId: null,
        previewWidth: null,
        previewHeight: null,
        previewStale: false,
      };
    }
    const row = thumbMap.get(cover.id);
    const currentHash = computeArtboardRenderHash({
      html: cover.html,
      tokensCss: cover.tokensCss,
      tweakControls: cover.tweakControls,
      width: cover.width,
      height: cover.height,
      boardTokensCss: board.tokensCss,
      boardFontAssetKeys: fontKeysByBoard.get(board.id) ?? [],
    });
    return {
      ...board,
      previewThumbnailUrl: row ? assetStore.getUrl(row.asset_key) : null,
      previewArtboardId: cover.id,
      previewWidth: cover.width,
      previewHeight: cover.height,
      previewStale: !row || row.render_hash !== currentHash,
    };
  });
}

export function collectArtboardThumbnailAssetKeys(
  store: CanvasStore,
  artboardId: string,
): string[] {
  const db = getDb(store);
  if (!db) return [];
  const row = db
    .prepare('SELECT asset_key FROM artboard_thumbnails WHERE artboard_id = ?')
    .get(artboardId) as { asset_key: string } | undefined;
  return row?.asset_key ? [row.asset_key] : [];
}

export function collectBoardThumbnailAssetKeys(store: CanvasStore, boardId: string): string[] {
  const db = getDb(store);
  if (!db) return [];
  const rows = db
    .prepare(
      `SELECT at.asset_key
       FROM artboard_thumbnails at
       INNER JOIN artboards a ON a.id = at.artboard_id
       WHERE a.board_id = ?`,
    )
    .all(boardId) as Array<{ asset_key: string }>;
  return rows.map((r) => r.asset_key).filter(Boolean);
}

export function collectPageThumbnailAssetKeys(store: CanvasStore, pageId: string): string[] {
  const db = getDb(store);
  if (!db) return [];
  const rows = db
    .prepare(
      `SELECT at.asset_key
       FROM artboard_thumbnails at
       INNER JOIN artboards a ON a.id = at.artboard_id
       WHERE a.page_id = ?`,
    )
    .all(pageId) as Array<{ asset_key: string }>;
  return rows.map((r) => r.asset_key).filter(Boolean);
}
