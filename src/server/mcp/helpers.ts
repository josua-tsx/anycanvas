import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { TokenImportError } from '../../shared/token-importer.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  type Board,
  type BoardReference,
  DEFAULT_HOST,
  DEFAULT_PORT,
  LOCAL_WORKSPACE_ID,
  StoreError,
  type WorkspacePlan,
  type WorkspaceRole,
} from '../../shared/types.js';
import type { AgentActivityTracker } from '../agent-activity.js';
import { type AssetStore, LocalDiskAssetStore } from '../asset-store.js';
import { AssetError } from '../assets.js';
import type { SqliteAuthStore } from '../auth-store.js';
import { CodebaseScanError } from '../codebase-scanner.js';
import { DesignMdFileError } from '../design-md-file.js';
import { decodeImage, extractPalette, type ImagePalette } from '../image-pixels.js';
import { PdfError } from '../pdf.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import type { SlidingWindowRateLimiter } from '../rate-limit.js';
import {
  CapabilityDisabledError,
  createDefaultLocalRuntimeConfig,
  type ServerRuntimeConfig,
} from '../runtime-config.js';
import {
  createDefaultScreenshotRenderer,
  type ScreenshotRenderer,
} from '../screenshot-renderer.js';
import type { CanvasStore } from '../store/canvas-store.js';
import { TWEAK_CONTROL_SHAPE_HINT } from '../store/store-validators.js';
import type { ThumbnailService } from '../thumbnail-service.js';
import type { VisionWorkspaceContext } from '../vision-access.js';
import type { RuntimeWorkspaceKind } from '../workspace-quota.js';

export interface CanvasMcpDeps {
  store: CanvasStore;
  authStore?: SqliteAuthStore;
  rateLimiter?: SlidingWindowRateLimiter;
  workspaceId?: string;
  workspaceKind?: RuntimeWorkspaceKind;
  workspacePlan?: WorkspacePlan;
  workspaceRole?: WorkspaceRole;
  assetStore?: AssetStore;
  screenshotRenderer?: ScreenshotRenderer;
  thumbnailService?: ThumbnailService;
  getBaseUrl?: () => string;
  agentActivity?: AgentActivityTracker;
  requestSessionId?: string | null;
  requestClientName?: string | null;
  runtimeConfig?: ServerRuntimeConfig;
}

export interface ResolvedCanvasMcpDeps {
  store: CanvasStore;
  authStore?: SqliteAuthStore;
  rateLimiter?: SlidingWindowRateLimiter;
  workspaceId: string;
  workspaceKind: RuntimeWorkspaceKind;
  workspacePlan: WorkspacePlan;
  workspaceRole: WorkspaceRole;
  assetStore: AssetStore;
  screenshotRenderer: ScreenshotRenderer;
  getBaseUrl: () => string;
  agentActivity?: AgentActivityTracker;
  requestSessionId: string | null;
  requestClientName: string | null;
  runtimeConfig: ServerRuntimeConfig;
}

export const AUTO_SCREENSHOT_TIMEOUT_MS = 10_000;
export const INSPECT_SCREENSHOT_TIMEOUT_MS = 15_000;

export const viewportPresetSchema = z.enum(['desktop', 'tablet', 'mobile']);

export const sourceSchema = z
  .object({
    agent: z.string().optional(),
    model: z.string().optional(),
  })
  .optional();

export const artboardEditSchema = z.object({
  oldText: z.string(),
  newText: z.string(),
  replaceAll: z.boolean().optional(),
});

export const tweakControlInputSchema = z.object({
  label: z.string(),
  target: z.string(),
  kind: z.enum(['slider', 'color', 'select', 'toggle']).optional(),
  value: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  unit: z.string().optional(),
  options: z.array(z.string()).optional(),
  onValue: z.string().optional(),
  offValue: z.string().optional(),
});

export const screenInputSchema = z.object({
  ref: z.string().optional(),
  title: z.string(),
  html: z.string().optional(),
  cloneFromArtboardId: z.string().optional(),
  edits: z.array(artboardEditSchema).optional(),
  tokensCss: z.string().optional(),
  viewportPreset: viewportPresetSchema.optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  status: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

export const flowInputSchema = z.object({
  fromRef: z.string().optional(),
  fromArtboardId: z.string().optional(),
  toRef: z.string().optional(),
  toArtboardId: z.string().optional(),
  triggerSelector: z.string().optional(),
  label: z.string().optional(),
  transition: z.enum(['instant', 'fade', 'slide-left']).optional(),
});

function isCanvasMcpDeps(input: CanvasStore | CanvasMcpDeps): input is CanvasMcpDeps {
  return 'store' in input;
}

export function resolveMcpDeps(storeOrDeps: CanvasStore | CanvasMcpDeps): ResolvedCanvasMcpDeps {
  const deps = isCanvasMcpDeps(storeOrDeps) ? storeOrDeps : { store: storeOrDeps };
  const runtimeConfig = deps.runtimeConfig ?? createDefaultLocalRuntimeConfig();
  return {
    store: deps.store,
    authStore: deps.authStore,
    rateLimiter: deps.rateLimiter,
    workspaceId: deps.workspaceId ?? LOCAL_WORKSPACE_ID,
    workspaceKind: deps.workspaceKind ?? (runtimeConfig.mode === 'cloud' ? 'personal' : 'local'),
    workspacePlan: deps.workspacePlan ?? 'free',
    workspaceRole: deps.workspaceRole ?? 'owner',
    assetStore:
      deps.assetStore ?? new LocalDiskAssetStore(join(homedir(), '.open-canvas', 'assets')),
    screenshotRenderer: deps.screenshotRenderer ?? createDefaultScreenshotRenderer(runtimeConfig),
    getBaseUrl: deps.getBaseUrl ?? (() => `http://${DEFAULT_HOST}:${DEFAULT_PORT}`),
    agentActivity: deps.agentActivity,
    requestSessionId: deps.requestSessionId ?? null,
    requestClientName: deps.requestClientName ?? null,
    runtimeConfig,
  };
}

export function assertMcpWriteRole(deps: ResolvedCanvasMcpDeps): void {
  if (deps.workspaceRole !== 'owner' && deps.workspaceRole !== 'editor') {
    throw new StoreError('FORBIDDEN', 'You do not have permission to change this workspace.');
  }
}

export function requireNonEmptyParam(value: string | undefined, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', `${name} is required`);
  }
  return value.trim();
}

export function okResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

const MCP_TWEAK_CONTROL_SHAPE_HINT =
  'Expected { label, kind: "slider"|"color"|"select"|"toggle", target: "--var"|"data-*", value, options?: [...], ... }';

export function errorResult(err: unknown, extra?: Record<string, unknown>) {
  if (
    err instanceof CapabilityDisabledError ||
    err instanceof StoreError ||
    err instanceof AssetError ||
    err instanceof TokenImportError ||
    err instanceof DesignMdFileError ||
    err instanceof CodebaseScanError ||
    err instanceof PdfError
  ) {
    const message =
      err instanceof StoreError &&
      err.code === 'VALIDATION_ERROR' &&
      err.message.includes(TWEAK_CONTROL_SHAPE_HINT)
        ? err.message.replace(TWEAK_CONTROL_SHAPE_HINT, MCP_TWEAK_CONTROL_SHAPE_HINT)
        : err.message;
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ error: message, code: err.code, ...extra }),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      { type: 'text' as const, text: JSON.stringify({ error: message, code: 'INTERNAL_ERROR' }) },
    ],
  };
}

export function projectBoardSummary(board: Board) {
  const designMdBytes = Buffer.byteLength(board.designMd, 'utf8');
  const tokensCssBytes = Buffer.byteLength(board.tokensCss, 'utf8');
  return {
    id: board.id,
    name: board.name,
    decidedArtboardId: board.decidedArtboardId,
    prototypeStartArtboardId: board.prototypeStartArtboardId,
    designSkillId: board.designSkillId,
    hasDesignMd: board.designMd.trim().length > 0,
    designMdBytes,
    hasTokensCss: board.tokensCss.trim().length > 0,
    tokensCssBytes,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
  };
}

export function projectArtboardSummary(artboard: Artboard) {
  return {
    id: artboard.id,
    boardId: artboard.boardId,
    ...(artboard.pageId !== undefined ? { pageId: artboard.pageId } : {}),
    title: artboard.title,
    width: artboard.width,
    height: artboard.height,
    viewportPreset: artboard.viewportPreset,
    status: artboard.status,
    x: artboard.x,
    y: artboard.y,
    hasTokensCss: typeof artboard.tokensCss === 'string' && artboard.tokensCss.trim().length > 0,
    tweakControlCount: artboard.tweakControls.length,
    htmlBytes: Buffer.byteLength(artboard.html, 'utf8'),
    currentVersionId: artboard.currentVersionId,
    updatedAt: artboard.updatedAt,
  };
}

export function projectReferenceSummary(ref: BoardReference) {
  return {
    id: ref.id,
    boardId: ref.boardId,
    filename: ref.filename,
    role: ref.role,
    kind: ref.kind,
    mimeType: ref.mimeType,
    bytes: ref.bytes,
    status: ref.status,
    statusNote: ref.statusNote,
    hasExtractedText: typeof ref.extractedText === 'string' && ref.extractedText.length > 0,
    extractedTextChars: ref.extractedText?.length ?? 0,
    previewPageCount: ref.previewAssetKeys.length,
    createdAt: ref.createdAt,
  };
}

function computeActionableNextAction(
  board: Board | null,
  audit: ArtboardAuditReport,
  isScreenshotFrame: boolean,
): string | undefined {
  if (isScreenshotFrame) {
    return undefined;
  }
  const errorCount = audit.issues.filter((i) => i.severity === 'error').length;
  if (errorCount > 0) {
    return `Fix ${errorCount} blocking audit error(s) via update_artboard.`;
  }
  const warnCount = audit.issues.filter((i) => i.severity === 'warn').length;
  if (warnCount > 0) {
    return `Resolve ${warnCount} audit warning(s) via update_artboard or inspect_artboard.`;
  }
  const missingDesignSystem =
    board?.designSkillId !== 'neutral' &&
    (!board || (board.designMd.trim().length === 0 && board.tokensCss.trim().length === 0));
  if (missingDesignSystem) {
    return 'Lock board design system via design_system (update, import_tokens, scan_codebase, or apply_skill).';
  }
  return undefined;
}

export function buildMcpVisionContext(deps: ResolvedCanvasMcpDeps): VisionWorkspaceContext {
  return {
    workspaceId: deps.workspaceId,
    workspaceKind: deps.workspaceKind,
    workspacePlan: deps.workspacePlan,
    workspaceRole: deps.workspaceRole,
  };
}

export async function buildArtboardWriteResponse(
  deps: ResolvedCanvasMcpDeps,
  params: {
    artboard: Artboard;
    shouldCapture: boolean;
    fullRes?: boolean;
    isScreenshotFrame: boolean;
  },
) {
  const { store, screenshotRenderer, getBaseUrl } = deps;
  const { artboard, shouldCapture, fullRes = false, isScreenshotFrame } = params;
  const board = await store.getBoard(artboard.boardId);

  let audit = auditArtboardStatic(artboard, board?.tokensCss ?? '', {
    neutralSkill: board?.designSkillId === 'neutral',
  });
  let imageBytes: Uint8Array | undefined;
  let mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | undefined;

  if (shouldCapture) {
    const captured = await captureArtboardScreenshot(
      store,
      screenshotRenderer,
      getBaseUrl,
      artboard.id,
      {
        includeScreenshot: true,
        domAudit: true,
        fullPage: false,
        fullRes,
        timeoutMs: AUTO_SCREENSHOT_TIMEOUT_MS,
        assetStore: deps.assetStore,
        visionContext: buildMcpVisionContext(deps),
        visionRateLimiter: deps.rateLimiter,
      },
      undefined,
      deps.runtimeConfig,
    );
    audit = captured.report;
    imageBytes = captured.imageBytes;
    mimeType = captured.mimeType;
  }

  const nextAction = computeActionableNextAction(board, audit, isScreenshotFrame);
  const payload = {
    artboardSummary: projectArtboardSummary(artboard),
    audit,
    ...(nextAction ? { nextAction } : {}),
  };

  const content: Array<
    { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
  > = [
    {
      type: 'text',
      text: JSON.stringify(payload),
    },
  ];
  if (imageBytes && mimeType) {
    content.push({
      type: 'image',
      data: Buffer.from(imageBytes).toString('base64'),
      mimeType,
    });
  }
  return { content };
}

/** Palette of an image reference (or a PDF's first preview page); null when the format can't be decoded. */
export async function loadReferencePalette(
  assetStore: AssetStore,
  ref: BoardReference,
): Promise<ImagePalette | null> {
  const binary = await loadReferenceVisualBinary(assetStore, ref);
  const img = binary ? decodeImage(binary.bytes, binary.mimeType) : null;
  return img ? extractPalette(img) : null;
}

export async function loadReferenceVisualBinary(
  assetStore: AssetStore,
  ref: BoardReference,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  if (ref.kind === 'image') {
    if (!ref.assetKey) {
      return null;
    }
    return assetStore.get(ref.assetKey);
  }
  if (ref.kind === 'pdf') {
    for (const key of ref.previewAssetKeys) {
      const pageBin = await assetStore.get(key);
      if (pageBin) {
        return pageBin;
      }
    }
    return null;
  }
  return null;
}
