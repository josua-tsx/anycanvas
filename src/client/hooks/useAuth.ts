import { useCallback, useEffect, useState } from 'react';
import type {
  AuthUser,
  AuthWorkspace,
  PublicRuntimeConfig,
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
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  markUnauthenticated: () => void;
}

export function useAuth(
  runtimeConfig: PublicRuntimeConfig,
  runtimeConfigReady: boolean,
): AuthState {
  const required = runtimeConfig.auth?.required === true;
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspace, setWorkspace] = useState<AuthWorkspace | null>(null);
  const [usage, setUsage] = useState<WorkspaceUsage | null>(null);

  const markUnauthenticated = useCallback(() => {
    setUser(null);
    setWorkspace(null);
    setUsage(null);
    setStatus('unauthenticated');
  }, []);

  const refresh = useCallback(async () => {
    if (!required) {
      return;
    }
    try {
      const me = await api.getAuthMe();
      setUser(me.user);
      setWorkspace(me.workspace);
      setUsage(me.usage);
      setStatus('authenticated');
    } catch {
      markUnauthenticated();
    }
  }, [required, markUnauthenticated]);

  const logout = useCallback(async () => {
    try {
      await api.logoutAuth();
    } finally {
      markUnauthenticated();
    }
  }, [markUnauthenticated]);

  useEffect(() => {
    if (!runtimeConfigReady) {
      return;
    }
    if (!required) {
      setStatus('authenticated');
      return;
    }
    setStatus('loading');
    void refresh();
  }, [runtimeConfigReady, required, refresh]);

  useEffect(() => {
    if (!required) {
      return;
    }
    return api.onUnauthorized(markUnauthenticated);
  }, [required, markUnauthenticated]);

  return {
    required,
    status,
    user,
    workspace,
    usage,
    refresh,
    logout,
    markUnauthenticated,
  };
}
