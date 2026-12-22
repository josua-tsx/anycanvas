import { constants, promises as fsPromises } from 'node:fs';
import { extname } from 'node:path';
import { auditArtboardStatic, foldDomAuditMetrics } from '../shared/artboard-audit.js';
import {
  extractRootCssVariables,
  extractStyleBlocksFromHtml,
  serializeRootTokensCss,
  upsertRootCssVariables,
} from '../shared/css-tokens.js';
import { getDesignSkill } from '../shared/design-skills.js';
import { renderArtboardDocument } from '../shared/html-runtime.js';
import {
  mergeImportedTokens,
  parseDesignTokens,
  TokenImportError,
  type TokenImportFormat,
} from '../shared/token-importer.js';
import {
  type ArtboardAuditReport,
  type Board,
  type BoardFont,
  type BoardFontFormat,
  type BoardFontStyle,
  type BoardReference,
  type BoardReferenceRole,
  type CodebaseScanResult,
  type DesignSystemApplyMode,
  MAX_BINARY_ASSET_BYTES,
  MAX_BOARD_TEXT_BYTES,
  MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
  MAX_PDF_PREVIEW_PAGES,
  type PromotedSystemPreview,
  StoreError,
} from '../shared/types.js';
import {
  type AssetStore,
  type StoredAsset,
  type SupportedBinaryExt,
  validateBinaryMagicBytes,
} from './asset-store.js';
import { AssetError, decodeBase64DataUrl } from './assets.js';
import { scanCodebaseDesignSystem } from './codebase-scanner.js';
import { readValidatedUtf8TextFile } from './design-md-file.js';
import { decodeImage, encodeJpeg, encodePng, isCorruptImage, splitGrid } from './image-pixels.js';
import { extractPdfText } from './pdf.js';
import type { SlidingWindowRateLimiter } from './rate-limit.js';
import { assertCapability, type ServerRuntimeConfig } from './runtime-config.js';
import {
  DEFAULT_CHECKPOINT_MAX_WIDTH,
  DEFAULT_JPEG_QUALITY,
  type InlineCaptureAsset,
  type ScreenshotRenderer,
} from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';
import { VIRTUAL_VISION_ORIGIN } from './vision/chromium-engine.js';
import {
  collectInlineCaptureAssets,
  resolveVisionAccess,
  rewriteConfiguredAssetOriginsForVision,
  type VisionWorkspaceContext,
} from './vision-access.js';
import { putWorkspaceAsset, type WorkspaceAssetQuotaContext } from './workspace-quota.js';

const IMAGE_EXT_MAP: Record<string, { ext: SupportedBinaryExt; mime: string }> = {
  '.png': { ext: 'png', mime: 'image/png' },
  '.jpg': { ext: 'jpg', mime: 'image/jpeg' },
  '.jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  '.webp': { ext: 'webp', mime: 'image/webp' },
  '.gif': { ext: 'gif', mime: 'image/gif' },
};

const IMAGE_MIME_MAP: Record<string, { ext: SupportedBinaryExt; mime: string }> = {
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
  'image/gif': { ext: 'gif', mime: 'image/gif' },
};

export async function readValidatedBinaryFile(filePath: string): Promise<Uint8Array> {
  const trimmedPath = filePath.trim();
  if (trimmedPath.length === 0) {
    throw new AssetError('INVALID_ASSET', 'localPath must be a non-empty string');
  }

  let fh: fsPromises.FileHandle;
  try {
    fh = await fsPromises.open(trimmedPath, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new AssetError('INVALID_ASSET', `Asset file not found: ${trimmedPath}`);
    }
    if (code === 'EISDIR') {
      throw new AssetError('INVALID_ASSET', `Asset path is a directory: ${trimmedPath}`);
    }
    throw new AssetError(
      'INVALID_ASSET',
      `Failed to open asset file (${trimmedPath}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const stats = await fh.stat();
    if (!stats.isFile()) {
      throw new AssetError('INVALID_ASSET', `Asset path must be a regular file: ${trimmedPath}`);
    }
    if (stats.size === 0) {
      throw new AssetError('INVALID_ASSET', `Asset file is empty: ${trimmedPath}`);
    }
    if (stats.size > MAX_BINARY_ASSET_BYTES) {
      throw new AssetError(
        'PAYLOAD_TOO_LARGE',
        `Asset exceeds ${MAX_BINARY_ASSET_BYTES} bytes (got ${stats.size} bytes)`,
      );
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const chunkSize = 64 * 1024;
    while (true) {
      const buf = Buffer.allocUnsafe(chunkSize);
      const { bytesRead } = await fh.read(buf, 0, chunkSize, null);
      if (bytesRead === 0) {
        break;
      }
      totalBytes += bytesRead;
      if (totalBytes > MAX_BINARY_ASSET_BYTES) {
        throw new AssetError('PAYLOAD_TOO_LARGE', `Asset exceeds ${MAX_BINARY_ASSET_BYTES} bytes`);
      }
      chunks.push(buf.subarray(0, bytesRead));
    }
    return new Uint8Array(Buffer.concat(chunks, totalBytes));
  } finally {
    await fh.close();
  }
}

/**
 * Stores a local image file or base64 data URL into AssetStore so artboards
 * can reference it directly via `/oc-assets/<assetKey>`.
 */
export async function uploadBinaryAsset(
  assetStore: AssetStore,
  input: { localPath?: unknown; dataUrl?: unknown; filename?: unknown },
  runtimeConfig?: ServerRuntimeConfig,
  quota?: WorkspaceAssetQuotaContext,
): Promise<StoredAsset> {
  if (runtimeConfig && input.localPath !== undefined && input.localPath !== null) {
    assertCapability(
      runtimeConfig,
      'localFs',
      'Uploading binary assets from localPath',
      'Pass the file as a base64 `dataUrl` instead.',
    );
  }
  const hasLocalPath = typeof input.localPath === 'string' && input.localPath.trim().length > 0;
  const hasDataUrl = typeof input.dataUrl === 'string' && input.dataUrl.trim().length > 0;

  if (hasLocalPath && hasDataUrl) {
    throw new AssetError('INVALID_ASSET', 'Provide either localPath or dataUrl, not both.');
  }
  if (!hasLocalPath && !hasDataUrl) {
    throw new AssetError('INVALID_ASSET', 'Provide localPath or dataUrl to upload an asset.');
  }

  const hintName =
    typeof input.filename === 'string' && input.filename.trim().length > 0
      ? input.filename.trim()
      : hasLocalPath
        ? (input.localPath as string).trim()
        : '';
  const extFromName = extname(hintName).toLowerCase();

  if (hasLocalPath) {
    const info = IMAGE_EXT_MAP[extFromName];
    if (!info) {
      throw new AssetError(
        'INVALID_ASSET',
        `Unsupported image extension "${extFromName || hintName}". Allowed: png, jpg, jpeg, webp, gif.`,
      );
    }
    const bytes = await readValidatedBinaryFile(input.localPath as string);
    validateBinaryMagicBytes(bytes, info.ext);
    assertImageDecodes(bytes, info.mime);
    return putWorkspaceAsset(assetStore, bytes, info.mime, info.ext, quota);
  }

  const decoded = decodeBase64DataUrl(input.dataUrl);
  const info = IMAGE_EXT_MAP[extFromName] ?? IMAGE_MIME_MAP[decoded.mime];
  if (!info) {
    throw new AssetError(
      'INVALID_ASSET',
      `Unsupported image type "${extFromName || decoded.mime}". Allowed: png, jpg, jpeg, webp, gif.`,
    );
  }
  validateBinaryMagicBytes(decoded.bytes, info.ext);
  assertImageDecodes(decoded.bytes, info.mime);
  return putWorkspaceAsset(assetStore, decoded.bytes, info.mime, info.ext, quota);
}

function assertImageDecodes(bytes: Uint8Array, mime: string): void {
  if (isCorruptImage(bytes, mime)) {
    throw new AssetError(
      'CORRUPT_IMAGE',
      'Image data is corrupt or truncated and does not decode. Re-encode it from the original file.',
    );
  }
}

/** Stores raw image bytes (type sniffed from the file signature), as posted to an upload link. */
export async function uploadRawImage(
  assetStore: AssetStore,
  bytes: Uint8Array,
  quota?: WorkspaceAssetQuotaContext,
): Promise<StoredAsset> {
  for (const info of Object.values(IMAGE_MIME_MAP)) {
    try {
      validateBinaryMagicBytes(bytes, info.ext);
    } catch (err) {
      if (err instanceof AssetError && err.code === 'INVALID_ASSET') continue;
      throw err;
    }
    assertImageDecodes(bytes, info.mime);
    return putWorkspaceAsset(assetStore, bytes, info.mime, info.ext, quota);
  }
  throw new AssetError('INVALID_ASSET', 'Body must be a PNG, JPEG, WebP, or GIF file.');
}

/** Splits an uploaded JPEG/PNG into an n×n grid of tile assets, row by row. */
export async function splitAssetIntoGrid(
  assetStore: AssetStore,
  source: StoredAsset,
  grid: unknown,
  quota?: WorkspaceAssetQuotaContext,
): Promise<StoredAsset[]> {
  if (typeof grid !== 'number' || !Number.isInteger(grid) || grid < 2 || grid > 4) {
    throw new StoreError('VALIDATION_ERROR', 'grid must be an integer from 2 to 4');
  }
  if (source.mimeType !== 'image/png' && source.mimeType !== 'image/jpeg') {
    throw new AssetError('INVALID_ASSET', 'grid splitting supports PNG and JPEG images only.');
  }
  const binary = await assetStore.get(source.assetKey);
  const img = binary ? decodeImage(binary.bytes, binary.mimeType) : null;
  if (!img) {
    throw new AssetError('CORRUPT_IMAGE', 'grid splitting could not decode this image.');
  }
  const isPng = source.mimeType === 'image/png';
  const tiles: StoredAsset[] = [];
  for (const tile of splitGrid(img, grid)) {
    tiles.push(
      await putWorkspaceAsset(
        assetStore,
        isPng ? encodePng(tile) : encodeJpeg(tile, 90),
        isPng ? 'image/png' : 'image/jpeg',
        isPng ? 'png' : 'jpg',
        quota,
      ),
    );
  }
  return tiles;
}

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

function splitMarkdownSections(markdown: string): {
  preamble: string;
  sections: Array<{ heading: string; normalized: string; block: string }>;
} {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const preambleLines: string[] = [];
  const sections: Array<{ heading: string; normalized: string; block: string }> = [];
  let currentHeading: string | null = null;
  let currentLines: string[] = [];

  for (const line of lines) {
    const headingMatch = /^##\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      if (currentHeading !== null) {
        sections.push({
          heading: currentHeading,
          normalized: currentHeading.toLowerCase().replace(/\s+/g, ' ').trim(),
          block: currentLines.join('\n').trimEnd(),
        });
      }
      currentHeading = headingMatch[1]!;
      currentLines = [line];
    } else if (currentHeading !== null) {
      currentLines.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  if (currentHeading !== null) {
    sections.push({
      heading: currentHeading,
      normalized: currentHeading.toLowerCase().replace(/\s+/g, ' ').trim(),
      block: currentLines.join('\n').trimEnd(),
    });
  }

  return {
    preamble: preambleLines.join('\n').trim(),
    sections,
  };
}

/**
 * Idempotently merges incoming DESIGN.md content by appending only missing `##` sections
 * (or skipping identical headless body text) and enforcing MAX_BOARD_TEXT_BYTES.
 */
export function mergeDesignMd(existing: string, incoming: string): string {
  const existingTrimmed = existing.trim();
  const incomingTrimmed = incoming.trim();
  if (incomingTrimmed.length === 0) {
    return existing;
  }
  if (existingTrimmed.length === 0) {
    if (Buffer.byteLength(incomingTrimmed, 'utf8') > MAX_BOARD_TEXT_BYTES) {
      throw new StoreError(
        'PAYLOAD_TOO_LARGE',
        `Merged DESIGN.md exceeds ${MAX_BOARD_TEXT_BYTES} bytes`,
      );
    }
    return incomingTrimmed;
  }

  const existingParsed = splitMarkdownSections(existingTrimmed);
  const incomingParsed = splitMarkdownSections(incomingTrimmed);

  let merged = existingTrimmed;
  if (incomingParsed.sections.length === 0) {
    if (existingTrimmed !== incomingTrimmed && !existingTrimmed.includes(incomingTrimmed)) {
      merged = `${existingTrimmed}\n\n${incomingTrimmed}`;
    }
  } else {
    const existingHeadings = new Set(existingParsed.sections.map((s) => s.normalized));
    const missingBlocks = incomingParsed.sections
      .filter((s) => !existingHeadings.has(s.normalized))
      .map((s) => s.block);

    if (missingBlocks.length > 0) {
      merged = `${existingTrimmed}\n\n${missingBlocks.join('\n\n')}`;
    }
  }

  const byteLength = Buffer.byteLength(merged, 'utf8');
  if (byteLength > MAX_BOARD_TEXT_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `Merged DESIGN.md exceeds ${MAX_BOARD_TEXT_BYTES} bytes (got ${byteLength} bytes)`,
    );
  }
  return merged;
}

function resolveEffectiveMode(
  board: Pick<Board, 'designMd' | 'tokensCss'>,
  mode?: DesignSystemApplyMode,
): DesignSystemApplyMode {
  if (mode === 'merge' || mode === 'replace') {
    return mode;
  }
  const isPopulated = board.designMd.trim().length > 0 || board.tokensCss.trim().length > 0;
  return isPopulated ? 'merge' : 'replace';
}

function mergeTokensStrings(existingCss: string, incomingCss: string): string {
  const entries = extractRootCssVariables(incomingCss);
  if (entries.length === 0) {
    return existingCss;
  }
  const updates: Record<string, string> = {};
  for (const entry of entries) {
    updates[entry.name] = entry.value;
  }
  return upsertRootCssVariables(existingCss, updates);
}

export async function updateBoardDesignSystem(
  store: CanvasStore,
  boardId: string,
  input: { designMd?: string; tokensCss?: string; mode?: DesignSystemApplyMode },
): Promise<Board> {
  if (input.mode !== 'merge') {
    return store.updateBoard(boardId, { designMd: input.designMd, tokensCss: input.tokensCss });
  }
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }
  return store.updateBoard(boardId, {
    designMd:
      input.designMd === undefined ? undefined : mergeDesignMd(board.designMd, input.designMd),
    tokensCss:
      input.tokensCss === undefined
        ? undefined
        : mergeTokensStrings(board.tokensCss, input.tokensCss),
  });
}

export async function applySkillToBoard(
  store: CanvasStore,
  boardId: string,
  skillId: string,
  mode: DesignSystemApplyMode = 'replace',
): Promise<Board> {
  const skill = getDesignSkill(skillId);
  if (!skill) {
    throw new StoreError('NOT_FOUND', `Design skill not found: ${skillId}`);
  }
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }
  if (skill.id === 'neutral') {
    return store.updateBoard(boardId, { designSkillId: 'neutral' });
  }
  const designMd =
    mode === 'merge' ? mergeDesignMd(board.designMd, skill.designMd) : skill.designMd;
  const tokensCss =
    mode === 'merge' ? mergeTokensStrings(board.tokensCss, skill.tokensCss) : skill.tokensCss;
  return store.updateBoard(boardId, {
    designMd,
    tokensCss,
    designSkillId: skill.id,
  });
}

export async function applyPresetToBoard(
  store: CanvasStore,
  boardId: string,
  presetId: string,
  mode: DesignSystemApplyMode = 'replace',
): Promise<Board> {
  return applySkillToBoard(store, boardId, presetId, mode);
}

export async function scanCodebaseIntoBoard(
  store: CanvasStore,
  boardId: string,
  input: { rootPath: unknown; dryRun?: boolean; mode?: DesignSystemApplyMode },
  runtimeConfig?: ServerRuntimeConfig,
): Promise<{ scan: CodebaseScanResult; board: Board }> {
  if (runtimeConfig) {
    assertCapability(runtimeConfig, 'localFs', 'Scanning a local codebase');
  }
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }
  const scan = await scanCodebaseDesignSystem(
    typeof input.rootPath === 'string' ? input.rootPath : '',
  );
  const dryRun = input.dryRun ?? true;
  if (dryRun) {
    return { scan, board };
  }
  const mode = resolveEffectiveMode(board, input.mode);
  const designMd = mode === 'merge' ? mergeDesignMd(board.designMd, scan.designMd) : scan.designMd;
  const tokensCss =
    mode === 'merge' ? mergeTokensStrings(board.tokensCss, scan.tokensCss) : scan.tokensCss;
  const updated = await store.updateBoard(boardId, { designMd, tokensCss });
  return { scan, board: updated };
}

export async function setDecidedArtboard(
  store: CanvasStore,
  boardId: string,
  input: {
    artboardId: string | null;
    promoteSystem?: boolean;
    mode?: DesignSystemApplyMode;
    dryRun?: boolean;
    extraBoardUpdate?: {
      name?: string;
      prototypeStartArtboardId?: string | null;
      designMd?: string;
      tokensCss?: string;
      linkedDesignMdPath?: string | null;
      designSkillId?: Board['designSkillId'];
    };
  },
): Promise<{ board: Board; promotedPreview: PromotedSystemPreview | null }> {
  const board = await store.getBoard(boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
  }

  const promoteSystem = input.promoteSystem === true;
  const dryRun = input.dryRun === true;

  if (input.artboardId === null) {
    if (dryRun) {
      return { board, promotedPreview: null };
    }
    const updated = await store.updateBoard(boardId, {
      ...input.extraBoardUpdate,
      decidedArtboardId: null,
    });
    return { board: updated, promotedPreview: null };
  }

  if (typeof input.artboardId !== 'string' || input.artboardId.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', 'artboardId must be a non-empty string or null');
  }

  const artboard = await store.getArtboard(input.artboardId.trim());
  if (!artboard || artboard.boardId !== boardId) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Artboard ${input.artboardId} does not belong to board ${boardId}`,
    );
  }

  let promotedPreview: PromotedSystemPreview | null = null;
  if (promoteSystem) {
    const tokenMap: Record<string, string> = {};
    for (const styleBlock of extractStyleBlocksFromHtml(artboard.html)) {
      for (const entry of extractRootCssVariables(styleBlock, 'artboard-style')) {
        tokenMap[entry.name] = entry.value;
      }
    }
    if (artboard.tokensCss) {
      for (const entry of extractRootCssVariables(artboard.tokensCss, 'artboard-tokens')) {
        tokenMap[entry.name] = entry.value;
      }
    }
    const extractedTokensCss = serializeRootTokensCss(tokenMap);
    const tokenCount = Object.keys(tokenMap).length;
    const promotedDesignMd = [
      `# Decided Direction — ${artboard.title}`,
      '',
      '## Canonical Anchor',
      `- Promoted from artboard \`${artboard.title}\` (\`${artboard.id}\`, ${artboard.viewportPreset} ${artboard.width}x${artboard.height}).`,
      ...(tokenCount > 0
        ? [`- Extracted ${tokenCount} \`:root\` CSS token(s) into board tokens.`]
        : [
            '- No inline `:root` tokens declared on the decided artboard; preserve existing board palette tokens.',
          ]),
    ].join('\n');

    promotedPreview = {
      designMd: promotedDesignMd,
      tokensCss: extractedTokensCss,
      tokenCount,
    };
  }

  if (dryRun) {
    return { board, promotedPreview };
  }

  const updatePayload: {
    name?: string;
    prototypeStartArtboardId?: string | null;
    decidedArtboardId: string;
    designMd?: string;
    tokensCss?: string;
  } = {
    ...input.extraBoardUpdate,
    decidedArtboardId: artboard.id,
  };

  if (promotedPreview) {
    const mode = resolveEffectiveMode(board, input.mode);
    updatePayload.designMd =
      mode === 'merge'
        ? mergeDesignMd(board.designMd, promotedPreview.designMd)
        : promotedPreview.designMd;
    if (promotedPreview.tokensCss.length > 0) {
      updatePayload.tokensCss =
        mode === 'merge'
          ? mergeTokensStrings(board.tokensCss, promotedPreview.tokensCss)
          : promotedPreview.tokensCss;
    } else if (mode === 'replace') {
      updatePayload.tokensCss = board.tokensCss;
    }
  }

  const updated = await store.updateBoard(boardId, updatePayload);
  return { board: updated, promotedPreview };
}

export async function importTokensIntoBoard(
  store: CanvasStore,
  boardId: string,
  input: { content?: unknown; format?: unknown; localPath?: unknown },
  runtimeConfig?: ServerRuntimeConfig,
): Promise<{ board: Board; importedCount: number; tokens: Record<string, string> }> {
  if (runtimeConfig && input.localPath !== undefined && input.localPath !== null) {
    assertCapability(
      runtimeConfig,
      'localFs',
      'Importing design tokens from localPath',
      'Pass the file text as `content` instead.',
    );
  }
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

export interface RawBoardReferenceInput {
  bytes: Uint8Array;
  filename: string;
  role?: unknown;
}

export interface BoardReferenceVisionOptions {
  visionContext?: VisionWorkspaceContext;
  visionRateLimiter?: SlidingWindowRateLimiter;
}

async function storeDocBoardReference(
  store: CanvasStore,
  boardId: string,
  filename: string,
  role: BoardReferenceRole,
  docMime: string,
  textContent: string,
  byteLength: number,
): Promise<BoardReference> {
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

export async function ingestRawBoardReference(
  store: CanvasStore,
  assetStore: AssetStore,
  screenshotRenderer: ScreenshotRenderer,
  boardId: string,
  input: RawBoardReferenceInput,
  runtimeConfig?: ServerRuntimeConfig,
  quota?: WorkspaceAssetQuotaContext,
  visionOptions?: BoardReferenceVisionOptions,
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
    if (input.bytes.byteLength > MAX_BOARD_TEXT_BYTES) {
      throw new StoreError(
        'PAYLOAD_TOO_LARGE',
        `Document reference exceeds ${MAX_BOARD_TEXT_BYTES} bytes`,
      );
    }
    let textContent: string;
    try {
      textContent = new TextDecoder('utf-8', { fatal: true }).decode(input.bytes);
    } catch {
      throw new StoreError('VALIDATION_ERROR', `Document ${filename} is not valid UTF-8`);
    }
    return storeDocBoardReference(
      store,
      boardId,
      filename,
      role,
      docMime,
      textContent,
      input.bytes.byteLength,
    );
  }

  const imageInfo = IMAGE_EXT_MAP[ext];
  if (imageInfo) {
    validateBinaryMagicBytes(input.bytes, imageInfo.ext);
    assertImageDecodes(input.bytes, imageInfo.mime);
    const stored = await putWorkspaceAsset(
      assetStore,
      input.bytes,
      imageInfo.mime,
      imageInfo.ext,
      quota,
    );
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
    const extracted = await extractPdfText(input.bytes);
    const storedPdf = await putWorkspaceAsset(
      assetStore,
      input.bytes,
      'application/pdf',
      'pdf',
      quota,
    );

    const previewAssetKeys: string[] = [];
    let status: 'ready' | 'degraded' = 'ready';
    let statusNote: string | null = null;

    try {
      const visionAccess = resolveVisionAccess(
        runtimeConfig,
        visionOptions?.visionContext,
        visionOptions?.visionRateLimiter,
      );
      if (!visionAccess.allowed) {
        status = 'degraded';
        statusNote = `${visionAccess.reason} Stored extracted PDF text only.`;
      } else {
        const available = await screenshotRenderer.isAvailable();
        if (!available) {
          status = 'degraded';
          statusNote = 'Headless Chromium unavailable; stored extracted PDF text only.';
        } else {
          const pageJpegs = await screenshotRenderer.renderPdfPages(
            input.bytes,
            MAX_PDF_PREVIEW_PAGES,
          );
          for (const jpegBytes of pageJpegs) {
            const storedPage = await putWorkspaceAsset(
              assetStore,
              jpegBytes,
              'image/jpeg',
              'jpg',
              quota,
            );
            previewAssetKeys.push(storedPage.assetKey);
          }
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

export async function ingestBoardReference(
  store: CanvasStore,
  assetStore: AssetStore,
  screenshotRenderer: ScreenshotRenderer,
  boardId: string,
  input: { dataUrl?: unknown; text?: unknown; filename?: unknown; role?: unknown },
  runtimeConfig?: ServerRuntimeConfig,
  quota?: WorkspaceAssetQuotaContext,
  visionOptions?: BoardReferenceVisionOptions,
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
    if (typeof input.text === 'string') {
      return storeDocBoardReference(
        store,
        boardId,
        filename,
        role,
        docMime,
        input.text,
        Buffer.byteLength(input.text, 'utf8'),
      );
    }
    if (typeof input.dataUrl === 'string') {
      let decoded: ReturnType<typeof decodeBase64DataUrl>;
      try {
        decoded = decodeBase64DataUrl(input.dataUrl, { maxBytes: MAX_BOARD_TEXT_BYTES });
      } catch (err) {
        if (err instanceof AssetError && err.code === 'PAYLOAD_TOO_LARGE') {
          throw new StoreError(
            'PAYLOAD_TOO_LARGE',
            `Document reference exceeds ${MAX_BOARD_TEXT_BYTES} bytes`,
          );
        }
        throw err;
      }
      return ingestRawBoardReference(
        store,
        assetStore,
        screenshotRenderer,
        boardId,
        { bytes: decoded.bytes, filename, role },
        runtimeConfig,
        quota,
        visionOptions,
      );
    }
    throw new StoreError(
      'VALIDATION_ERROR',
      'Document references require UTF-8 `text` or a base64 `dataUrl`',
    );
  }

  if (typeof input.dataUrl !== 'string') {
    throw new AssetError('INVALID_ASSET', 'Image and PDF references require a base64 `dataUrl`');
  }
  const decoded = decodeBase64DataUrl(input.dataUrl);
  return ingestRawBoardReference(
    store,
    assetStore,
    screenshotRenderer,
    boardId,
    { bytes: decoded.bytes, filename, role },
    runtimeConfig,
    quota,
    visionOptions,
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
  quota?: WorkspaceAssetQuotaContext,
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
  validateBinaryMagicBytes(decoded.bytes, fontInfo.format);
  const stored = await putWorkspaceAsset(
    assetStore,
    decoded.bytes,
    fontInfo.mime,
    fontInfo.format,
    quota,
  );

  return store.createBoardFont({
    boardId,
    family: input.family,
    format: fontInfo.format,
    weight: typeof input.weight === 'string' ? input.weight : undefined,
    style:
      input.style === 'italic' || input.style === 'normal'
        ? (input.style as BoardFontStyle)
        : undefined,
    assetKey: stored.assetKey,
    bytes: stored.bytes,
  });
}

export interface CaptureArtboardOptions {
  includeScreenshot?: boolean;
  domAudit?: boolean;
  fullPage?: boolean;
  fullRes?: boolean;
  timeoutMs?: number;
  assetStore?: AssetStore;
  visionContext?: VisionWorkspaceContext;
  visionRateLimiter?: SlidingWindowRateLimiter;
}

export interface CaptureArtboardResult {
  report: ArtboardAuditReport;
  imageBytes?: Uint8Array;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  pngBytes?: Uint8Array;
}

export async function captureArtboardScreenshot(
  store: CanvasStore,
  screenshotRenderer: ScreenshotRenderer,
  getBaseUrl: () => string,
  artboardId: string,
  optionsOrFullPage: boolean | CaptureArtboardOptions = true,
  timeoutMs?: number,
  runtimeConfig?: ServerRuntimeConfig,
): Promise<CaptureArtboardResult> {
  const artboard = await store.getArtboard(artboardId);
  if (!artboard) {
    throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
  }
  const board = await store.getBoard(artboard.boardId);
  const boardTokensCss = board?.tokensCss ?? '';
  const boardFonts = await store.listBoardFonts(artboard.boardId);
  const staticReport = auditArtboardStatic(artboard, boardTokensCss, {
    neutralSkill: board?.designSkillId === 'neutral',
  });

  const opts: Required<
    Omit<CaptureArtboardOptions, 'timeoutMs' | 'assetStore' | 'visionContext' | 'visionRateLimiter'>
  > & {
    timeoutMs?: number;
  } =
    typeof optionsOrFullPage === 'boolean'
      ? {
          includeScreenshot: true,
          domAudit: true,
          fullPage: optionsOrFullPage,
          fullRes: true,
          timeoutMs,
        }
      : {
          includeScreenshot: optionsOrFullPage.includeScreenshot ?? true,
          domAudit: optionsOrFullPage.domAudit ?? true,
          fullPage: optionsOrFullPage.fullPage ?? false,
          fullRes: optionsOrFullPage.fullRes ?? false,
          timeoutMs: optionsOrFullPage.timeoutMs ?? timeoutMs,
        };

  if (!opts.includeScreenshot && !opts.domAudit) {
    return { report: staticReport };
  }

  const visionOptions =
    typeof optionsOrFullPage === 'object'
      ? {
          visionContext: optionsOrFullPage.visionContext,
          visionRateLimiter: optionsOrFullPage.visionRateLimiter,
        }
      : undefined;
  const visionAccess = resolveVisionAccess(
    runtimeConfig,
    visionOptions?.visionContext,
    visionOptions?.visionRateLimiter,
  );
  if (!visionAccess.allowed) {
    return {
      report: {
        ...staticReport,
        mode: 'static_fallback',
        fallbackReason: visionAccess.reason,
      },
    };
  }

  const isRemoteVision = runtimeConfig?.mode === 'cloud' && runtimeConfig.vision !== null;
  const serverOrigin = isRemoteVision ? VIRTUAL_VISION_ORIGIN : getBaseUrl();
  const renderedSrcdoc = renderArtboardDocument({
    artboard,
    boardTokensCss,
    boardFonts,
    vendorBaseUrl: serverOrigin,
    assetBaseUrl: isRemoteVision ? VIRTUAL_VISION_ORIGIN : runtimeConfig?.assetBaseUrl,
    cloudCsp: runtimeConfig?.capabilities.cloudCsp,
    pauseAnimations: true,
  });

  let captureHtmlInput = renderedSrcdoc;
  let inlineAssets: Record<string, InlineCaptureAsset> | undefined;
  if (isRemoteVision) {
    if (typeof optionsOrFullPage === 'object' && optionsOrFullPage.assetStore) {
      const collected = await collectInlineCaptureAssets(
        renderedSrcdoc,
        optionsOrFullPage.assetStore,
        runtimeConfig,
      );
      captureHtmlInput = collected.html;
      inlineAssets = collected.assets;
    } else {
      captureHtmlInput = rewriteConfiguredAssetOriginsForVision(renderedSrcdoc, runtimeConfig);
      inlineAssets = {};
    }
  }

  let result: Awaited<ReturnType<typeof screenshotRenderer.captureHtml>>;
  try {
    result = await screenshotRenderer.captureHtml({
      html: captureHtmlInput,
      width: artboard.width,
      height: artboard.height,
      fullPage: opts.fullPage,
      ...(opts.fullPage ? { maxHeight: MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX } : {}),
      serverOrigin,
      timeoutMs: opts.timeoutMs,
      includeScreenshot: opts.includeScreenshot,
      domAudit: opts.domAudit,
      ...(inlineAssets !== undefined ? { assets: inlineAssets } : {}),
      ...(opts.includeScreenshot
        ? opts.fullRes
          ? { format: 'png' as const }
          : {
              format: 'jpeg' as const,
              quality: DEFAULT_JPEG_QUALITY,
              maxWidth: DEFAULT_CHECKPOINT_MAX_WIDTH,
            }
        : {}),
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

  const resolvedBytes = result.imageBytes ?? result.pngBytes;
  const resolvedMime = result.mimeType ?? (result.pngBytes ? 'image/png' : undefined);

  if (
    result.mode === 'static_fallback' ||
    (opts.includeScreenshot && !resolvedBytes) ||
    (opts.domAudit && !result.domMetrics)
  ) {
    return {
      report: {
        ...staticReport,
        mode: 'static_fallback',
        fallbackReason: result.fallbackReason ?? 'Headless Chromium unavailable.',
      },
    };
  }

  const report =
    opts.domAudit && result.domMetrics
      ? foldDomAuditMetrics(staticReport, result.domMetrics)
      : staticReport;

  return {
    report,
    ...(opts.includeScreenshot && resolvedBytes
      ? { imageBytes: resolvedBytes, mimeType: resolvedMime }
      : {}),
    ...(opts.includeScreenshot && resolvedBytes && resolvedMime === 'image/png'
      ? { pngBytes: resolvedBytes }
      : {}),
  };
}
