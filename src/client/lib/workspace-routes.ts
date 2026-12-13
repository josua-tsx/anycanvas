function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export type WorkspaceRoute =
  | { kind: 'root' }
  | { kind: 'boards' }
  | { kind: 'members' }
  | { kind: 'board'; boardId: string };

const SHARE_PATH_RE = /^\/s\/[^/]+\/?$/;
const INVITE_PATH_RE = /^\/invite\/[^/]+\/?$/;

/**
 * Parses the current location pathname, query (`?board=`), and hash (`#board=`)
 * into a canonical WorkspaceRoute, returning `null` for standalone share/invite routes.
 */
export function parseWorkspaceRoute(location: {
  pathname: string;
  search?: string;
  hash?: string;
}): { route: WorkspaceRoute; isLegacyParam: boolean } | null {
  const pathname = location.pathname || '/';
  if (SHARE_PATH_RE.test(pathname) || INVITE_PATH_RE.test(pathname)) {
    return null;
  }

  const search = location.search ?? '';
  if (search) {
    const params = new URLSearchParams(search);
    const queryBoard = params.get('board')?.trim();
    if (queryBoard) {
      return { route: { kind: 'board', boardId: queryBoard }, isLegacyParam: true };
    }
  }

  const hash = location.hash ?? '';
  if (hash.startsWith('#board=')) {
    const hashBoard = safeDecodeURIComponent(hash.slice('#board='.length)).trim();
    if (hashBoard) {
      return { route: { kind: 'board', boardId: hashBoard }, isLegacyParam: true };
    }
  }

  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/boards') {
    return { route: { kind: 'boards' }, isLegacyParam: false };
  }
  if (normalized === '/members') {
    return { route: { kind: 'members' }, isLegacyParam: false };
  }
  if (normalized.startsWith('/boards/')) {
    const rawId = normalized.slice('/boards/'.length);
    if (rawId && !rawId.includes('/')) {
      return {
        route: { kind: 'board', boardId: safeDecodeURIComponent(rawId) },
        isLegacyParam: false,
      };
    }
  }
  return { route: { kind: 'root' }, isLegacyParam: false };
}

/**
 * Formats a WorkspaceRoute into a canonical SPA pathname.
 */
export function formatWorkspacePath(route: WorkspaceRoute): string {
  switch (route.kind) {
    case 'boards':
      return '/boards';
    case 'members':
      return '/members';
    case 'board':
      return `/boards/${encodeURIComponent(route.boardId)}`;
    default:
      return '/';
  }
}
