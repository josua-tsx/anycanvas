import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import * as api from '../lib/api.js';
import { applyMotionToDocument, type UiPrefs } from '../lib/ui-prefs.js';
import type { AuthState } from './useAuth.js';

export type PreferencesTab = 'appearance' | 'account';

export interface CreatedWorkspacePat {
  tokenId: string;
  token: string;
  workspaceId: string;
}

export interface UsePreferencesOptions {
  uiPrefs: UiPrefs;
  setUiPrefs: Dispatch<SetStateAction<UiPrefs>>;
  auth?: AuthState;
}

export function usePreferences({ uiPrefs, setUiPrefs, auth }: UsePreferencesOptions) {
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesTab, setPreferencesTab] = useState<PreferencesTab>('appearance');
  const [accessTokensOpen, setAccessTokensOpen] = useState(false);
  const [createdPat, setCreatedPat] = useState<CreatedWorkspacePat | null>(null);
  const [osReduceMotion, setOsReduceMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  const prefsTriggerRef = useRef<HTMLElement | null>(null);
  const tokensTriggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setOsReduceMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const effectiveReduceMotion = uiPrefs.reduceMotion || osReduceMotion;

  useEffect(() => {
    applyMotionToDocument(effectiveReduceMotion, uiPrefs.cloudMotion);
  }, [effectiveReduceMotion, uiPrefs.cloudMotion]);

  const workspaceId = auth?.workspace?.id ?? null;
  useEffect(() => {
    setCreatedPat((prev) => (prev && prev.workspaceId !== workspaceId ? null : prev));
  }, [workspaceId]);

  const openPreferences = useCallback(
    (tab: PreferencesTab = 'appearance', trigger?: HTMLElement | null) => {
      prefsTriggerRef.current =
        trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setPreferencesTab(tab);
      setPreferencesOpen(true);
    },
    [],
  );

  const closePreferences = useCallback(() => {
    setPreferencesOpen(false);
    const trigger = prefsTriggerRef.current;
    prefsTriggerRef.current = null;
    if (trigger?.isConnected) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  const openAccessTokens = useCallback((trigger?: HTMLElement | null) => {
    tokensTriggerRef.current =
      trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setAccessTokensOpen(true);
  }, []);

  const closeAccessTokens = useCallback(() => {
    setAccessTokensOpen(false);
    const trigger = tokensTriggerRef.current;
    tokensTriggerRef.current = null;
    if (trigger?.isConnected) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  const setCloudMotion = useCallback(
    (cloudMotion: boolean) => {
      setUiPrefs((prev) => ({ ...prev, cloudMotion }));
    },
    [setUiPrefs],
  );

  const setReduceMotion = useCallback(
    (reduceMotion: boolean) => {
      setUiPrefs((prev) => ({ ...prev, reduceMotion }));
    },
    [setUiPrefs],
  );

  const saveDisplayName = useCallback(
    async (rawName: string): Promise<void> => {
      const trimmed = rawName.trim();
      if (trimmed.length < 1 || trimmed.length > 28) {
        throw new Error('Display name must be between 1 and 28 characters.');
      }
      if (auth?.required) {
        await api.updateAuthMe(trimmed);
        await auth.refresh();
      } else {
        setUiPrefs((prev) => ({ ...prev, localDisplayName: trimmed }));
      }
    },
    [auth, setUiPrefs],
  );

  const handleTokenCreated = useCallback(
    (token: string, tokenId?: string) => {
      if (!workspaceId) {
        return;
      }
      setCreatedPat({ tokenId: tokenId ?? '', token, workspaceId });
    },
    [workspaceId],
  );

  const handleTokenRevoked = useCallback((tokenId: string) => {
    setCreatedPat((prev) => (prev && prev.tokenId === tokenId ? null : prev));
  }, []);

  const createdBearerToken =
    createdPat && workspaceId && createdPat.workspaceId === workspaceId ? createdPat.token : null;

  return {
    preferencesOpen,
    preferencesTab,
    setPreferencesTab,
    openPreferences,
    closePreferences,
    accessTokensOpen,
    openAccessTokens,
    closeAccessTokens,
    effectiveReduceMotion,
    setCloudMotion,
    setReduceMotion,
    saveDisplayName,
    createdBearerToken,
    handleTokenCreated,
    handleTokenRevoked,
  };
}
