import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthMeResponse,
  AuthUser,
  AuthWorkspace,
  GuestMode,
  LatestPaymentSubmission,
  PublicRuntimeConfig,
  WorkspaceRole,
  WorkspaceSummary,
  WorkspaceUsage,
} from '../../shared/types.js';
import * as api from '../lib/api.js';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthNotice {
  text: string;
  variant: 'error' | 'info';
}

export interface AuthState {
  required: boolean;
  guestMode: GuestMode;
  status: AuthStatus;
  continuingAsGuest: boolean;
  user: AuthUser | null;
  workspace: AuthWorkspace | null;
  usage: WorkspaceUsage | null;
  role: WorkspaceRole | null;
  workspaces: WorkspaceSummary[];
  isAdmin: boolean;
  proExpiresAt: string | null;
  latestPaymentSubmission: LatestPaymentSubmission | null;
  authNotice: string | null;
  pendingAuthNotice: AuthNotice | null;
  clearAuthNotice: () => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  continueAsGuest: () => Promise<void>;
  markUnauthenticated: () => void;
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  oauth_denied: 'Sign-in was cancelled at the identity provider.',
  invalid_oauth_state: 'Sign-in session expired or was invalid. Please try again.',
  email_not_allowed: 'Your verified email address is not on the allowlist for this workspace.',
  oauth_failed: 'Could not complete sign-in with the identity provider. Please try again.',
};

const GUEST_EXPIRY_RECOVERY_TEXT =
  'Your 24-hour guest session expired. A fresh guest workspace has been started.';
const GUEST_EXPIRY_BLOCKED_TEXT =
  'Your 24-hour guest session expired. Sign in to save your work or start a new guest session.';
const OPEN_GUEST_EXPIRY_RECOVERY_TEXT =
  'Your guest session expired. A fresh guest workspace has been started.';
const OPEN_GUEST_EXPIRY_BLOCKED_TEXT =
  'Your guest session expired. Sign in to save your work or start a new guest session.';
const GUEST_RATE_LIMIT_TEXT =
  'Too many guest sessions from your network. Sign in with GitHub or Google to continue.';

const SIGNED_OUT_STORAGE_KEY = 'oc:signed-out';

function readSignedOutFlag(): boolean {
  try {
    return (
      typeof window !== 'undefined' && window.sessionStorage.getItem(SIGNED_OUT_STORAGE_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function writeSignedOutFlag(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(SIGNED_OUT_STORAGE_KEY, '1');
    }
  } catch {
    // Graceful fallback: in-memory suppressAutoGuestRef still protects this tab.
  }
}

function clearSignedOutFlag(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(SIGNED_OUT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

function formatAuthErrorMessage(code: string): string {
  return AUTH_ERROR_MESSAGES[code] ?? 'Sign-in failed. Please try again.';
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

function stripAuthErrorFromUrl(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const url = new URL(window.location.href);
  if (!url.searchParams.has('authError')) {
    return null;
  }
  const code = url.searchParams.get('authError') || null;
  url.searchParams.delete('authError');
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(null, '', next);
  return code;
}

function resetUrlToRoot(): void {
  if (typeof window === 'undefined') {
    return;
  }
  if (
    window.location.pathname !== '/' ||
    window.location.search !== '' ||
    window.location.hash !== ''
  ) {
    window.history.replaceState(null, '', '/');
  }
}

export function useAuth(
  runtimeConfig: PublicRuntimeConfig,
  runtimeConfigReady: boolean,
  enabled = true,
  allowGuestBootstrap = true,
): AuthState {
  const required = runtimeConfig.auth?.required === true;
  const guestEnabled = runtimeConfig.auth?.guestEnabled === true;
  const guestMode = runtimeConfig.auth?.guestMode ?? 'standard';
  const canBootstrapGuest = allowGuestBootstrap && guestEnabled;

  const [status, setStatus] = useState<AuthStatus>('loading');
  const [continuingAsGuest, setContinuingAsGuest] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspace, setWorkspace] = useState<AuthWorkspace | null>(null);
  const [usage, setUsage] = useState<WorkspaceUsage | null>(null);
  const [role, setRole] = useState<WorkspaceRole | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [proExpiresAt, setProExpiresAt] = useState<string | null>(null);
  const [latestPaymentSubmission, setLatestPaymentSubmission] =
    useState<LatestPaymentSubmission | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [pendingAuthNotice, setPendingAuthNotice] = useState<AuthNotice | null>(null);

  const suppressAutoGuestRef = useRef(false);
  const loggingOutRef = useRef(false);
  const continuingAsGuestRef = useRef(false);
  const expiryRecoveryInFlightRef = useRef(false);
  const workspaceKindRef = useRef<AuthWorkspace['kind'] | null>(null);
  const pendingBootNoticeRef = useRef<AuthNotice | null>(null);
  const bootAuthErrorRef = useRef<string | null>(null);

  const clearAuthNotice = useCallback(() => {
    setPendingAuthNotice(null);
  }, []);

  const applyAuthenticated = useCallback(
    (me: AuthMeResponse, toastNotice: AuthNotice | null = null) => {
      workspaceKindRef.current = me.workspace.kind;
      suppressAutoGuestRef.current = false;
      clearSignedOutFlag();
      bootAuthErrorRef.current = null;
      setUser(me.user);
      setWorkspace(me.workspace);
      setUsage(me.usage);
      setRole(me.role);
      setWorkspaces(me.workspaces);
      setIsAdmin(Boolean(me.isAdmin));
      setProExpiresAt(me.proExpiresAt ?? null);
      setLatestPaymentSubmission(me.latestPaymentSubmission ?? null);
      setAuthNotice(null);
      if (toastNotice) {
        setPendingAuthNotice(toastNotice);
      }
      setStatus('authenticated');
    },
    [],
  );

  const applyUnauthenticated = useCallback((notice: string | null = null) => {
    workspaceKindRef.current = null;
    setUser(null);
    setWorkspace(null);
    setUsage(null);
    setRole(null);
    setWorkspaces([]);
    setIsAdmin(false);
    setProExpiresAt(null);
    setLatestPaymentSubmission(null);
    setAuthNotice(notice);
    setPendingAuthNotice(null);
    setStatus('unauthenticated');
  }, []);

  const bootstrapGuestOrBlock = useCallback(
    async (toastNotice: AuthNotice | null = null) => {
      try {
        const guestMe = await createGuestSessionDeduplicated();
        applyAuthenticated(guestMe, toastNotice);
      } catch (err) {
        suppressAutoGuestRef.current = true;
        const notice =
          err instanceof api.ApiError && err.status === 429
            ? GUEST_RATE_LIMIT_TEXT
            : err instanceof Error
              ? err.message
              : 'Could not start guest session.';
        applyUnauthenticated(notice);
      }
    },
    [applyAuthenticated, applyUnauthenticated],
  );

  const handleMidSessionUnauthorized = useCallback(() => {
    if (loggingOutRef.current || expiryRecoveryInFlightRef.current) {
      return;
    }
    const priorKind = workspaceKindRef.current;
    if (priorKind === null) {
      return;
    }
    if (priorKind === 'personal' || priorKind === 'team') {
      suppressAutoGuestRef.current = true;
      writeSignedOutFlag();
      if (allowGuestBootstrap) {
        resetUrlToRoot();
      }
      applyUnauthenticated(null);
      return;
    }
    const isOpenGuest = guestMode === 'open';
    if (!canBootstrapGuest) {
      suppressAutoGuestRef.current = true;
      applyUnauthenticated(
        isOpenGuest ? OPEN_GUEST_EXPIRY_BLOCKED_TEXT : GUEST_EXPIRY_BLOCKED_TEXT,
      );
      return;
    }
    if (suppressAutoGuestRef.current) {
      return;
    }
    expiryRecoveryInFlightRef.current = true;
    workspaceKindRef.current = null;
    setStatus('loading');
    resetUrlToRoot();
    const toastNotice: AuthNotice = {
      text: isOpenGuest ? OPEN_GUEST_EXPIRY_RECOVERY_TEXT : GUEST_EXPIRY_RECOVERY_TEXT,
      variant: 'info',
    };
    void bootstrapGuestOrBlock(toastNotice).finally(() => {
      expiryRecoveryInFlightRef.current = false;
    });
  }, [
    allowGuestBootstrap,
    canBootstrapGuest,
    guestMode,
    applyUnauthenticated,
    bootstrapGuestOrBlock,
  ]);

  const markUnauthenticated = handleMidSessionUnauthorized;

  const refresh = useCallback(async () => {
    if (!required) {
      return;
    }
    const bootNotice = pendingBootNoticeRef.current;
    try {
      const me = await api.getAuthMe();
      pendingBootNoticeRef.current = null;
      applyAuthenticated(me, bootNotice);
    } catch {
      if (workspaceKindRef.current !== null) {
        handleMidSessionUnauthorized();
        return;
      }
      if (canBootstrapGuest && !suppressAutoGuestRef.current) {
        pendingBootNoticeRef.current = null;
        await bootstrapGuestOrBlock(bootNotice);
        return;
      }
      pendingBootNoticeRef.current = null;
      applyUnauthenticated(bootNotice?.text ?? null);
    }
  }, [
    required,
    canBootstrapGuest,
    applyAuthenticated,
    applyUnauthenticated,
    bootstrapGuestOrBlock,
    handleMidSessionUnauthorized,
  ]);

  const continueAsGuest = useCallback(async () => {
    if (continuingAsGuestRef.current) {
      return;
    }
    continuingAsGuestRef.current = true;
    setContinuingAsGuest(true);
    try {
      await bootstrapGuestOrBlock(null);
    } finally {
      continuingAsGuestRef.current = false;
      setContinuingAsGuest(false);
    }
  }, [bootstrapGuestOrBlock]);

  const logout = useCallback(async () => {
    if (loggingOutRef.current) {
      return;
    }
    loggingOutRef.current = true;
    expiryRecoveryInFlightRef.current = false;
    suppressAutoGuestRef.current = true;
    writeSignedOutFlag();
    pendingBootNoticeRef.current = null;
    setStatus('loading');
    try {
      await api.logoutAuth();
    } catch {
      // Proceed to clear client state even if logout request failed or already revoked.
    }
    if (allowGuestBootstrap) {
      resetUrlToRoot();
    }
    try {
      applyUnauthenticated(null);
    } finally {
      loggingOutRef.current = false;
    }
  }, [allowGuestBootstrap, applyUnauthenticated]);

  useEffect(() => {
    if (!enabled || !runtimeConfigReady) {
      return;
    }
    if (!required) {
      setStatus('authenticated');
      return;
    }
    if (readSignedOutFlag()) {
      suppressAutoGuestRef.current = true;
    }
    const strippedCode = stripAuthErrorFromUrl();
    if (strippedCode) {
      bootAuthErrorRef.current = strippedCode;
    }
    const authErrorCode = bootAuthErrorRef.current;
    if (authErrorCode) {
      const errorText = formatAuthErrorMessage(authErrorCode);
      if (canBootstrapGuest && !suppressAutoGuestRef.current) {
        bootAuthErrorRef.current = null;
        pendingBootNoticeRef.current = { text: errorText, variant: 'error' };
        setStatus('loading');
        void refresh();
      } else {
        bootAuthErrorRef.current = null;
        suppressAutoGuestRef.current = true;
        applyUnauthenticated(errorText);
      }
      return;
    }
    setStatus('loading');
    void refresh();
  }, [enabled, runtimeConfigReady, required, canBootstrapGuest, refresh, applyUnauthenticated]);

  useEffect(() => {
    if (!enabled || !required) {
      return;
    }
    return api.onUnauthorized(handleMidSessionUnauthorized);
  }, [enabled, required, handleMidSessionUnauthorized]);

  return {
    required,
    guestMode,
    status,
    continuingAsGuest,
    user,
    workspace,
    usage,
    role,
    workspaces,
    isAdmin,
    proExpiresAt,
    latestPaymentSubmission,
    authNotice,
    pendingAuthNotice,
    clearAuthNotice,
    refresh,
    logout,
    continueAsGuest,
    markUnauthenticated,
  };
}

/**
 * Displays one-shot auth recovery or OAuth error notices via the canvas toast once App mounts.
 */
export function usePendingAuthNotice(
  auth: AuthState | undefined,
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void,
): void {
  const pendingAuthNotice = auth?.pendingAuthNotice;
  const clearAuthNotice = auth?.clearAuthNotice;
  useEffect(() => {
    if (!pendingAuthNotice || !clearAuthNotice) {
      return;
    }
    showToast(pendingAuthNotice.text, { variant: pendingAuthNotice.variant });
    clearAuthNotice();
  }, [pendingAuthNotice, clearAuthNotice, showToast]);
}
