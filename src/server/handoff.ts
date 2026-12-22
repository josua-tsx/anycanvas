import { resolveHandoffScope } from '../shared/handoff-scope.js';
import {
  type BoardPage,
  type BoardSection,
  type HandoffArtboard,
  type HandoffPayload,
  type HandoffPreviewMeta,
  type HandoffStatusFilter,
  StoreError,
} from '../shared/types.js';
import type { AssetStore } from './asset-store.js';
import { extractHandoffAssets } from './handoff-assets.js';
import { assignArtboardFilenames } from './handoff-zip.js';
import { captureArtboardScreenshot } from './quality-service.js';
import type { SlidingWindowRateLimiter } from './rate-limit.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import type { ScreenshotRenderer } from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';
import { checkVisionEligibility, type VisionWorkspaceContext } from './vision-access.js';
import type { WorkspaceAssetQuotaContext } from './workspace-quota.js';

export const MAX_HANDOFF_PREVIEWS = 8;
export const PER_PREVIEW_TIMEOUT_MS = 8_000;
export const TOTAL_PREVIEW_BUDGET_MS = 20_000;

export interface BuildHandoffInput {
  boardId: string;
  sectionId?: string;
  pageId?: string;
  artboardIds?: string[];
  status?: string;
  includePreviews?: boolean;
}

export interface BuildHandoffDeps {
  assetStore?: AssetStore;
  screenshotRenderer?: ScreenshotRenderer;
  getBaseUrl?: () => string;
  previewFormat?: 'jpeg' | 'png';
  quota?: WorkspaceAssetQuotaContext;
  readOnlyAssets?: boolean;
  runtimeConfig?: ServerRuntimeConfig;
  visionContext?: VisionWorkspaceContext;
  visionRateLimiter?: SlidingWindowRateLimiter;
}

export interface HandoffBundleResult {
  payload: HandoffPayload;
  assetBytes: Map<string, Uint8Array>;
  previewImages: Map<string, { bytes: Uint8Array; mimeType: string }>;
}

function validateHandoffStatus(raw: string | undefined): HandoffStatusFilter {
  if (raw === undefined) {
    return 'decided';
  }
  if (raw === 'decided' || raw === 'all') {
    return raw;
  }
  throw new StoreError(
    'VALIDATION_ERROR',
    `Invalid handoff status: ${raw}. Expected 'decided' or 'all'.`,
  );
}

function buildHandoffChecklist(
  artboards: HandoffArtboard[],
  prototypeStartArtboardId: string | null,
  assetsCount: number,
  notesCount: number,
): string[] {
  if (artboards.length === 0) {
    return [];
  }

  const targets = artboards.filter((a) => a.role === 'target');
  const refs = artboards.filter((a) => a.role === 'responsive-reference');
  const byId = new Map(artboards.map((a) => [a.id, a]));

  const targetOrderSummary = targets
    .map((t, idx) => {
      const startTag = t.id === prototypeStartArtboardId ? ' [Start]' : '';
      return `${idx + 1}. ${t.title} (${t.id}${startTag}, ${t.viewportPreset} ${t.width}x${t.height})`;
    })
    .join('; ');

  const refSummary =
    refs.length > 0
      ? refs
          .map((r) => {
            const parentLabels = r.referenceFor.map((id) => byId.get(id)?.title ?? id).join(', ');
            return `${r.title} (${r.id}, ${r.viewportPreset} ${r.width}x${r.height} -> ${parentLabels})`;
          })
          .join('; ')
      : null;

  return [
    'Review DESIGN.md and apply canonical tokensCss variables before writing custom styles.',
    `Build ${targets.length} target screen(s) in order: ${targetOrderSummary}.`,
    ...(refSummary
      ? [
          `Adapt responsive layouts using ${refs.length} linked responsive-reference draft(s): ${refSummary}.`,
        ]
      : []),
    ...(assetsCount > 0
      ? [`Copy ${assetsCount} extracted asset(s) from assets/ or /oc-assets/* URLs.`]
      : []),
    ...(notesCount > 0
      ? [`Check ${notesCount} board note(s) for implementation constraints and edge cases.`]
      : []),
    'Exercise interactive states, transitions, and animations beyond the opening frame; distinguish demo-only behavior from production behavior where documented.',
    'For any screen without a preview image, render it locally from the supplied HTML and assets at its recorded width x height; compare same-size before/after, fix discrepancies, and report every target and responsive reference explicitly (naming any unverified or unreachable screen with its reason rather than claiming a match).',
  ];
}

/**
 * Assembles the scoped handoff bundle (payload, materialized assets, and opt-in previews).
 */
export async function buildHandoffBundle(
  store: CanvasStore,
  input: BuildHandoffInput,
  deps: BuildHandoffDeps = {},
): Promise<HandoffBundleResult> {
  const board = await store.getBoard(input.boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
  }

  const selectorCount =
    (input.sectionId !== undefined ? 1 : 0) +
    (input.pageId !== undefined ? 1 : 0) +
    (input.artboardIds !== undefined ? 1 : 0);
  if (selectorCount > 1) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'Provide at most one of pageId, sectionId, or artboardIds.',
    );
  }
  if (input.artboardIds !== undefined && input.artboardIds.length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'artboardIds must not be empty.');
  }

  const statusFilter = validateHandoffStatus(input.status);
  const warnings: string[] = [];

  const [allArtboards, allSections, allNotes, allResolvedComments, allFlows, boardFonts] =
    await Promise.all([
      store.listArtboards(input.boardId),
      store.listBoardSections(input.boardId),
      store.listBoardNotes(input.boardId),
      store.listComments(input.boardId, { status: 'resolved' }),
      store.listFlows(input.boardId),
      store.listBoardFonts(input.boardId),
    ]);

  if (boardFonts.length > 0) {
    warnings.push(
      `${boardFonts.length} uploaded BoardFont(s) are not bundled in offline handoff exports and may require manual font installation.`,
    );
  }

  const boardUpdatedAtSnapshot = board.updatedAt;
  const artboardSnapshots = new Map(
    allArtboards.map((a) => [
      a.id,
      { currentVersionId: a.currentVersionId, updatedAt: a.updatedAt },
    ]),
  );

  let mode: 'selection' | 'section' | 'page' | 'board' = 'board';
  let selectedArtboardIds: string[] | undefined;
  let targetSection: BoardSection | undefined;
  let targetPage: BoardPage | undefined;
  let scopedSections = allSections;

  if (input.artboardIds !== undefined) {
    mode = 'selection';
    const byId = new Map(allArtboards.map((a) => [a.id, a]));
    const seen = new Set<string>();
    const uniqueIds: string[] = [];
    for (const rawId of input.artboardIds) {
      const id = rawId.trim();
      if (!byId.has(id)) {
        throw new StoreError('NOT_FOUND', `Artboard ${id} not found on board ${input.boardId}`);
      }
      if (!seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }
    selectedArtboardIds = uniqueIds;
  } else if (input.sectionId !== undefined) {
    mode = 'section';
    const trimmedSecId = input.sectionId.trim();
    if (trimmedSecId.length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'sectionId must be a non-empty string.');
    }
    const foundSection = await store.getBoardSection(trimmedSecId);
    if (!foundSection) {
      throw new StoreError('NOT_FOUND', `Section not found: ${trimmedSecId}`);
    }
    if (foundSection.boardId !== input.boardId) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Section ${trimmedSecId} does not belong to board ${input.boardId}`,
      );
    }
    targetSection = foundSection;
    scopedSections = [foundSection];
  } else if (input.pageId !== undefined) {
    mode = 'page';
    const trimmedPageId = input.pageId.trim();
    if (trimmedPageId.length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'pageId must be a non-empty string.');
    }
    const foundPage = await store.getBoardPage(trimmedPageId);
    if (!foundPage) {
      throw new StoreError('NOT_FOUND', `Page not found: ${trimmedPageId}`);
    }
    if (foundPage.boardId !== input.boardId) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Page ${trimmedPageId} does not belong to board ${input.boardId}`,
      );
    }
    targetPage = foundPage;
    scopedSections = allSections.filter((s) => s.pageId === foundPage.id);
  }

  const resolved = resolveHandoffScope({
    board,
    artboards: allArtboards,
    sections: allSections,
    mode,
    selectedArtboardIds,
    targetSection,
    targetPage,
    statusFilter,
  });
  warnings.push(...resolved.warnings);

  const rawHandoffArtboards: HandoffArtboard[] = await Promise.all(
    resolved.entries.map(async ({ artboard, role, referenceFor }) => {
      const currentVersion = await store.getArtboardVersion(artboard.currentVersionId);
      return {
        id: artboard.id,
        title: artboard.title,
        status: artboard.status,
        html: artboard.html,
        tokensCss: artboard.tokensCss,
        tweakControls: artboard.tweakControls,
        source: artboard.source,
        versionNumber: currentVersion?.versionNumber ?? 1,
        versionId: artboard.currentVersionId,
        width: artboard.width,
        height: artboard.height,
        viewportPreset: artboard.viewportPreset,
        role,
        referenceFor,
      };
    }),
  );

  const selectedIds = new Set(resolved.entries.map((e) => e.artboard.id));
  const resolvedComments = allResolvedComments.filter((c) => selectedIds.has(c.artboardId));
  const flows = allFlows.filter(
    (f) => selectedIds.has(f.fromArtboardId) && selectedIds.has(f.toArtboardId),
  );

  const extracted = await extractHandoffAssets({
    boardTokensCss: board.tokensCss,
    artboards: rawHandoffArtboards,
    assetStore: deps.assetStore,
    warnings,
    quota: deps.readOnlyAssets ? undefined : deps.quota,
    readOnlyAssets: deps.readOnlyAssets === true,
  });

  const handoffChecklist = buildHandoffChecklist(
    extracted.artboards,
    board.prototypeStartArtboardId,
    extracted.assets.length,
    allNotes.length,
  );

  const previewImages = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  let previews: HandoffPreviewMeta[] | undefined;

  if (input.includePreviews === true) {
    previews = [];
    const renderer = deps.screenshotRenderer;
    const eligibility = checkVisionEligibility(deps.runtimeConfig, deps.visionContext);
    if (!eligibility.allowed) {
      warnings.push(eligibility.reason);
      for (const artboard of extracted.artboards) {
        artboard.preview = { reason: eligibility.reason };
      }
    } else if (!renderer || !(await renderer.isAvailable())) {
      const reason = 'Headless Chromium is unavailable; visual previews were skipped.';
      warnings.push(reason);
      for (const artboard of extracted.artboards) {
        artboard.preview = { reason };
      }
    } else {
      const previewFormat = deps.previewFormat ?? 'jpeg';
      const ext = previewFormat === 'png' ? 'png' : 'jpg';
      const assigned = assignArtboardFilenames(extracted.artboards);
      const startedAt = Date.now();
      const getBaseUrl = deps.getBaseUrl ?? (() => 'http://127.0.0.1:4321');

      for (let i = 0; i < assigned.length; i += 1) {
        const entry = assigned[i]!;
        if (i >= MAX_HANDOFF_PREVIEWS) {
          const reason = `Preview cap (${MAX_HANDOFF_PREVIEWS}) reached.`;
          const skipped = assigned
            .slice(MAX_HANDOFF_PREVIEWS)
            .map((a) => a.artboard.title)
            .join(', ');
          warnings.push(`Preview cap (${MAX_HANDOFF_PREVIEWS}) reached; skipped: ${skipped}.`);
          for (let j = i; j < assigned.length; j += 1) {
            assigned[j]!.artboard.preview = { reason };
          }
          break;
        }
        const elapsed = Date.now() - startedAt;
        const remaining = TOTAL_PREVIEW_BUDGET_MS - elapsed;
        if (remaining <= 0) {
          const reason = 'Preview time budget exceeded.';
          const skipped = assigned
            .slice(i)
            .map((a) => a.artboard.title)
            .join(', ');
          warnings.push(`Preview time budget exceeded; skipped: ${skipped}.`);
          for (let j = i; j < assigned.length; j += 1) {
            assigned[j]!.artboard.preview = { reason };
          }
          break;
        }
        const timeoutMs = Math.min(PER_PREVIEW_TIMEOUT_MS, remaining);
        try {
          const captured = await captureArtboardScreenshot(
            store,
            renderer,
            getBaseUrl,
            entry.artboard.id,
            {
              includeScreenshot: true,
              domAudit: false,
              fullPage: false,
              fullRes: previewFormat === 'png',
              timeoutMs,
              assetStore: deps.assetStore,
              visionContext: deps.visionContext,
              visionRateLimiter: deps.visionRateLimiter,
            },
            undefined,
            deps.runtimeConfig,
          );
          const [latestArtboard, latestBoard] = await Promise.all([
            store.getArtboard(entry.artboard.id),
            store.getBoard(input.boardId),
          ]);
          const expectedSnapshot = artboardSnapshots.get(entry.artboard.id);
          const revisionChanged =
            !latestArtboard ||
            !latestBoard ||
            !expectedSnapshot ||
            latestArtboard.currentVersionId !== expectedSnapshot.currentVersionId ||
            latestArtboard.updatedAt !== expectedSnapshot.updatedAt ||
            latestBoard.updatedAt !== boardUpdatedAtSnapshot;

          if (revisionChanged) {
            const reason =
              'Source changed during preview capture; refresh the handoff to recapture.';
            entry.artboard.preview = { reason };
            warnings.push(
              `Skipped stale preview for "${entry.artboard.title}" because the source changed during capture; refresh the handoff to recapture.`,
            );
            continue;
          }

          if (captured.imageBytes && captured.mimeType) {
            const slugBase = entry.filename.replace(/\.html$/i, '');
            const previewFilename = `previews/${slugBase}.${ext}`;
            entry.artboard.preview = { filename: previewFilename };
            previews.push({
              artboardId: entry.artboard.id,
              title: entry.artboard.title,
              filename: previewFilename,
              mimeType: captured.mimeType,
              bytes: captured.imageBytes.byteLength,
            });
            previewImages.set(previewFilename, {
              bytes: captured.imageBytes,
              mimeType: captured.mimeType,
            });
          } else {
            const reason = captured.report.fallbackReason ?? 'capture skipped';
            entry.artboard.preview = { reason };
            const fallbackMsg = `Preview unavailable for "${entry.artboard.title}": ${reason}.`;
            warnings.push(fallbackMsg);
            if (
              deps.runtimeConfig?.mode === 'cloud' &&
              captured.report.mode === 'static_fallback'
            ) {
              for (let j = i + 1; j < assigned.length; j += 1) {
                assigned[j]!.artboard.preview = { reason };
              }
              break;
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          entry.artboard.preview = { reason: msg };
          warnings.push(`Preview failed for "${entry.artboard.title}": ${msg}`);
        }
      }
    }
  }

  return {
    payload: {
      board,
      designMd: board.designMd,
      tokensCss: extracted.tokensCss,
      notes: allNotes,
      sections: scopedSections,
      assets: extracted.assets,
      handoffChecklist,
      scope: resolved.scope,
      warnings,
      artboards: extracted.artboards,
      resolvedComments,
      flows,
      ...(previews !== undefined ? { previews } : {}),
    },
    assetBytes: extracted.assetBytes,
    previewImages,
  };
}

/**
 * Assembles the structured FR-13 handoff JSON payload for a board and optional optional subset of artboards.
 */
export async function buildHandoffPayload(
  store: CanvasStore,
  input: BuildHandoffInput,
  deps: BuildHandoffDeps = {},
): Promise<HandoffPayload> {
  const { payload } = await buildHandoffBundle(store, input, deps);
  return payload;
}
