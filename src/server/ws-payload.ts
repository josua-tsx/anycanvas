import type {
  Artboard,
  StoreChangeEvent,
  StoreWsArtboardPayload,
  StoreWsBatchMessage,
  StoreWsMessage,
} from '../shared/types.js';
import type { AssetStore } from './asset-store.js';
import type { CanvasStore } from './store/canvas-store.js';
import { SqliteCanvasStore } from './store/sqlite-canvas-store.js';
import type { ArtboardRow, BoardFontRow } from './store/sqlite-schema.js';
import { mapArtboard, mapBoardFont } from './store/sqlite-schema.js';
import { getCachedCompiledArtboardTailwindCss } from './tailwind-compiler.js';
import { enrichArtboardsWithThumbnails } from './thumbnail-enrichment.js';

/** Max inline HTML + tokensCss size per artboard pushed over `/ws`. */
export const WS_MAX_ARTBOARD_PUSH_BYTES = 128 * 1024;
/** Max inline compiled Tailwind CSS size per artboard pushed over `/ws`. */
export const WS_MAX_COMPILED_CSS_PUSH_BYTES = 64 * 1024;
/** Max cumulative inline payload size for a single `artboards:batch` WS frame. */
export const WS_MAX_BATCH_PUSH_BYTES = 1024 * 1024;

export interface BuildArtboardPushOptions {
  maxArtboardBytes?: number;
  maxCompiledCssBytes?: number;
  maxBatchBytes?: number;
  getCachedCompiledCss?: (html: string) => string | undefined;
}

function estimateArtboardBytes(artboard: Artboard): number {
  return (
    Buffer.byteLength(artboard.html, 'utf8') + Buffer.byteLength(artboard.tokensCss ?? '', 'utf8')
  );
}

function defaultGetCachedCompiledCss(html: string): string | undefined {
  const cached = getCachedCompiledArtboardTailwindCss(html);
  return cached?.eligible ? cached.css : undefined;
}

/**
 * Loads committed artboard records synchronously for `SqliteCanvasStore` so WS pushes
 * never race ahead of subsequent `artboard:deleted` or `artboard:layout` events.
 */
export function loadCommittedArtboardsSync(
  store: CanvasStore,
  assetStore: AssetStore | undefined,
  boardId: string,
  artboardIds: readonly string[],
): Map<string, Artboard> {
  const map = new Map<string, Artboard>();
  if (!(store instanceof SqliteCanvasStore) || artboardIds.length === 0) {
    return map;
  }
  const db = store.getDatabase();
  const placeholders = artboardIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT * FROM artboards WHERE board_id = ? AND id IN (${placeholders})`)
    .all(boardId, ...artboardIds) as unknown as ArtboardRow[];
  if (rows.length === 0) {
    return map;
  }

  let artboards = rows.map(mapArtboard);
  if (assetStore) {
    const boardRow = db.prepare('SELECT tokens_css FROM boards WHERE id = ?').get(boardId) as
      | { tokens_css: string }
      | undefined;
    const fontRows = db
      .prepare('SELECT * FROM board_fonts WHERE board_id = ?')
      .all(boardId) as unknown as BoardFontRow[];
    artboards = enrichArtboardsWithThumbnails(
      store,
      assetStore,
      { tokensCss: boardRow?.tokens_css ?? '' },
      fontRows.map(mapBoardFont),
      artboards,
    );
  }
  for (const artboard of artboards) {
    map.set(artboard.id, artboard);
  }
  return map;
}

/**
 * Builds a backward-compatible `store:event` message (for a single event) or a
 * coalesced `artboards:batch` message (for 2+ events), omitting oversized inline
 * snapshots so clients fall back cleanly to REST.
 */
export function buildArtboardPushMessage(
  events: readonly StoreChangeEvent[],
  artboardsById: ReadonlyMap<string, Artboard>,
  options: BuildArtboardPushOptions = {},
): StoreWsMessage | StoreWsBatchMessage {
  const maxArtboardBytes = options.maxArtboardBytes ?? WS_MAX_ARTBOARD_PUSH_BYTES;
  const maxCompiledCssBytes = options.maxCompiledCssBytes ?? WS_MAX_COMPILED_CSS_PUSH_BYTES;
  const maxBatchBytes = options.maxBatchBytes ?? WS_MAX_BATCH_PUSH_BYTES;
  const getCachedCss = options.getCachedCompiledCss ?? defaultGetCachedCompiledCss;

  let usedBytes = 0;
  const items: StoreWsArtboardPayload[] = events.map((event) => {
    const artboard = artboardsById.get(event.entityId);
    if (!artboard) {
      return { event };
    }
    const artboardBytes = estimateArtboardBytes(artboard);
    if (artboardBytes > maxArtboardBytes || usedBytes + artboardBytes > maxBatchBytes) {
      return { event };
    }
    usedBytes += artboardBytes;

    let compiledCss: string | undefined;
    const cachedCss = getCachedCss(artboard.html);
    if (cachedCss && cachedCss.length > 0) {
      const cssBytes = Buffer.byteLength(cachedCss, 'utf8');
      if (cssBytes <= maxCompiledCssBytes && usedBytes + cssBytes <= maxBatchBytes) {
        compiledCss = cachedCss;
        usedBytes += cssBytes;
      }
    }

    return compiledCss !== undefined ? { event, artboard, compiledCss } : { event, artboard };
  });

  if (items.length === 1) {
    const only = items[0]!;
    return {
      type: 'store:event',
      event: only.event,
      ...(only.artboard !== undefined ? { artboard: only.artboard } : {}),
      ...(only.compiledCss !== undefined ? { compiledCss: only.compiledCss } : {}),
    };
  }

  return {
    type: 'artboards:batch',
    boardId: events[0]!.boardId,
    items,
  };
}
