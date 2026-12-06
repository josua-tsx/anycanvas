import { extname } from 'node:path';
import { auditArtboardStatic, foldDomAuditMetrics } from '../shared/artboard-audit.js';
import { getDesignPreset } from '../shared/design-presets.js';
import { buildArtboardSrcdoc } from '../shared/html-runtime.js';
import {
  mergeImportedTokens,
  parseDesignTokens,
  TokenImportError,
  type TokenImportFormat,
} from '../shared/token-importer.js';
import {
  MAX_BINARY_ASSET_BYTES,
  MAX_BOARD_TEXT_BYTES,
  MAX_PDF_PREVIEW_PAGES,
  StoreError,
  type ArtboardAuditReport,
  type ArtboardCritiquePayload,
  type Board,
  type BoardFont,
  type BoardFontFormat,
  type BoardFontStyle,
  type BoardReference,
  type BoardReferenceRole,
} from '../shared/types.js';
import type { AssetStore, SupportedBinaryExt } from './asset-store.js';
import { AssetError } from './assets.js';
import { readValidatedUtf8TextFile } from './design-md-file.js';
import { extractPdfText } from './pdf.js';
import type { ScreenshotRenderer } from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';

const GENERIC_DATA_URL_RE = /^data:([^;,]+)?(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i;

const IMAGE_EXT_MAP: Record<string, { ext: SupportedBinaryExt; mime: string }> = {
  '.png': { ext: 'png', mime: 'image/png' },
  '.jpg': { ext: 'jpg', mime: 'image/jpeg' },
  '.jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  '.webp': { ext: 'webp', mime: 'image/webp' },
  '.gif': { ext: 'gif', mime: 'image/gif' },
};

const DOC_MIME_MAP: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

const FONT_EXT_MAP: Record<string, { format: BoardFontFormat; mime: string }> = {
  '.woff2': { format: 'woff2', mime: 'font/woff2' },
  '.ttf': { format: 'ttf', mime: 'font/ttf' },
  '.otf': { format: 'otf', mime: 'font/otf' },
};

function decodeBase64DataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const match = GENERIC_DATA_URL_RE.exec(dataUrl.trim());
  if (!match) {
    throw new AssetError('INVALID_ASSET', 'Payload must be a valid base64 data URL');
  }
  const mime = (match[1] ?? 'application/octet-stream').toLowerCase();
  const base64Body = match[2]!.replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.byteLength === 0) {
    throw new AssetError('INVALID_ASSET', 'Decoded file payload is empty');
  }
  if (buffer.byteLength > MAX_BINARY_ASSET_BYTES) {
    throw new AssetError(
      'PAYLOAD_TOO_LARGE',
      `File exceeds ${MAX_BINARY_ASSET_BYTES} bytes (got ${buffer.byteLength} bytes)`,
    );
  }
  return { mime, bytes: new Uint8Array(buffer) };
}

export async function applyPresetToBoard(
  store: CanvasStore,
  boardId: string,
  presetId: string,
): Promise<Board> {
  const preset = getDesignPreset(presetId);
  if (!preset) {
    throw new StoreError('NOT_FOUND', `Design preset not found: ${presetId}`);
  }
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }
  return store.updateBoard(boardId, {
    designMd: preset.designMd,
    tokensCss: preset.tokensCss,
  });
}

export async function importTokensIntoBoard(
  store: CanvasStore,
  boardId: string,
  input: { content?: unknown; format?: unknown; localPath?: unknown },
): Promise<{ board: Board; importedCount: number; tokens: Record<string, string> }> {
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }

  let rawContent: string;
  if (typeof input.content === 'string') {
    rawContent = input.content;
  } else if (typeof input.localPath === 'string') {
    rawContent = await readValidatedUtf8TextFile(input.localPath, 'Design tokens file');
  } else {
    throw new TokenImportError(
      'INVALID_INPUT',
      'Provide raw `content` or a regular local file `localPath` to import tokens.',
    );
  }

  const format =
    input.format === 'css' ||
    input.format === 'tailwind' ||
    input.format === 'json' ||
    input.format === 'auto'
      ? (input.format as TokenImportFormat)
      : 'auto';

  const tokens = parseDesignTokens(rawContent, format);
  const mergedCss = mergeImportedTokens(board.tokensCss, tokens);
  const updated = await store.updateBoard(boardId, { tokensCss: mergedCss });
  return {
    board: updated,
    importedCount: Object.keys(tokens).length,
    tokens,
  };
}

export async function ingestBoardReference(
  store: CanvasStore,
  assetStore: AssetStore,
  screenshotRenderer: ScreenshotRenderer,
  boardId: string,
  input: { dataUrl?: unknown; text?: unknown; filename?: unknown; role?: unknown },
): Promise<BoardReference> {
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }

  if (typeof input.filename !== 'string' || input.filename.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'filename must be a non-empty string');
  }
  const filename = input.filename.trim();
  const ext = extname(filename).toLowerCase();
  const role = (typeof input.role === 'string' ? input.role : 'other') as BoardReferenceRole;

  const docMime = DOC_MIME_MAP[ext];
  if (docMime) {
    let textContent: string;
    let byteLength: number;
    if (typeof input.text === 'string') {
      textContent = input.text;
      byteLength = Buffer.byteLength(textContent, 'utf8');
    } else if (typeof input.dataUrl === 'string') {
      const decoded = decodeBase64DataUrl(input.dataUrl);
      if (decoded.bytes.byteLength > MAX_BOARD_TEXT_BYTES) {
        throw new StoreError(
          'PAYLOAD_TOO_LARGE',
          `Document reference exceeds ${MAX_BOARD_TEXT_BYTES} bytes`,
        );
      }
      try {
        textContent = new TextDecoder('utf-8', { fatal: true }).decode(decoded.bytes);
      } catch {
        throw new StoreError('VALIDATION_ERROR', `Document ${filename} is not valid UTF-8`);
      }
      byteLength = decoded.bytes.byteLength;
    } else {
      throw new StoreError(
        'VALIDATION_ERROR',
        'Document references require UTF-8 `text` or a base64 `dataUrl`',
      );
    }

    if (byteLength > MAX_BOARD_TEXT_BYTES) {
      throw new StoreError(
        'PAYLOAD_TOO_LARGE',
        `Document reference exceeds ${MAX_BOARD_TEXT_BYTES} bytes`,
      );
    }
    if (byteLength === 0) {
      throw new StoreError('VALIDATION_ERROR', 'Document reference cannot be empty');
    }

    return store.createBoardReference({
      boardId,
      filename,
      role,
      kind: 'doc',
      mimeType: docMime,
      bytes: byteLength,
      assetKey: null,
      extractedText: textContent,
      previewAssetKeys: [],
      status: 'ready',
    });
  }

  if (typeof input.dataUrl !== 'string') {
    throw new AssetError(
      'INVALID_ASSET',
      'Image and PDF references require a base64 `dataUrl`',
    );
  }
  const decoded = decodeBase64DataUrl(input.dataUrl);

  const imageInfo = IMAGE_EXT_MAP[ext];
  if (imageInfo) {
    const stored = await assetStore.put(decoded.bytes, imageInfo.mime, imageInfo.ext);
    return store.createBoardReference({
      boardId,
      filename,
      role,
      kind: 'image',
      mimeType: stored.mimeType,
      bytes: stored.bytes,
      assetKey: stored.assetKey,
      extractedText: null,
      previewAssetKeys: [],
      status: 'ready',
    });
  }

  if (ext === '.pdf') {
    const extracted = await extractPdfText(decoded.bytes);
    const storedPdf = await assetStore.put(decoded.bytes, 'application/pdf', 'pdf');

    const previewAssetKeys: string[] = [];
    let status: 'ready' | 'degraded' = 'ready';
    let statusNote: string | null = null;

    try {
      const available = await screenshotRenderer.isAvailable();
      if (!available) {
        status = 'degraded';
        statusNote = 'Headless Chromium unavailable; stored extracted PDF text only.';
      } else {
        const pagePngs = await screenshotRenderer.renderPdfPages(
          decoded.bytes,
          MAX_PDF_PREVIEW_PAGES,
        );
        for (const pngBytes of pagePngs) {
          const storedPage = await assetStore.put(pngBytes, 'image/png', 'png');
          previewAssetKeys.push(storedPage.assetKey);
        }
      }
    } catch (err) {
      status = 'degraded';
      statusNote =
        err instanceof Error
          ? `PDF page preview rendering degraded: ${err.message}`
          : 'PDF page preview rendering degraded.';
    }

    return store.createBoardReference({
      boardId,
      filename,
      role,
      kind: 'pdf',
      mimeType: 'application/pdf',
      bytes: storedPdf.bytes,
      assetKey: storedPdf.assetKey,
      extractedText: extracted.text,
      previewAssetKeys,
      status,
      statusNote,
    });
  }

  throw new AssetError(
    'INVALID_ASSET',
    `Unsupported reference file type "${ext || filename}". Allowed: png, jpg, webp, gif, pdf, md, txt, css, json, svg.`,
  );
}

export async function ingestBoardFont(
  store: CanvasStore,
  assetStore: AssetStore,
  boardId: string,
  input: {
    dataUrl?: unknown;
    filename?: unknown;
    family?: unknown;
    weight?: unknown;
    style?: unknown;
  },
): Promise<BoardFont> {
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }
  if (typeof input.filename !== 'string' || input.filename.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'filename must be a non-empty string');
  }
  if (typeof input.family !== 'string' || input.family.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'family must be a non-empty string');
  }
  if (typeof input.dataUrl !== 'string') {
    throw new AssetError('INVALID_ASSET', 'Font upload requires a base64 dataUrl');
  }

  const ext = extname(input.filename.trim()).toLowerCase();
  const fontInfo = FONT_EXT_MAP[ext];
  if (!fontInfo) {
    throw new AssetError(
      'INVALID_ASSET',
      `Unsupported font extension "${ext}". Expected .woff2, .ttf, or .otf.`,
    );
  }

  const decoded = decodeBase64DataUrl(input.dataUrl);
  const stored = await assetStore.put(decoded.bytes, fontInfo.mime, fontInfo.format);

  return store.createBoardFont({
    boardId,
    family: input.family,
    format: fontInfo.format,
    weight: typeof input.weight === 'string' ? input.weight : undefined,
    style: input.style === 'italic' || input.style === 'normal' ? (input.style as BoardFontStyle) : undefined,
    assetKey: stored.assetKey,
    bytes: stored.bytes,
  });
}

export async function captureArtboardScreenshot(
  store: CanvasStore,
  screenshotRenderer: ScreenshotRenderer,
  getBaseUrl: () => string,
  artboardId: string,
  fullPage = true,
  timeoutMs?: number,
): Promise<{ report: ArtboardAuditReport; pngBytes?: Uint8Array }> {
  const artboard = await store.getArtboard(artboardId);
  if (!artboard) {
    throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
  }
  const board = await store.getBoard(artboard.boardId);
  const boardTokensCss = board?.tokensCss ?? '';
  const boardFonts = await store.listBoardFonts(artboard.boardId);
  const staticReport = auditArtboardStatic(artboard, boardTokensCss);

  const serverOrigin = getBaseUrl();
  const srcdoc = buildArtboardSrcdoc({
    artboardId: artboard.id,
    html: artboard.html,
    boardTokensCss,
    artboardTokensCss: artboard.tokensCss,
    boardFonts,
    vendorBaseUrl: serverOrigin,
    pauseAnimations: true,
  });

  let result;
  try {
    result = await screenshotRenderer.captureHtml({
      html: srcdoc,
      width: artboard.width,
      height: artboard.height,
      fullPage,
      serverOrigin,
      timeoutMs,
    });
  } catch (err) {
    return {
      report: {
        ...staticReport,
        mode: 'static_fallback',
        fallbackReason: err instanceof Error ? err.message : String(err),
      },
    };
  }

  if (result.mode === 'static_fallback' || !result.pngBytes || !result.domMetrics) {
    return {
      report: {
        ...staticReport,
        mode: 'static_fallback',
        fallbackReason: result.fallbackReason ?? 'Headless Chromium unavailable.',
      },
    };
  }

  const folded = foldDomAuditMetrics(staticReport, result.domMetrics);
  return {
    report: folded,
    pngBytes: result.pngBytes,
  };
}

export interface BuildArtboardCritiqueInput {
  board: Pick<Board, 'designMd' | 'tokensCss'> | null;
  references: readonly Pick<
    BoardReference,
    'id' | 'kind' | 'status' | 'assetKey' | 'previewAssetKeys'
  >[];
  audit: ArtboardAuditReport;
  isScreenshotFrame?: boolean;
}

/**
 * Builds a structured visual-critique rubric and recommended next action from board state and audit results.
 */
export function buildArtboardCritique({
  board,
  references,
  audit,
  isScreenshotFrame = false,
}: BuildArtboardCritiqueInput): ArtboardCritiquePayload {
  const missingDesignSystem =
    !board || (board.designMd.trim().length === 0 && board.tokensCss.trim().length === 0);

  const referenceIds = references
    .filter(
      (r) =>
        (r.kind === 'image' && Boolean(r.assetKey)) ||
        (r.kind === 'pdf' && r.previewAssetKeys.length > 0),
    )
    .map((r) => r.id);

  const rubric: string[] = [
    'Verify visual hierarchy, spacing rhythm, and balanced viewport fill in the rendered PNG.',
    'Confirm WCAG AA contrast across solid surfaces, cards, badges, and CSS linear-gradient bands.',
    'Ensure all colors and fonts consume semantic :root CSS tokens with realistic domain copy.',
  ];
  if (referenceIds.length > 0) {
    rubric.push(
      'Run `compare_with_reference` to visually diff palette, typography, and layout fidelity against attached board references.',
    );
  }

  const errorCount = audit.issues.filter((i) => i.severity === 'error').length;
  const warnCount = audit.issues.filter((i) => i.severity === 'warn').length;

  let nextAction: string;
  if (isScreenshotFrame) {
    nextAction = 'Pasted screenshot reference frame saved; no HTML critique fixes required.';
  } else if (errorCount > 0) {
    nextAction = `Fix ${errorCount} blocking audit error(s) via update_artboard before presenting this artboard.`;
  } else if (warnCount > 0) {
    nextAction = `Review the rendered screenshot and resolve ${warnCount} audit warning(s) via update_artboard to sharpen craft.`;
  } else if (missingDesignSystem) {
    nextAction =
      'Establish the board design system (update_design_system, import_design_tokens, or apply_design_preset) so tokens and DESIGN.md are locked.';
  } else if (referenceIds.length > 0) {
    nextAction =
      'Inspect the returned screenshot and run compare_with_reference to confirm fidelity against attached board references.';
  } else {
    nextAction =
      'Inspect the returned screenshot to verify visual craft, then push contrasting variants or run export_handoff if approved.';
  }

  return {
    rubric,
    nextAction,
    referenceIds,
    missingDesignSystem,
  };
}
