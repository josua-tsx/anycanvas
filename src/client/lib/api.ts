import type {
  Artboard,
  ArtboardVersion,
  Board,
  Comment,
  CreateArtboardInput,
  CreateBoardInput,
  CreateCommentInput,
  InlineTextPatch,
  UpdateArtboardInput,
  UpdateArtboardLayoutInput,
  UpdateBoardInput,
} from '../../shared/types.js';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  const parsed = text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const msg =
      typeof parsed.error === 'string' ? parsed.error : `Request failed with status ${res.status}`;
    const code = typeof parsed.code === 'string' ? parsed.code : undefined;
    throw new ApiError(res.status, msg, code);
  }
  return parsed as T;
}

export async function listBoards(): Promise<Board[]> {
  const data = await requestJson<{ boards: Board[] }>('/api/boards');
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

export async function listArtboards(boardId: string): Promise<Artboard[]> {
  const data = await requestJson<{ artboards: Artboard[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/artboards`,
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

export async function listComments(boardId: string): Promise<Comment[]> {
  const data = await requestJson<{ comments: Comment[] }>(
    `/api/boards/${encodeURIComponent(boardId)}/comments`,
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

export async function deleteComment(commentId: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/comments/${encodeURIComponent(commentId)}`, {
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
