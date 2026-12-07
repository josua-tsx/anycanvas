import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { TokenImportError } from '../../shared/token-importer.js';
import {
  type Artboard,
  type BoardReference,
  DEFAULT_HOST,
  DEFAULT_PORT,
  StoreError,
} from '../../shared/types.js';
import type { AgentActivityTracker } from '../agent-activity.js';
import { type AssetStore, LocalDiskAssetStore } from '../asset-store.js';
import { AssetError } from '../assets.js';
import { CodebaseScanError } from '../codebase-scanner.js';
import { DesignMdFileError } from '../design-md-file.js';
import { PdfError } from '../pdf.js';
import { buildArtboardCritique, captureArtboardScreenshot } from '../quality-service.js';
import { LocalChromiumRenderer, type ScreenshotRenderer } from '../screenshot-renderer.js';
import type { CanvasStore } from '../store/canvas-store.js';

export interface CanvasMcpDeps {
  store: CanvasStore;
  assetStore?: AssetStore;
  screenshotRenderer?: ScreenshotRenderer;
  getBaseUrl?: () => string;
  agentActivity?: AgentActivityTracker;
  requestClientName?: string | null;
}

export interface ResolvedCanvasMcpDeps {
  store: CanvasStore;
  assetStore: AssetStore;
  screenshotRenderer: ScreenshotRenderer;
  getBaseUrl: () => string;
  agentActivity?: AgentActivityTracker;
  requestClientName: string | null;
}

export const AUTO_SCREENSHOT_TIMEOUT_MS = 10_000;

export const viewportPresetSchema = z.enum(['desktop', 'tablet', 'mobile']);

export const sourceSchema = z
  .object({
    agent: z.string().optional(),
    model: z.string().optional(),
  })
  .optional();

export const tweakControlTargetSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('css-var'),
    name: z.string(),
  }),
  z.object({
    type: z.literal('data-attr'),
    name: z.string(),
  }),
]);

const tweakControlBaseFields = {
  id: z.string(),
  label: z.string(),
  group: z.string().optional(),
  target: tweakControlTargetSchema,
  value: z.string(),
  defaultValue: z.string(),
};

export const tweakControlSchema = z.discriminatedUnion('kind', [
  z.object({
    ...tweakControlBaseFields,
    kind: z.literal('slider'),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    unit: z.string().optional(),
  }),
  z.object({
    ...tweakControlBaseFields,
    kind: z.literal('color'),
  }),
  z.object({
    ...tweakControlBaseFields,
    kind: z.literal('select'),
    options: z.array(
      z.object({
        label: z.string(),
        value: z.string(),
      }),
    ),
  }),
  z.object({
    ...tweakControlBaseFields,
    kind: z.literal('toggle'),
    onValue: z.string(),
    offValue: z.string(),
  }),
]);

function isCanvasMcpDeps(input: CanvasStore | CanvasMcpDeps): input is CanvasMcpDeps {
  return 'store' in input;
}

export function resolveMcpDeps(storeOrDeps: CanvasStore | CanvasMcpDeps): ResolvedCanvasMcpDeps {
  const deps = isCanvasMcpDeps(storeOrDeps) ? storeOrDeps : { store: storeOrDeps };
  return {
    store: deps.store,
    assetStore:
      deps.assetStore ?? new LocalDiskAssetStore(join(homedir(), '.open-canvas', 'assets')),
    screenshotRenderer: deps.screenshotRenderer ?? new LocalChromiumRenderer(),
    getBaseUrl: deps.getBaseUrl ?? (() => `http://${DEFAULT_HOST}:${DEFAULT_PORT}`),
    agentActivity: deps.agentActivity,
    requestClientName: deps.requestClientName ?? null,
  };
}

export function okResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

export function errorResult(err: unknown) {
  if (
    err instanceof StoreError ||
    err instanceof AssetError ||
    err instanceof TokenImportError ||
    err instanceof DesignMdFileError ||
    err instanceof CodebaseScanError ||
    err instanceof PdfError
  ) {
    return {
      isError: true,
      content: [
        { type: 'text' as const, text: JSON.stringify({ error: err.message, code: err.code }) },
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

export async function buildArtboardWriteResponse(
  deps: ResolvedCanvasMcpDeps,
  params: {
    artboard: Artboard;
    shouldCapture: boolean;
    isScreenshotFrame: boolean;
  },
) {
  const { store, screenshotRenderer, getBaseUrl } = deps;
  const { artboard, shouldCapture, isScreenshotFrame } = params;
  const [board, references] = await Promise.all([
    store.getBoard(artboard.boardId),
    store.listBoardReferences(artboard.boardId),
  ]);

  let audit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
  let pngBytes: Uint8Array | undefined;

  if (shouldCapture) {
    const captured = await captureArtboardScreenshot(
      store,
      screenshotRenderer,
      getBaseUrl,
      artboard.id,
      false,
      AUTO_SCREENSHOT_TIMEOUT_MS,
    );
    audit = captured.report;
    pngBytes = captured.pngBytes;
  }

  const critique = buildArtboardCritique({
    board,
    references,
    audit,
    isScreenshotFrame,
  });

  const content: Array<
    { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
  > = [
    {
      type: 'text',
      text: JSON.stringify({ artboard, audit, critique }),
    },
  ];
  if (pngBytes) {
    content.push({
      type: 'image',
      data: Buffer.from(pngBytes).toString('base64'),
      mimeType: 'image/png',
    });
  }
  return { content };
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
