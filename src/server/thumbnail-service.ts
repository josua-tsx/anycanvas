import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { renderArtboardDocument } from '../shared/html-runtime.js';
import {
  type Artboard,
  type Board,
  LOCAL_WORKSPACE_ID,
  type ThumbnailReadyWsMessage,
} from '../shared/types.js';
import { deleteOrphanThumbnailAssets, withAssetKeyLock } from './asset-gc.js';
import { type AssetStore, computeAssetKey } from './asset-store.js';
import type { SqliteAuthStore } from './auth-store.js';
import type { SlidingWindowRateLimiter } from './rate-limit.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import type { InlineCaptureAsset, ScreenshotRenderer } from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';
import type { ArtboardThumbnailRow } from './store/sqlite-schema.js';
import { compileArtboardTailwindCss } from './tailwind-compiler.js';
import { computeArtboardRenderHash } from './thumbnail-hash.js';
import { VIRTUAL_VISION_ORIGIN } from './vision/chromium-engine.js';
import {
  checkVisionEligibility,
  collectInlineCaptureAssets,
  type VisionWorkspaceContext,
} from './vision-access.js';
import type { VisionPriorityGate } from './vision-priority-gate.js';

export const THUMBNAIL_MAX_WIDTH = 800;
export const THUMBNAIL_WEBP_QUALITY = 78;
export const DEFAULT_COVER_DEBOUNCE_MS = 12_000;
export const DEFAULT_FAILURE_COOLDOWN_MS = 60_000;

export interface ThumbnailServiceOptions {
  store: CanvasStore;
  assetStore: AssetStore;
  screenshotRenderer: ScreenshotRenderer;
  runtimeConfig: ServerRuntimeConfig;
  authStore?: SqliteAuthStore;
  rateLimiter?: SlidingWindowRateLimiter;
  visionPriorityGate?: VisionPriorityGate;
  getBaseUrl: () => string;
  coverDebounceMs?: number;
  failureCooldownMs?: number;
  now?: () => number;
}

export interface EnsureBoardArtboardsResult {
  available: boolean;
  queued: string[];
  ready: Record<string, string>;
  reason?: string;
}

export interface EnsureBoardCoversResult {
  available: boolean;
  queuedBoardIds: string[];
  ready: Record<string, string>;
  reason?: string;
}

interface ThumbnailJob {
  artboardId: string;
  boardId: string;
  workspaceId: string;
  expectedHash: string;
  priority: 'high' | 'normal';
  enqueuedAt: number;
}

function getDbFromStore(store: CanvasStore): DatabaseSyncType {
  const candidate = store as CanvasStore & { getDatabase?: () => DatabaseSyncType };
  if (typeof candidate.getDatabase !== 'function') {
    throw new Error('ThumbnailService requires a SqliteCanvasStore with getDatabase()');
  }
  return candidate.getDatabase();
}

export function resolveCoverArtboard(
  board: Pick<Board, 'decidedArtboardId'>,
  artboards: readonly Artboard[],
): Artboard | null {
  if (artboards.length === 0) {
    return null;
  }
  if (board.decidedArtboardId) {
    const decided = artboards.find((a) => a.id === board.decidedArtboardId);
    if (decided) {
      return decided;
    }
  }
  return artboards[0] ?? null;
}

export class ThumbnailService {
  private readonly store: CanvasStore;
  private readonly db: DatabaseSyncType;
  private readonly assetStore: AssetStore;
  private readonly screenshotRenderer: ScreenshotRenderer;
  private readonly runtimeConfig: ServerRuntimeConfig;
  private readonly authStore?: SqliteAuthStore;
  private readonly rateLimiter?: SlidingWindowRateLimiter;
  private readonly visionPriorityGate?: VisionPriorityGate;
  private readonly getBaseUrl: () => string;
  private readonly coverDebounceMs: number;
  private readonly failureCooldownMs: number;
  private readonly now: () => number;
  private readonly maxConcurrency: number;

  private readonly readyListeners = new Set<
    (msg: ThumbnailReadyWsMessage, workspaceId: string) => void
  >();
  private readonly queuedByArtboard = new Map<string, ThumbnailJob>();
  private readonly inFlightHashes = new Map<string, string>();
  private readonly cooldowns = new Map<string, number>();
  private readonly coverDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingCoverDirtyArtboards = new Map<string, Set<string> | 'any'>();
  private readonly unsubscribeStore: () => void;
  private readonly unsubscribeGateIdle: (() => void) | null;

  private activeCount = 0;
  private disposed = false;

  constructor(options: ThumbnailServiceOptions) {
    this.store = options.store;
    this.db = getDbFromStore(options.store);
    this.assetStore = options.assetStore;
    this.screenshotRenderer = options.screenshotRenderer;
    this.runtimeConfig = options.runtimeConfig;
    this.authStore = options.authStore;
    this.rateLimiter = options.rateLimiter;
    this.visionPriorityGate = options.visionPriorityGate;
    this.getBaseUrl = options.getBaseUrl;
    this.coverDebounceMs = options.coverDebounceMs ?? DEFAULT_COVER_DEBOUNCE_MS;
    this.failureCooldownMs = options.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
    this.maxConcurrency = this.runtimeConfig.mode === 'cloud' ? 1 : 2;
    this.unsubscribeGateIdle = this.visionPriorityGate
      ? this.visionPriorityGate.onIdle(() => this.pumpQueue())
      : null;

    this.unsubscribeStore = this.store.subscribe((event) => {
      if (this.disposed) {
        return;
      }
      if (
        event.type === 'board:changed' ||
        event.type === 'artboard:changed' ||
        event.type === 'artboard:layout' ||
        event.type === 'artboard:deleted' ||
        event.type === 'font:changed' ||
        event.type === 'font:deleted'
      ) {
        this.scheduleCoverRefresh(
          event.boardId,
          event.type === 'artboard:changed' || event.type === 'artboard:layout'
            ? event.entityId
            : undefined,
        );
      }
    });
  }

  subscribeReady(
    listener: (msg: ThumbnailReadyWsMessage, workspaceId: string) => void,
  ): () => void {
    this.readyListeners.add(listener);
    return () => {
      this.readyListeners.delete(listener);
    };
  }

  async checkAvailability(
    workspaceContext?: VisionWorkspaceContext,
  ): Promise<{ available: boolean; reason?: string }> {
    if (this.disposed) {
      return { available: false, reason: 'Thumbnail service is disposed.' };
    }
    if (this.runtimeConfig.mode === 'cloud') {
      const decision = checkVisionEligibility(this.runtimeConfig, workspaceContext);
      if (!decision.allowed) {
        return { available: false, reason: decision.reason };
      }
      return { available: true };
    }
    const ready =
      typeof this.screenshotRenderer.checkExecutable === 'function'
        ? await this.screenshotRenderer.checkExecutable()
        : await this.screenshotRenderer.isAvailable();
    if (!ready) {
      return { available: false, reason: 'Headless Chromium executable is unavailable.' };
    }
    return { available: true };
  }

  async ensureArtboards(
    boardId: string,
    workspaceContext: VisionWorkspaceContext | undefined,
    options: { artboardIds?: string[]; priority?: 'high' | 'normal' } = {},
  ): Promise<EnsureBoardArtboardsResult> {
    const availability = await this.checkAvailability(workspaceContext);
    if (!availability.available) {
      return {
        available: false,
        queued: [],
        ready: {},
        ...(availability.reason ? { reason: availability.reason } : {}),
      };
    }

    const board = await this.store.getBoard(boardId);
    if (!board) {
      return { available: true, queued: [], ready: {} };
    }

    const [artboards, boardFonts] = await Promise.all([
      this.store.listArtboards(boardId),
      this.store.listBoardFonts(boardId),
    ]);
    if (artboards.length === 0) {
      return { available: true, queued: [], ready: {} };
    }

    let targets: Artboard[];
    if (options.artboardIds !== undefined) {
      if (options.artboardIds.length === 0) {
        return { available: true, queued: [], ready: {} };
      }
      const byId = new Map(artboards.map((a) => [a.id, a]));
      const seen = new Set<string>();
      targets = [];
      for (const id of options.artboardIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        const found = byId.get(id);
        if (found) targets.push(found);
      }
    } else {
      const cover = resolveCoverArtboard(board, artboards);
      targets = cover ? [cover] : [];
    }

    if (targets.length === 0) {
      return { available: true, queued: [], ready: {} };
    }

    const fontKeys = boardFonts.map((f) => f.assetKey);
    const existingRows = this.getThumbnailRowsMap(targets.map((a) => a.id));
    const ready: Record<string, string> = {};
    const queued: string[] = [];
    const priority = options.priority ?? 'normal';
    const workspaceId = board.workspaceId ?? LOCAL_WORKSPACE_ID;

    for (const artboard of targets) {
      const expectedHash = computeArtboardRenderHash({
        html: artboard.html,
        tokensCss: artboard.tokensCss,
        tweakControls: artboard.tweakControls,
        width: artboard.width,
        height: artboard.height,
        boardTokensCss: board.tokensCss,
        boardFontAssetKeys: fontKeys,
      });
      const existing = existingRows.get(artboard.id);
      if (existing && existing.render_hash === expectedHash) {
        ready[artboard.id] = this.assetStore.getUrl(existing.asset_key);
        continue;
      }
      if (this.isInCooldown(artboard.id, expectedHash)) {
        continue;
      }
      this.enqueueJob({
        artboardId: artboard.id,
        boardId: board.id,
        workspaceId,
        expectedHash,
        priority,
        enqueuedAt: this.now(),
      });
      queued.push(artboard.id);
    }

    this.pumpQueue();
    return { available: true, queued, ready };
  }

  async ensureBoardCovers(
    boardIds: readonly string[],
    workspaceContext: VisionWorkspaceContext | undefined,
  ): Promise<EnsureBoardCoversResult> {
    const availability = await this.checkAvailability(workspaceContext);
    if (!availability.available) {
      return {
        available: false,
        queuedBoardIds: [],
        ready: {},
        ...(availability.reason ? { reason: availability.reason } : {}),
      };
    }

    if (boardIds.length === 0) {
      return { available: true, queuedBoardIds: [], ready: {} };
    }

    const ready: Record<string, string> = {};
    const queuedBoardIds: string[] = [];
    const seen = new Set<string>();

    for (const boardId of boardIds) {
      if (seen.has(boardId)) continue;
      seen.add(boardId);
      const board = await this.store.getBoard(boardId);
      if (!board) continue;
      const [artboards, boardFonts] = await Promise.all([
        this.store.listArtboards(boardId),
        this.store.listBoardFonts(boardId),
      ]);
      const cover = resolveCoverArtboard(board, artboards);
      if (!cover) continue;

      const expectedHash = computeArtboardRenderHash({
        html: cover.html,
        tokensCss: cover.tokensCss,
        tweakControls: cover.tweakControls,
        width: cover.width,
        height: cover.height,
        boardTokensCss: board.tokensCss,
        boardFontAssetKeys: boardFonts.map((f) => f.assetKey),
      });

      const existing = this.getThumbnailRow(cover.id);
      if (existing && existing.render_hash === expectedHash) {
        ready[boardId] = this.assetStore.getUrl(existing.asset_key);
        continue;
      }
      if (this.isInCooldown(cover.id, expectedHash)) {
        continue;
      }

      this.enqueueJob({
        artboardId: cover.id,
        boardId: board.id,
        workspaceId: board.workspaceId ?? LOCAL_WORKSPACE_ID,
        expectedHash,
        priority: 'high',
        enqueuedAt: this.now(),
      });
      queuedBoardIds.push(boardId);
    }

    this.pumpQueue();
    return { available: true, queuedBoardIds, ready };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeStore();
    this.unsubscribeGateIdle?.();
    for (const timer of this.coverDebounceTimers.values()) {
      clearTimeout(timer);
    }
    this.coverDebounceTimers.clear();
    this.pendingCoverDirtyArtboards.clear();
    this.queuedByArtboard.clear();
    this.readyListeners.clear();
  }

  private scheduleCoverRefresh(boardId: string, changedArtboardId?: string): void {
    if (this.disposed) {
      return;
    }
    const existingDirty = this.pendingCoverDirtyArtboards.get(boardId);
    if (changedArtboardId === undefined) {
      this.pendingCoverDirtyArtboards.set(boardId, 'any');
    } else if (existingDirty !== 'any') {
      if (existingDirty) {
        existingDirty.add(changedArtboardId);
      } else {
        this.pendingCoverDirtyArtboards.set(boardId, new Set([changedArtboardId]));
      }
    }
    const existing = this.coverDebounceTimers.get(boardId);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.coverDebounceTimers.delete(boardId);
      const dirtyArtboards = this.pendingCoverDirtyArtboards.get(boardId);
      this.pendingCoverDirtyArtboards.delete(boardId);
      void this.triggerDebouncedCover(boardId, dirtyArtboards);
    }, this.coverDebounceMs);
    timer.unref?.();
    this.coverDebounceTimers.set(boardId, timer);
  }

  private async triggerDebouncedCover(
    boardId: string,
    dirtyArtboards?: Set<string> | 'any',
  ): Promise<void> {
    if (this.disposed) {
      return;
    }
    try {
      const board = await this.store.getBoard(boardId);
      if (!board || this.disposed) {
        return;
      }
      const [artboards, boardFonts] = await Promise.all([
        this.store.listArtboards(boardId),
        this.store.listBoardFonts(boardId),
      ]);
      const cover = resolveCoverArtboard(board, artboards);
      if (!cover || this.disposed) {
        return;
      }
      if (dirtyArtboards instanceof Set && !dirtyArtboards.has(cover.id)) {
        return;
      }

      const workspaceId = board.workspaceId ?? LOCAL_WORKSPACE_ID;
      const workspaceContext =
        this.runtimeConfig.mode === 'cloud'
          ? (this.authStore?.getWorkspaceVisionContext(workspaceId) ?? undefined)
          : undefined;
      const availability = await this.checkAvailability(workspaceContext);
      if (!availability.available || this.disposed) {
        return;
      }

      const expectedHash = computeArtboardRenderHash({
        html: cover.html,
        tokensCss: cover.tokensCss,
        tweakControls: cover.tweakControls,
        width: cover.width,
        height: cover.height,
        boardTokensCss: board.tokensCss,
        boardFontAssetKeys: boardFonts.map((f) => f.assetKey),
      });
      const existing = this.getThumbnailRow(cover.id);
      if (existing && existing.render_hash === expectedHash) {
        return;
      }
      if (this.isInCooldown(cover.id, expectedHash)) {
        return;
      }

      this.enqueueJob({
        artboardId: cover.id,
        boardId: board.id,
        workspaceId,
        expectedHash,
        priority: 'high',
        enqueuedAt: this.now(),
      });
      this.pumpQueue();
    } catch {
      // Best-effort background cover refresh
    }
  }

  private isInCooldown(artboardId: string, renderHash: string): boolean {
    const key = `${artboardId}:${renderHash}`;
    const until = this.cooldowns.get(key);
    if (until === undefined) {
      return false;
    }
    if (this.now() >= until) {
      this.cooldowns.delete(key);
      return false;
    }
    return true;
  }

  private recordCooldown(artboardId: string, renderHash: string): void {
    this.cooldowns.set(`${artboardId}:${renderHash}`, this.now() + this.failureCooldownMs);
  }

  private enqueueJob(job: ThumbnailJob): void {
    if (this.disposed) {
      return;
    }
    const existing = this.queuedByArtboard.get(job.artboardId);
    if (existing) {
      existing.expectedHash = job.expectedHash;
      if (job.priority === 'high') {
        existing.priority = 'high';
      }
      return;
    }
    this.queuedByArtboard.set(job.artboardId, job);
  }

  private pickNextJob(): ThumbnailJob | null {
    let best: ThumbnailJob | null = null;
    for (const job of this.queuedByArtboard.values()) {
      if (this.inFlightHashes.has(job.artboardId)) {
        continue;
      }
      if (!best) {
        best = job;
        continue;
      }
      if (job.priority === 'high' && best.priority !== 'high') {
        best = job;
        continue;
      }
      if (job.priority === best.priority && job.enqueuedAt < best.enqueuedAt) {
        best = job;
      }
    }
    if (best) {
      this.queuedByArtboard.delete(best.artboardId);
    }
    return best;
  }

  private pumpQueue(): void {
    if (this.disposed || this.visionPriorityGate?.isInteractiveBusy()) {
      return;
    }
    while (this.activeCount < this.maxConcurrency) {
      const next = this.pickNextJob();
      if (!next) {
        break;
      }
      this.activeCount += 1;
      this.inFlightHashes.set(next.artboardId, next.expectedHash);
      void this.runJob(next).finally(() => {
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.inFlightHashes.delete(next.artboardId);
        if (!this.disposed) {
          this.pumpQueue();
        }
      });
    }
  }

  private async runJob(job: ThumbnailJob): Promise<void> {
    if (this.disposed) {
      return;
    }

    if (this.runtimeConfig.mode === 'cloud' && this.runtimeConfig.vision && this.rateLimiter) {
      const rl = this.rateLimiter.consume(
        `thumb:${job.workspaceId}`,
        this.runtimeConfig.vision.thumbnailRateLimitPerMin,
      );
      if (!rl.allowed) {
        this.recordCooldown(job.artboardId, job.expectedHash);
        return;
      }
    }

    const artboard = await this.store.getArtboard(job.artboardId);
    if (!artboard || this.disposed) {
      return;
    }
    const board = await this.store.getBoard(artboard.boardId);
    if (!board || this.disposed) {
      return;
    }
    const boardFonts = await this.store.listBoardFonts(board.id);
    if (this.disposed) {
      return;
    }

    const renderHash = computeArtboardRenderHash({
      html: artboard.html,
      tokensCss: artboard.tokensCss,
      tweakControls: artboard.tweakControls,
      width: artboard.width,
      height: artboard.height,
      boardTokensCss: board.tokensCss,
      boardFontAssetKeys: boardFonts.map((f) => f.assetKey),
    });

    const existing = this.getThumbnailRow(artboard.id);
    if (existing && existing.render_hash === renderHash) {
      return;
    }

    const compiled = await compileArtboardTailwindCss(artboard.html);
    if (this.disposed) {
      return;
    }

    const isCloudRemote = this.runtimeConfig.mode === 'cloud' && this.runtimeConfig.vision !== null;
    const serverOrigin = isCloudRemote ? VIRTUAL_VISION_ORIGIN : this.getBaseUrl();
    const renderedSrcdoc = renderArtboardDocument({
      artboard,
      boardTokensCss: board.tokensCss,
      boardFonts,
      vendorBaseUrl: serverOrigin,
      assetBaseUrl: isCloudRemote ? VIRTUAL_VISION_ORIGIN : this.runtimeConfig.assetBaseUrl,
      cloudCsp: this.runtimeConfig.capabilities.cloudCsp,
      pauseAnimations: true,
      ...(compiled.eligible ? { precompiledTailwindCss: compiled.css } : {}),
    });

    let captureHtmlInput = renderedSrcdoc;
    let inlineAssets: Record<string, InlineCaptureAsset> | undefined;
    if (isCloudRemote) {
      const collected = await collectInlineCaptureAssets(
        renderedSrcdoc,
        this.assetStore,
        this.runtimeConfig,
      );
      captureHtmlInput = collected.html;
      inlineAssets = collected.assets;
      if (this.disposed) {
        return;
      }
    }

    let captureResult: Awaited<ReturnType<ScreenshotRenderer['captureHtml']>>;
    try {
      captureResult = await this.screenshotRenderer.captureHtml({
        html: captureHtmlInput,
        width: artboard.width,
        height: artboard.height,
        fullPage: false,
        serverOrigin,
        includeScreenshot: true,
        domAudit: false,
        format: 'webp',
        quality: THUMBNAIL_WEBP_QUALITY,
        maxWidth: THUMBNAIL_MAX_WIDTH,
        ...(inlineAssets !== undefined ? { assets: inlineAssets } : {}),
      });
    } catch {
      this.recordCooldown(artboard.id, renderHash);
      return;
    }

    if (this.disposed) {
      return;
    }

    const imageBytes = captureResult.imageBytes;
    if (captureResult.mode !== 'chromium' || !imageBytes || imageBytes.byteLength === 0) {
      this.recordCooldown(artboard.id, renderHash);
      return;
    }

    // Re-verify artboard still exists and hash hasn't changed while rendering
    const latestArtboard = await this.store.getArtboard(artboard.id);
    if (!latestArtboard || this.disposed) {
      return;
    }
    const latestBoard = await this.store.getBoard(latestArtboard.boardId);
    if (!latestBoard || this.disposed) {
      return;
    }
    const latestFonts = await this.store.listBoardFonts(latestBoard.id);
    if (this.disposed) {
      return;
    }
    const latestHash = computeArtboardRenderHash({
      html: latestArtboard.html,
      tokensCss: latestArtboard.tokensCss,
      tweakControls: latestArtboard.tweakControls,
      width: latestArtboard.width,
      height: latestArtboard.height,
      boardTokensCss: latestBoard.tokensCss,
      boardFontAssetKeys: latestFonts.map((f) => f.assetKey),
    });

    if (latestHash !== renderHash) {
      // Edited mid-flight: discard obsolete bytes and re-queue once for latest hash
      this.enqueueJob({
        artboardId: latestArtboard.id,
        boardId: latestBoard.id,
        workspaceId: latestBoard.workspaceId ?? LOCAL_WORKSPACE_ID,
        expectedHash: latestHash,
        priority: job.priority,
        enqueuedAt: this.now(),
      });
      return;
    }

    const newAssetKey = computeAssetKey(imageBytes, 'webp');
    let previousAssetKey: string | null = null;
    const nowIso = new Date(this.now()).toISOString();

    await withAssetKeyLock(newAssetKey, async () => {
      if (this.disposed) {
        return;
      }
      await this.assetStore.put(imageBytes, 'image/webp', 'webp');
      if (this.disposed) {
        return;
      }
      const prevRow = this.getThumbnailRow(latestArtboard.id);
      previousAssetKey = prevRow?.asset_key ?? null;
      this.db
        .prepare(
          `INSERT INTO artboard_thumbnails (artboard_id, render_hash, asset_key, width, height, bytes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(artboard_id) DO UPDATE SET
             render_hash = excluded.render_hash,
             asset_key = excluded.asset_key,
             width = excluded.width,
             height = excluded.height,
             bytes = excluded.bytes,
             updated_at = excluded.updated_at`,
        )
        .run(
          latestArtboard.id,
          renderHash,
          newAssetKey,
          Math.min(THUMBNAIL_MAX_WIDTH, Math.round(latestArtboard.width)),
          Math.round(latestArtboard.height),
          imageBytes.byteLength,
          nowIso,
        );
    });

    if (this.disposed) {
      return;
    }

    if (previousAssetKey && previousAssetKey !== newAssetKey) {
      await deleteOrphanThumbnailAssets({
        db: this.db,
        authStore: this.authStore,
        assetStore: this.assetStore,
        assetKeys: [previousAssetKey],
      });
    }

    if (this.disposed) {
      return;
    }

    const boardArtboards = await this.store.listArtboards(latestBoard.id);
    const cover = resolveCoverArtboard(latestBoard, boardArtboards);
    const isBoardCover = cover?.id === latestArtboard.id;
    const thumbnailUrl = this.assetStore.getUrl(newAssetKey);
    const msg: ThumbnailReadyWsMessage = {
      type: 'thumbnail:ready',
      boardId: latestBoard.id,
      artboardId: latestArtboard.id,
      thumbnailUrl,
      renderHash,
      isBoardCover,
    };
    const workspaceId = latestBoard.workspaceId ?? LOCAL_WORKSPACE_ID;
    for (const listener of this.readyListeners) {
      listener(msg, workspaceId);
    }
  }

  private getThumbnailRow(artboardId: string): ArtboardThumbnailRow | undefined {
    return this.db
      .prepare('SELECT * FROM artboard_thumbnails WHERE artboard_id = ?')
      .get(artboardId) as ArtboardThumbnailRow | undefined;
  }

  private getThumbnailRowsMap(artboardIds: readonly string[]): Map<string, ArtboardThumbnailRow> {
    const map = new Map<string, ArtboardThumbnailRow>();
    if (artboardIds.length === 0) {
      return map;
    }
    const placeholders = artboardIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT * FROM artboard_thumbnails WHERE artboard_id IN (${placeholders})`)
      .all(...artboardIds) as unknown as ArtboardThumbnailRow[];
    for (const row of rows) {
      map.set(row.artboard_id, row);
    }
    return map;
  }
}
