import { useCallback, useEffect, useState } from 'react';
import type {
  Comment,
  CreateSharedCommentInput,
  ShareDefaultMode,
  SharedBoardPayload,
} from '../../shared/types.js';
import * as api from '../lib/api.js';

const STAKEHOLDER_NAME_KEY = 'open-canvas:stakeholder-name';

function loadStoredStakeholderName(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  try {
    return window.localStorage.getItem(STAKEHOLDER_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveStoredStakeholderName(name: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(STAKEHOLDER_NAME_KEY, name);
  } catch {
    // Ignore storage failures
  }
}

export interface SharedBoardState {
  status: 'loading' | 'ready' | 'unavailable';
  payload: SharedBoardPayload | null;
  viewMode: ShareDefaultMode;
  setViewMode: (mode: ShareDefaultMode) => void;
  comments: Comment[];
  authorName: string;
  setAuthorName: (name: string) => void;
  submitComment: (
    input: Omit<CreateSharedCommentInput, 'authorName'>,
    nameOverride?: string,
  ) => Promise<Comment>;
}

export function useSharedBoard(token: string): SharedBoardState {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [payload, setPayload] = useState<SharedBoardPayload | null>(null);
  const [viewMode, setViewMode] = useState<ShareDefaultMode>('canvas');
  const [comments, setComments] = useState<Comment[]>([]);
  const [authorName, setAuthorNameState] = useState<string>(() => loadStoredStakeholderName());

  const setAuthorName = useCallback((name: string) => {
    setAuthorNameState(name);
    saveStoredStakeholderName(name);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    void api
      .getSharedBoard(token)
      .then((data) => {
        if (cancelled) {
          return;
        }
        setPayload(data);
        setViewMode(data.share.defaultMode === 'canvas' ? 'canvas' : 'app');
        setComments(data.comments);
        if (data.viewerName && !loadStoredStakeholderName().trim()) {
          setAuthorNameState(data.viewerName);
        }
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setPayload(null);
          setStatus('unavailable');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submitComment = useCallback(
    async (input: Omit<CreateSharedCommentInput, 'authorName'>, nameOverride?: string) => {
      const effectiveName = (nameOverride ?? authorName).trim();
      const created = await api.createSharedComment(token, {
        ...input,
        authorName: effectiveName,
      });
      saveStoredStakeholderName(effectiveName);
      setAuthorNameState(effectiveName);
      setComments((prev) => [...prev, created]);
      return created;
    },
    [token, authorName],
  );

  return {
    status,
    payload,
    viewMode,
    setViewMode,
    comments,
    authorName,
    setAuthorName,
    submitComment,
  };
}
