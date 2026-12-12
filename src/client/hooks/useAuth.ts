import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthMeResponse,
  AuthUser,
  AuthWorkspace,
  PublicRuntimeConfig,
  WorkspaceRole,
  WorkspaceSummary,
  WorkspaceUsage,
} from '../../shared/types.js';
import * as api from '../lib/api.js';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthState {
  required: boolean;
  status: AuthStatus;
  user: AuthUser | null;
  workspace: AuthWorkspace | null;
  usage: WorkspaceUsage | null;
  role: WorkspaceRole | null;
  workspaces: WorkspaceSummary[];
  authNotice: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  continueAsGuest: () => Promise<void>;
  markUnauthenticated: () => void;
}

let inFlightGuestBootstrap: Promise<AuthMeResponse> | null = null;

function createGuestSessionDeduplicated(): Promise<AuthMeResponse> {
  if (!inFlightGuestBootstrap) {
    inFlightGuestBootstrap = api.createGuestSession().finally(() => {
      inFlightGuestBootstrap = null;
    });
  }
  return inFlightGuestBootstrap;
}

function stripAuthErrorFromUrl(): void {
  if (typeof window === 'undefined') {
    return;
  }
  const url = new URL(window.location.href);
  if (!url.searchParams.has('authError')) {
    return;
  }
  url.searchParams.delete('authError');
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState({}, '', next);
}

export function useAuth(
  runtimeConfig: PublicRuntimeConfig,
  runtimeConfigReady: boolean,
  enabled = true,
  allowGuestBootstrap = true,
): AuthState {
  const required = runtimeConfig.auth?.required === true;
  const guestEnabled = runtimeConfig.auth?.guestEnabled === true;
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspace, setWorkspace] = useState<AuthWorkspace | null>(null);
  const [usage, setUsage] = useState<WorkspaceUsage | null>(null);
  const [role, setRole] = useState<WorkspaceRole | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const suppressAutoGuestRef = useRef(false);
  const workspaceKindRef = useRef<AuthWorkspace['kind'] | null>(null);

  const applyAuthenticated = useCallback((me: AuthMeResponse) => {
    workspaceKindRef.current = me.workspace.kind;
    setUser(me.user);
    setWorkspace(me.workspace);
    setUsage(me.usage);
    setRole(me.role);
    setWorkspaces(me.workspaces);
    setAuthNotice(null);
    setStatus('authenticated');
  }, []);

  const applyUnauthenticated = useCallback((notice: string | null = null) => {
    workspaceKindRef.current = null;
    setUser(null);
    setWorkspace(null);
    setUsage(null);
    setRole(null);
    setWorkspaces([]);
    setAuthNotice(notice);
    setStatus('unauthenticated');
  }, []);

  const handleMidSessionUnauthorized = useCallback(() => {
    suppressAutoGuestRef.current = true;
    const isGuest = workspaceKindRef.current === 'guest';
    workspaceKindRef.current = null;
    setUser(null);
    setWorkspace(null);
    setUsage(null);
    setRole(null);
    setWorkspaces([]);
    setAuthNotice((prev) =>
      isGuest
        ? 'Your 24-hour guest session expired. Sign in to save your work or start a new guest session.'
        : prev,
    );
    setStatus('unauthenticated');
  }, []);

  const markUnauthenticated = handleMidSessionUnauthorized;

  const refresh = useCallback(async () => {
    if (!required) {
      return;
    }
    try {
      const me = await api.getAuthMe();
      applyAuthenticated(me);
    } catch {
      if (workspaceKindRef.current !== null) {
        handleMidSessionUnauthorized();
        return;
      }
      if (allowGuestBootstrap && guestEnabled && !suppressAutoGuestRef.current) {
        try {
          const guestMe = await createGuestSessionDeduplicated();
          applyAuthenticated(guestMe);
          return;
        } catch (guestErr) {
          if (guestErr instanceof api.ApiError && guestErr.status === 429) {
            suppressAutoGuestRef.current = true;
            applyUnauthenticated(
              'Too many guest sessions from your network. Sign in with GitHub or Google to continue.',
            );
            return;
          }
        }
      }
      applyUnauthenticated();
    }
  }, [
    required,
    allowGuestBootstrap,
    guestEnabled,
    applyAuthenticated,
    applyUnauthenticated,
    handleMidSessionUnauthorized,
  ]);

  const logout = useCallback(async () => {
    suppressAutoGuestRef.current = true;
    try {
      await api.logoutAuth();
    } finally {
      applyUnauthenticated(null);
    }
  }, [applyUnauthenticated]);

  const continueAsGuest = useCallback(async () => {
    stripAuthErrorFromUrl();
    suppressAutoGuestRef.current = false;
    setAuthNotice(null);
    setStatus('loading');
    try {
      const guestMe = await createGuestSessionDeduplicated();
      applyAuthenticated(guestMe);
    } catch (err) {
      suppressAutoGuestRef.current = true;
      const notice =
        err instanceof api.ApiError && err.status === 429
          ? 'Too many guest sessions from your network. Sign in with GitHub or Google to continue.'
          : err instanceof Error
            ? err.message
            : 'Could not start guest session.';
      applyUnauthenticated(notice);
    }
  }, [applyAuthenticated, applyUnauthenticated]);

  useEffect(() => {
    if (!enabled || !runtimeConfigReady) {
      return;
    }
    if (!required) {
      setStatus('authenticated');
      return;
    }
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('authError')
    ) {
      applyUnauthenticated(null);
      return;
    }
    setStatus('loading');
    void refresh();
  }, [enabled, runtimeConfigReady, required, refresh, applyUnauthenticated]);

  useEffect(() => {
    if (!enabled || !required) {
      return;
    }
    return api.onUnauthorized(handleMidSessionUnauthorized);
  }, [enabled, required, handleMidSessionUnauthorized]);

  return {
    required,
    status,
    user,
    workspace,
    usage,
    role,
    workspaces,
    authNotice,
    refresh,
    logout,
    continueAsGuest,
    markUnauthenticated,
  };
}
