import { isArtboardInSection } from '../shared/section-geometry.js';
import {
  type Artboard,
  type HandoffArtboard,
  type HandoffPayload,
  type HandoffPreviewMeta,
  type HandoffScope,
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

  if (input.sectionId !== undefined && input.artboardIds !== undefined) {
    throw new StoreError('VALIDATION_ERROR', 'Provide either sectionId or artboardIds, not both.');
  }
  if (input.artboardIds !== undefined && input.artboardIds.length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'artboardIds must not be empty.');
  }

  const statusFilter = validateHandoffStatus(input.status);
  const warnings: string[] = [];

  const [allArtboards, allSections, allNotes, allResolvedComments, allFlows] = await Promise.all([
    store.listArtboards(input.boardId),
    store.listBoardSections(input.boardId),
    store.listBoardNotes(input.boardId),
    store.listComments(input.boardId, { status: 'resolved' }),
    store.listFlows(input.boardId),
  ]);

  let selectedArtboards: Artboard[] = [];
  let scopedSections = allSections;
  let scope: HandoffScope;

  if (input.artboardIds !== undefined) {
    const byId = new Map(allArtboards.map((a) => [a.id, a]));
    const seen = new Set<string>();
    for (const rawId of input.artboardIds) {
      const id = rawId.trim();
      const found = byId.get(id);
      if (!found) {
        throw new StoreError('NOT_FOUND', `Artboard ${id} not found on board ${input.boardId}`);
      }
      if (!seen.has(id)) {
        seen.add(id);
        selectedArtboards.push(found);
      }
    }
    scope = {
      mode: 'selection',
      status: statusFilter,
      fallbackToDrafts: false,
    };
  } else if (input.sectionId !== undefined) {
    const trimmedSecId = input.sectionId.trim();
    if (trimmedSecId.length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'sectionId must be a non-empty string.');
    }
    const targetSection = await store.getBoardSection(trimmedSecId);
    if (!targetSection) {
      throw new StoreError('NOT_FOUND', `Section not found: ${trimmedSecId}`);
    }
    if (targetSection.boardId !== input.boardId) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Section ${trimmedSecId} does not belong to board ${input.boardId}`,
      );
    }
    scopedSections = [targetSection];
    const inSection = allArtboards.filter((a) => isArtboardInSection(a, targetSection));
    let fallbackToDrafts = false;
    if (inSection.length === 0) {
      warnings.push(`Section "${targetSection.title}" contains 0 artboards.`);
      selectedArtboards = [];
    } else if (statusFilter === 'all') {
      selectedArtboards = inSection;
    } else {
      const decidedInSection = inSection.filter((a) => a.status === 'decided');
      if (decidedInSection.length > 0) {
        selectedArtboards = decidedInSection;
      } else {
        fallbackToDrafts = true;
        selectedArtboards = inSection;
        warnings.push(
          `No decided screens in section "${targetSection.title}"; falling back to ${inSection.length} draft(s) in that section.`,
        );
      }
    }
    scope = {
      mode: 'section',
      sectionId: targetSection.id,
      sectionTitle: targetSection.title,
      status: statusFilter,
      fallbackToDrafts,
    };
  } else {
    let fallbackToDrafts = false;
    if (statusFilter === 'all') {
      selectedArtboards = allArtboards;
    } else {
      const decided = allArtboards.filter((a) => a.status === 'decided');
      if (decided.length > 0) {
        selectedArtboards = decided;
      } else {
        fallbackToDrafts = true;
        selectedArtboards = allArtboards;
        if (allArtboards.length > 0) {
          warnings.push(
            `No decided screens on board "${board.name}"; falling back to ${allArtboards.length} draft(s).`,
          );
        }
      }
    }
    scope = {
      mode: 'board',
      status: statusFilter,
      fallbackToDrafts,
    };
  }

  const rawHandoffArtboards: HandoffArtboard[] = await Promise.all(
    selectedArtboards.map(async (artboard) => {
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
      };
    }),
  );

  const selectedIds = new Set(selectedArtboards.map((a) => a.id));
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

  const handoffChecklist = [
    'Review DESIGN.md and apply canonical tokensCss variables before writing custom styles.',
    `Implement ${extracted.artboards.length} scoped screen(s) matching locked layout and typography.`,
    ...(extracted.assets.length > 0
      ? [`Copy ${extracted.assets.length} extracted asset(s) from assets/ or /oc-assets/* URLs.`]
      : []),
    ...(allNotes.length > 0
      ? [`Check ${allNotes.length} board note(s) for implementation constraints and edge cases.`]
      : []),
  ];

  const previewImages = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  let previews: HandoffPreviewMeta[] | undefined;

  if (input.includePreviews === true) {
    previews = [];
    const renderer = deps.screenshotRenderer;
    const eligibility = checkVisionEligibility(deps.runtimeConfig, deps.visionContext);
    if (!eligibility.allowed) {
      warnings.push(eligibility.reason);
    } else if (!renderer || !(await renderer.isAvailable())) {
      warnings.push('Headless Chromium is unavailable; visual previews were skipped.');
    } else {
      const previewFormat = deps.previewFormat ?? 'jpeg';
      const ext = previewFormat === 'png' ? 'png' : 'jpg';
      const assigned = assignArtboardFilenames(extracted.artboards);
      const startedAt = Date.now();
      const getBaseUrl = deps.getBaseUrl ?? (() => 'http://127.0.0.1:4321');

      for (let i = 0; i < assigned.length; i += 1) {
        const entry = assigned[i]!;
        if (i >= MAX_HANDOFF_PREVIEWS) {
          const skipped = assigned
            .slice(MAX_HANDOFF_PREVIEWS)
            .map((a) => a.artboard.title)
            .join(', ');
          warnings.push(`Preview cap (${MAX_HANDOFF_PREVIEWS}) reached; skipped: ${skipped}.`);
          break;
        }
        const elapsed = Date.now() - startedAt;
        const remaining = TOTAL_PREVIEW_BUDGET_MS - elapsed;
        if (remaining <= 0) {
          const skipped = assigned
            .slice(i)
            .map((a) => a.artboard.title)
            .join(', ');
          warnings.push(`Preview time budget exceeded; skipped: ${skipped}.`);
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
          if (captured.imageBytes && captured.mimeType) {
            const slugBase = entry.filename.replace(/\.html$/i, '');
            const previewFilename = `previews/${slugBase}.${ext}`;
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
            const fallbackMsg = `Preview unavailable for "${entry.artboard.title}": ${captured.report.fallbackReason ?? 'capture skipped'}.`;
            warnings.push(fallbackMsg);
            if (
              deps.runtimeConfig?.mode === 'cloud' &&
              captured.report.mode === 'static_fallback'
            ) {
              break;
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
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
      scope,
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
 * Assembles the structured FR-13 handoff JSON payload for a board and optional subset of artboards.
 */
export async function buildHandoffPayload(
  store: CanvasStore,
  input: BuildHandoffInput,
  deps: BuildHandoffDeps = {},
): Promise<HandoffPayload> {
  const { payload } = await buildHandoffBundle(store, input, deps);
  return payload;
}
