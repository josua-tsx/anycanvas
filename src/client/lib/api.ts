import type {
  Artboard,
  ArtboardAuditReport,
  ArtboardVersion,
  AuthMeResponse,
  AuthUser,
  AuthWorkspace,
  BillingStatusResponse,
  Board,
  BoardFlowStart,
  BoardFont,
  BoardFontStyle,
  BoardPage,
  BoardPreviewPayload,
  BoardReference,
  BoardReferenceRole,
  BoardShare,
  BoardVersionEntry,
  CodebaseScanResult,
  Comment,
  CreateArtboardInput,
  CreateBoardFlowStartInput,
  CreateBoardInput,
  CreateBoardPageInput,
  CreateCommentInput,
  CreateFlowInput,
  CreatePersonalAccessTokenResponse,
  CreateSharedCommentInput,
  DesignSkill,
  DesignSystemApplyMode,
  EmailDeliveryStatus,
  Flow,
  InlineTextPatch,
  InvitePreviewResponse,
  PaymentChannel,
  PaymentSubmissionSummary,
  PersonalAccessTokenSummary,
  PromotedSystemPreview,
  PublicRuntimeConfig,
  SharedBoardPayload,
  SupportFeedbackCategory,
  SupportFeedbackStatus,
  UpdateArtboardInput,
  UpdateArtboardLayoutInput,
  UpdateBoardFlowStartInput,
  UpdateBoardInput,
  UpdateBoardPageInput,
  UpdateBoardShareInput,
  UpdateFlowInput,
  WorkspaceInvite,
  WorkspaceMember,
} from '../../shared/types.js';

const unauthorizedListeners = new Set<() => void>();

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    try {
      listener();
    } catch {
      // Isolate listener errors.
    }
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let parsed: Record<string, unknown> | null = {};
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    if (res.status === 401 && url !== '/api/auth/me' && url !== '/api/runtime') {
      notifyUnauthorized();
    }
    if (res.status === 404 && (parsed === null || typeof parsed.code !== 'string')) {
      throw new ApiError(404, 'Local server may be outdated. Restart AnyCanvas', 'STALE_SERVER');
    }
    const msg =
      parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `Request failed with status ${res.status}`;
    const code = parsed && typeof parsed.code === 'string' ? parsed.code : undefined;
    throw new ApiError(res.status, msg, code, parsed ?? undefined);
  }
  if (parsed === null) {
    throw new ApiError(res.status, 'Invalid JSON response from server');
  }
  return parsed as T;
}

export async function getRuntimeConfig(): Promise<PublicRuntimeConfig> {
  return requestJson<PublicRuntimeConfig>('/api/runtime');
}

export async function getAuthMe(): Promise<AuthMeResponse> {
  return requestJson<AuthMeResponse>('/api/auth/me');
}

export async function updateAuthMe(name: string): Promise<AuthUser> {
  const data = await requestJson<{ user: AuthUser }>('/api/auth/me', {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
  return data.user;
}

export async function createGuestSession(): Promise<AuthMeResponse> {
  return requestJson<AuthMeResponse>('/api/auth/guest', { method: 'POST' });
}

export async function logoutAuth(): Promise<void> {
  await requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
}

export async function listPersonalAccessTokens(): Promise<PersonalAccessTokenSummary[]> {
  const data = await requestJson<{ tokens: PersonalAccessTokenSummary[] }>('/api/auth/tokens');
  return data.tokens;
}

export async function createPersonalAccessToken(
  label: string,
): Promise<CreatePersonalAccessTokenResponse> {
  return requestJson<CreatePersonalAccessTokenResponse>('/api/auth/tokens', {
    method: 'POST',
    body: JSON.stringify({ label }),
  });
}

export async function revokePersonalAccessToken(tokenId: string): Promise<void> {
  await requestJson<{ revoked: boolean }>(`/api/auth/tokens/${encodeURIComponent(tokenId)}`, {
    method: 'DELETE',
  });
}

export async function getBoardPreview(boardId: string): Promise<BoardPreviewPayload | null> {
  const data = await requestJson<{ preview: BoardPreviewPayload | null }>(
    `/api/boards/${encodeURIComponent(boardId)}/preview`,
  );
  return data.preview;
}

export interface EnsureBoardArtboardsResponse {
  available: boolean;
  queued: string[];
  ready: Record<string, string>;
  reason?: string;
}

export interface EnsureBoardCoversResponse {
  available: boolean;
  queuedBoardIds: string[];
  ready: Record<string, string>;
  reason?: string;
}

export async function ensureBoardThumbnails(
  boardId: string,
  options: { artboardIds?: string[]; priority?: 'high' | 'normal' } = {},
): Promise<EnsureBoardArtboardsResponse> {
  return requestJson<EnsureBoardArtboardsResponse>(
    `/api/boards/${encodeURIComponent(boardId)}/thumbnails/ensure`,
    {
      method: 'POST',
      body: JSON.stringify(options),
    },
  );
}

export async function ensureBoardCoverThumbnails(
  boardIds: string[],
): Promise<EnsureBoardCoversResponse> {
  return requestJson<EnsureBoardCoversResponse>('/api/boards/thumbnails/ensure', {
    method: 'POST',
    body: JSON.stringify({ boardIds }),
  });
}

export interface ReadRequestOptions {
  signal?: AbortSignal;
}

export async function listBoards(options?: ReadRequestOptions): Promise<Board[]> {
  const data = await requestJson<{ boards: Board[] }>(
    '/api/boards',
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.boards;
}

export async function createBoard(input: CreateBoardInput): Promise<Board> {
  const data = await requestJson<{ board: Board }>('/api/boards', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.board;
}

export async function updateBoard(boardId: string, input: UpdateBoardInput): Promise<Board> {
  const data = await requestJson<{ board: Board }>(`/api/boards/${encodeURIComponent(boardId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data.board;
}

export async function deleteBoard(boardId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/boards/${encodeURIComponent(boardId)}`, {
    method: 'DELETE',
  });
}

export async function refreshBoardDesignMd(boardId: string, path?: string): Promise<Board> {
  const data = await requestJson<{ board: Board }>(
    `/api/boards/${encodeURIComponent(boardId)}/design-md/refresh`,
    {
      method: 'POST',
      body: JSON.stringify(path !== undefined ? { path } : {}),
    },
  );
  return data.board;
}

export async function listArtboards(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<Artboard[]> {
  const data = await requestJson<{ artboards: Artboard[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/artboards`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.artboards;
}

export async function getArtboard(artboardId: string): Promise<Artboard> {
  const data = await requestJson<{ artboard: Artboard }>(
    `/api/artboards/${encodeURIComponent(artboardId)}`,
  );
  return data.artboard;
}

export async function getArtboardsByIds(
  boardId: string,
  ids: readonly string[],
): Promise<Artboard[]> {
  if (ids.length === 0) {
    return [];
  }
  const params = new URLSearchParams({ ids: ids.join(',') });
  const data = await requestJson<{ artboards: Artboard[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/artboards?${params.toString()}`,
  );
  return data.artboards;
}

export async function createArtboard(
  boardId: string,
  input: Omit<CreateArtboardInput, 'boardId'>,
): Promise<Artboard> {
  const data = await requestJson<{ artboard: Artboard }>(
    `/api/boards/${encodeURIComponent(boardId)}/artboards`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.artboard;
}

export async function updateArtboard(
  artboardId: string,
  input: UpdateArtboardInput,
): Promise<Artboard> {
  const data = await requestJson<{ artboard: Artboard }>(
    `/api/artboards/${encodeURIComponent(artboardId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return data.artboard;
}

export async function updateArtboardLayout(
  artboardId: string,
  input: UpdateArtboardLayoutInput,
): Promise<Artboard> {
  const data = await requestJson<{ artboard: Artboard }>(
    `/api/artboards/${encodeURIComponent(artboardId)}/layout`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return data.artboard;
}

export async function deleteArtboard(artboardId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/artboards/${encodeURIComponent(artboardId)}`, {
    method: 'DELETE',
  });
}

export async function listArtboardVersions(artboardId: string): Promise<ArtboardVersion[]> {
  const data = await requestJson<{ versions: ArtboardVersion[] }>(
    `/api/artboards/${encodeURIComponent(artboardId)}/versions`,
  );
  return data.versions;
}

export async function listBoardVersions(
  boardId: string,
  limit?: number,
): Promise<BoardVersionEntry[]> {
  const query = limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : '';
  const data = await requestJson<{ versions: BoardVersionEntry[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/versions${query}`,
  );
  return data.versions;
}

export type ArtboardPngExportResult =
  | {
      ok: true;
      blob: Blob;
      filename: string;
    }
  | {
      ok: false;
      status: number;
      code?: string;
      retryAfterSec?: number;
      message: string;
    };

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const quoted = /filename="([^"]+)"/i.exec(header);
  if (quoted?.[1]) {
    return quoted[1];
  }
  const unquoted = /filename=([^;\s]+)/i.exec(header);
  return unquoted?.[1] ?? null;
}

export async function fetchArtboardPngExport(artboardId: string): Promise<ArtboardPngExportResult> {
  try {
    const res = await fetch(`/api/artboards/${encodeURIComponent(artboardId)}/export.png`);
    if (res.ok) {
      const blob = await res.blob();
      const filename =
        parseContentDispositionFilename(res.headers.get('content-disposition')) ??
        `artboard-${artboardId}.png`;
      return { ok: true, blob, filename };
    }

    if (res.status === 401) {
      notifyUnauthorized();
    }

    let parsed: Record<string, unknown> | null = null;
    try {
      const text = await res.text();
      if (text.length > 0) {
        parsed = JSON.parse(text) as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }

    const code = parsed && typeof parsed.code === 'string' ? parsed.code : undefined;
    const message =
      parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `PNG export failed with status ${res.status}`;
    const rawRetryAfter = res.headers.get('retry-after');
    const retryAfterNum = rawRetryAfter ? Number(rawRetryAfter) : Number.NaN;
    const retryAfterSec =
      Number.isFinite(retryAfterNum) && retryAfterNum > 0 ? retryAfterNum : undefined;

    return {
      ok: false,
      status: res.status,
      ...(code ? { code } : {}),
      ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
      message,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : 'Network error during PNG export',
    };
  }
}

export function shouldFallbackToClientPngExport(
  result: Exclude<ArtboardPngExportResult, { ok: true }>,
  authRequired: boolean,
): boolean {
  return !authRequired && result.status === 503;
}

export async function revertArtboardVersion(
  artboardId: string,
  versionId: string,
): Promise<Artboard> {
  const data = await requestJson<{ artboard: Artboard }>(
    `/api/artboards/${encodeURIComponent(artboardId)}/revert`,
    {
      method: 'POST',
      body: JSON.stringify({ versionId }),
    },
  );
  return data.artboard;
}

export async function listComments(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<Comment[]> {
  const data = await requestJson<{ comments: Comment[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/comments`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.comments;
}

export async function createComment(
  artboardId: string,
  input: Omit<CreateCommentInput, 'artboardId'>,
): Promise<Comment> {
  const data = await requestJson<{ comment: Comment }>(
    `/api/artboards/${encodeURIComponent(artboardId)}/comments`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.comment;
}

export async function resolveComment(commentId: string): Promise<Comment> {
  const data = await requestJson<{ comment: Comment }>(
    `/api/comments/${encodeURIComponent(commentId)}/resolve`,
    {
      method: 'POST',
    },
  );
  return data.comment;
}

export async function reopenComment(commentId: string): Promise<Comment> {
  const data = await requestJson<{ comment: Comment }>(
    `/api/comments/${encodeURIComponent(commentId)}/reopen`,
    {
      method: 'POST',
    },
  );
  return data.comment;
}

export async function deleteComment(commentId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/comments/${encodeURIComponent(commentId)}`, {
    method: 'DELETE',
  });
}

export async function listFlows(boardId: string, options?: ReadRequestOptions): Promise<Flow[]> {
  const data = await requestJson<{ flows: Flow[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/flows`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.flows;
}

export async function createFlow(
  boardId: string,
  input: Omit<CreateFlowInput, 'boardId'>,
): Promise<Flow> {
  const data = await requestJson<{ flow: Flow }>(
    `/api/boards/${encodeURIComponent(boardId)}/flows`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.flow;
}

export async function updateFlow(flowId: string, input: UpdateFlowInput): Promise<Flow> {
  const data = await requestJson<{ flow: Flow }>(`/api/flows/${encodeURIComponent(flowId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data.flow;
}

export async function deleteFlow(flowId: string): Promise<void> {
  await requestJson<{ deleted?: boolean }>(`/api/flows/${encodeURIComponent(flowId)}`, {
    method: 'DELETE',
  });
}

export async function listBoardFlowStarts(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<BoardFlowStart[]> {
  const data = await requestJson<{ flowStarts: BoardFlowStart[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/flow-starts`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.flowStarts;
}

export async function createBoardFlowStart(
  boardId: string,
  input: Omit<CreateBoardFlowStartInput, 'boardId'>,
): Promise<BoardFlowStart> {
  const data = await requestJson<{ flowStart: BoardFlowStart }>(
    `/api/boards/${encodeURIComponent(boardId)}/flow-starts`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.flowStart;
}

export async function updateBoardFlowStart(
  flowStartId: string,
  input: UpdateBoardFlowStartInput,
): Promise<BoardFlowStart> {
  const data = await requestJson<{ flowStart: BoardFlowStart }>(
    `/api/flow-starts/${encodeURIComponent(flowStartId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return data.flowStart;
}

export async function deleteBoardFlowStart(flowStartId: string): Promise<void> {
  await requestJson<{ deleted?: boolean }>(`/api/flow-starts/${encodeURIComponent(flowStartId)}`, {
    method: 'DELETE',
  });
}

export async function applyInlineTextPatch(
  artboardId: string,
  patch: InlineTextPatch,
): Promise<Artboard> {
  const data = await requestJson<{ artboard: Artboard }>(
    `/api/artboards/${encodeURIComponent(artboardId)}/inline-text-patch`,
    {
      method: 'POST',
      body: JSON.stringify(patch),
    },
  );
  return data.artboard;
}

export interface UploadedImageAsset {
  filename: string;
  url: string;
  filePath: string;
  mimeType: string;
  bytes: number;
}

export async function uploadImageAsset(dataUrl: string): Promise<UploadedImageAsset> {
  const data = await requestJson<{ asset: UploadedImageAsset }>('/api/assets', {
    method: 'POST',
    body: JSON.stringify({ dataUrl }),
  });
  return data.asset;
}

export async function listDesignSkills(): Promise<DesignSkill[]> {
  const data = await requestJson<{ skills: DesignSkill[] }>('/api/design-skills');
  return data.skills;
}

export async function applyDesignSkill(
  boardId: string,
  skillId: string,
  mode?: DesignSystemApplyMode,
): Promise<Board> {
  const data = await requestJson<{ board: Board }>(
    `/api/boards/${encodeURIComponent(boardId)}/design-skills/${encodeURIComponent(skillId)}/apply`,
    mode ? { method: 'POST', body: JSON.stringify({ mode }) } : { method: 'POST' },
  );
  return data.board;
}

/** @deprecated Use listDesignSkills */
export async function listDesignPresets(): Promise<DesignSkill[]> {
  return listDesignSkills();
}

/** @deprecated Use applyDesignSkill */
export async function applyDesignPreset(
  boardId: string,
  presetId: string,
  mode?: DesignSystemApplyMode,
): Promise<Board> {
  return applyDesignSkill(boardId, presetId, mode);
}

export async function scanCodebaseDesignSystem(
  boardId: string,
  input: { rootPath: string; dryRun?: boolean; mode?: DesignSystemApplyMode },
): Promise<{ scan: CodebaseScanResult; board: Board }> {
  return requestJson<{ scan: CodebaseScanResult; board: Board }>(
    `/api/boards/${encodeURIComponent(boardId)}/design-system/scan`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function setDecidedArtboard(
  boardId: string,
  input: {
    artboardId: string | null;
    promoteSystem?: boolean;
    mode?: DesignSystemApplyMode;
    dryRun?: boolean;
  },
): Promise<{ board: Board; promotedPreview: PromotedSystemPreview | null }> {
  return requestJson<{ board: Board; promotedPreview: PromotedSystemPreview | null }>(
    `/api/boards/${encodeURIComponent(boardId)}/decided-artboard`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function importDesignTokens(
  boardId: string,
  input: { content?: string; format?: 'auto' | 'css' | 'tailwind' | 'json'; localPath?: string },
): Promise<{ board: Board; importedCount: number }> {
  return requestJson<{ board: Board; importedCount: number }>(
    `/api/boards/${encodeURIComponent(boardId)}/design-tokens/import`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function listBoardReferences(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<BoardReference[]> {
  const data = await requestJson<{ references: BoardReference[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/references`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.references;
}

export async function uploadBoardReference(
  boardId: string,
  input: { filename: string; role?: BoardReferenceRole; dataUrl?: string; text?: string },
): Promise<BoardReference> {
  const data = await requestJson<{ reference: BoardReference }>(
    `/api/boards/${encodeURIComponent(boardId)}/references`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.reference;
}

export async function deleteBoardReference(referenceId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/references/${encodeURIComponent(referenceId)}`, {
    method: 'DELETE',
  });
}

export async function listBoardFonts(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<BoardFont[]> {
  const data = await requestJson<{ fonts: BoardFont[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/fonts`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.fonts;
}

export async function uploadBoardFont(
  boardId: string,
  input: {
    filename: string;
    family: string;
    weight?: string;
    style?: BoardFontStyle;
    dataUrl: string;
  },
): Promise<BoardFont> {
  const data = await requestJson<{ font: BoardFont }>(
    `/api/boards/${encodeURIComponent(boardId)}/fonts`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.font;
}

export async function deleteBoardFont(fontId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/fonts/${encodeURIComponent(fontId)}`, {
    method: 'DELETE',
  });
}

export async function getArtboardAudit(artboardId: string): Promise<ArtboardAuditReport> {
  const data = await requestJson<{ audit: ArtboardAuditReport }>(
    `/api/artboards/${encodeURIComponent(artboardId)}/audit`,
  );
  return data.audit;
}

export async function getAgentActivity(
  options?: ReadRequestOptions,
): Promise<import('../../shared/types.js').AgentActivitySnapshot> {
  const data = await requestJson<{
    activity: import('../../shared/types.js').AgentActivitySnapshot;
  }>('/api/agent-activity', options?.signal ? { signal: options.signal } : undefined);
  return data.activity;
}

export async function listBoardNotes(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<import('../../shared/types.js').BoardNote[]> {
  const data = await requestJson<{ notes: import('../../shared/types.js').BoardNote[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/notes`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.notes;
}

export async function createBoardNote(
  boardId: string,
  input: Omit<import('../../shared/types.js').CreateBoardNoteInput, 'boardId'>,
): Promise<import('../../shared/types.js').BoardNote> {
  const data = await requestJson<{ note: import('../../shared/types.js').BoardNote }>(
    `/api/boards/${encodeURIComponent(boardId)}/notes`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.note;
}

export async function updateBoardNote(
  noteId: string,
  input: import('../../shared/types.js').UpdateBoardNoteInput,
): Promise<import('../../shared/types.js').BoardNote> {
  const data = await requestJson<{ note: import('../../shared/types.js').BoardNote }>(
    `/api/notes/${encodeURIComponent(noteId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return data.note;
}

export async function deleteBoardNote(noteId: string): Promise<void> {
  await requestJson<void>(`/api/notes/${encodeURIComponent(noteId)}`, {
    method: 'DELETE',
  });
}

export async function listBoardSections(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<import('../../shared/types.js').BoardSection[]> {
  const data = await requestJson<{ sections: import('../../shared/types.js').BoardSection[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/sections`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.sections;
}

export async function createBoardSection(
  boardId: string,
  input: Omit<import('../../shared/types.js').CreateBoardSectionInput, 'boardId'>,
): Promise<import('../../shared/types.js').BoardSection> {
  const data = await requestJson<{ section: import('../../shared/types.js').BoardSection }>(
    `/api/boards/${encodeURIComponent(boardId)}/sections`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.section;
}

export async function updateBoardSection(
  sectionId: string,
  input: import('../../shared/types.js').UpdateBoardSectionInput,
): Promise<import('../../shared/types.js').BoardSection> {
  const data = await requestJson<{ section: import('../../shared/types.js').BoardSection }>(
    `/api/sections/${encodeURIComponent(sectionId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return data.section;
}

export async function deleteBoardSection(sectionId: string): Promise<void> {
  await requestJson<void>(`/api/sections/${encodeURIComponent(sectionId)}`, {
    method: 'DELETE',
  });
}

export async function listBoardPages(
  boardId: string,
  options?: ReadRequestOptions,
): Promise<BoardPage[]> {
  const data = await requestJson<{ pages: BoardPage[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/pages`,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data.pages;
}

export async function createBoardPage(
  boardId: string,
  input: Omit<CreateBoardPageInput, 'boardId'>,
): Promise<BoardPage> {
  const data = await requestJson<{ page: BoardPage }>(
    `/api/boards/${encodeURIComponent(boardId)}/pages`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.page;
}

export async function updateBoardPage(
  pageId: string,
  input: UpdateBoardPageInput,
): Promise<BoardPage> {
  const data = await requestJson<{ page: BoardPage }>(`/api/pages/${encodeURIComponent(pageId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return data.page;
}

export async function reorderBoardPages(boardId: string, pageIds: string[]): Promise<BoardPage[]> {
  const data = await requestJson<{ pages: BoardPage[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/pages/reorder`,
    {
      method: 'PUT',
      body: JSON.stringify({ pageIds }),
    },
  );
  return data.pages;
}

export async function deleteBoardPage(pageId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/pages/${encodeURIComponent(pageId)}`, {
    method: 'DELETE',
  });
}

export async function getBoardShare(boardId: string): Promise<BoardShare | null> {
  const data = await requestJson<{ share: BoardShare | null }>(
    `/api/boards/${encodeURIComponent(boardId)}/share`,
  );
  return data.share;
}

export async function updateBoardShare(
  boardId: string,
  input: UpdateBoardShareInput,
): Promise<BoardShare> {
  const data = await requestJson<{ share: BoardShare }>(
    `/api/boards/${encodeURIComponent(boardId)}/share`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
  );
  return data.share;
}

export async function rotateBoardShare(boardId: string): Promise<BoardShare> {
  const data = await requestJson<{ share: BoardShare }>(
    `/api/boards/${encodeURIComponent(boardId)}/share/rotate`,
    { method: 'POST' },
  );
  return data.share;
}

export async function getSharedBoard(token: string): Promise<SharedBoardPayload> {
  return requestJson<SharedBoardPayload>(`/api/shares/${encodeURIComponent(token)}`);
}

export async function createTeamWorkspace(
  name: string,
): Promise<{ workspace: AuthWorkspace; role: 'owner' }> {
  return requestJson('/api/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
}

export async function renameTeamWorkspace(
  workspaceId: string,
  name: string,
): Promise<AuthWorkspace> {
  const data = await requestJson<{ workspace: AuthWorkspace }>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    },
  );
  return data.workspace;
}

export async function deleteTeamWorkspace(
  workspaceId: string,
): Promise<{ deleted: boolean; fallbackWorkspaceId: string }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
    method: 'DELETE',
  });
}

export async function switchWorkspace(
  workspaceId: string,
): Promise<{ workspace: AuthWorkspace; role: string }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/switch`, {
    method: 'POST',
  });
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const data = await requestJson<{ members: WorkspaceMember[] }>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members`,
  );
  return data.members;
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  userId: string,
  role: 'editor' | 'viewer',
): Promise<void> {
  await requestJson(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    },
  );
}

export async function removeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
  await requestJson(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
}

export async function leaveWorkspace(
  workspaceId: string,
): Promise<{ fallbackWorkspaceId: string }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/leave`, {
    method: 'POST',
  });
}

export async function listWorkspaceInvites(workspaceId: string): Promise<WorkspaceInvite[]> {
  const data = await requestJson<{ invites: WorkspaceInvite[] }>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/invites`,
  );
  return data.invites;
}

export async function createWorkspaceInvite(
  workspaceId: string,
  input: { role: 'editor' | 'viewer'; email?: string },
): Promise<{ invite: WorkspaceInvite; inviteUrl: string; emailDelivery?: EmailDeliveryStatus }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function revokeWorkspaceInvite(workspaceId: string, inviteId: string): Promise<void> {
  await requestJson(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/invites/${encodeURIComponent(inviteId)}`,
    { method: 'DELETE' },
  );
}

export async function getInvitePreview(token: string): Promise<InvitePreviewResponse> {
  return requestJson(`/api/invites/${encodeURIComponent(token)}`);
}

export async function acceptWorkspaceInvite(
  token: string,
): Promise<{ role: string; alreadyMember: boolean }> {
  return requestJson(`/api/invites/${encodeURIComponent(token)}/accept`, { method: 'POST' });
}

export async function createSharedComment(
  token: string,
  input: CreateSharedCommentInput,
): Promise<Comment> {
  const data = await requestJson<{ comment: Comment }>(
    `/api/shares/${encodeURIComponent(token)}/comments`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.comment;
}

export interface SubmitSupportFeedbackInput {
  category: SupportFeedbackCategory;
  message: string;
  boardId?: string | null;
  pageUrl?: string | null;
  screenshotDataUrl?: string | null;
}

export interface SubmitSupportFeedbackResponse {
  report: {
    id: string;
    category: SupportFeedbackCategory;
    status: SupportFeedbackStatus;
    hasScreenshot: boolean;
    createdAt: string;
  };
}

export async function submitSupportFeedback(
  input: SubmitSupportFeedbackInput,
): Promise<SubmitSupportFeedbackResponse> {
  return requestJson<SubmitSupportFeedbackResponse>('/api/support-feedback', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getBillingStatus(): Promise<BillingStatusResponse> {
  return requestJson<BillingStatusResponse>('/api/billing/status');
}

export interface SubmitBillingSubmissionInput {
  senderName: string;
  paymentChannel: PaymentChannel;
  referenceNumber: string;
  receiptDataUrl: string;
  note?: string | null;
}

export interface SubmitBillingSubmissionResponse {
  submission: PaymentSubmissionSummary;
}

export async function submitBillingSubmission(
  input: SubmitBillingSubmissionInput,
): Promise<SubmitBillingSubmissionResponse> {
  return requestJson<SubmitBillingSubmissionResponse>('/api/billing/submissions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
