export type SpaRouteKind =
  | 'root'
  | 'boards'
  | 'board'
  | 'members'
  | 'share'
  | 'invite'
  | 'upgrade'
  | 'admin'
  | 'not-found';

export interface MatchedSpaRoute {
  kind: SpaRouteKind;
  token?: string;
}

const BOARDS_PATH_RE = /^\/boards\/?$/;
const BOARD_PATH_RE = /^\/boards\/([^/]+)\/?$/;
const MEMBERS_PATH_RE = /^\/members\/?$/;
const SHARE_PATH_RE = /^\/s\/([A-Za-z0-9_-]+)\/?$/;
const INVITE_PATH_RE = /^\/invite\/([^/]+)\/?$/;
const UPGRADE_PATH_RE = /^\/upgrade\/?$/;
const ADMIN_PATH_RE = /^\/admin\/?$/;

/**
 * Matches a request pathname against the single SPA route allowlist shared by server and client.
 */
export function matchSpaRoute(
  pathname: string,
  options: { isCloud?: boolean } = {},
): MatchedSpaRoute {
  const path = pathname || '/';
  const isCloud = options.isCloud === true;

  if (path === '/') {
    return { kind: 'root' };
  }
  if (BOARDS_PATH_RE.test(path)) {
    return { kind: 'boards' };
  }
  const boardMatch = BOARD_PATH_RE.exec(path);
  if (boardMatch?.[1]) {
    return { kind: 'board', token: boardMatch[1] };
  }
  if (MEMBERS_PATH_RE.test(path)) {
    return { kind: 'members' };
  }
  const shareMatch = SHARE_PATH_RE.exec(path);
  if (shareMatch?.[1]) {
    return { kind: 'share', token: shareMatch[1] };
  }
  const inviteMatch = INVITE_PATH_RE.exec(path);
  if (inviteMatch?.[1]) {
    return { kind: 'invite', token: inviteMatch[1] };
  }
  if (isCloud && UPGRADE_PATH_RE.test(path)) {
    return { kind: 'upgrade' };
  }
  if (isCloud && ADMIN_PATH_RE.test(path)) {
    return { kind: 'admin' };
  }
  return { kind: 'not-found' };
}
