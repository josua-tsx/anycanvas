import { Check, Copy, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BoardShare, OAuthProvider, ShareDefaultMode } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import * as api from '../lib/api.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';

export interface SharePopoverProps {
  boardId: string;
  isGuest: boolean;
  providers: OAuthProvider[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
}

export function SharePopover({
  boardId,
  isGuest,
  providers,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'topbar-share',
}: SharePopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (onOpenChange) {
      onOpenChange(resolved);
    } else {
      setInternalOpen(resolved);
    }
  };
  const isControlled = controlledOpen !== undefined;
  const menuPresence = useAnimatedPresence(open, 140);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [share, setShare] = useState<BoardShare | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null);
  const [optimisticAllowComments, setOptimisticAllowComments] = useState<boolean | null>(null);
  const detailsOpen = optimisticEnabled !== null ? optimisticEnabled : Boolean(share?.enabled);
  const detailsPresence = useAnimatedPresence(detailsOpen && Boolean(share?.token), 240);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || isControlled) {
      return;
    }
    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setInternalOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInternalOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isControlled]);

  useEffect(() => {
    if (!open || isGuest) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void api
      .getBoardShare(boardId)
      .then((next) => {
        if (!cancelled) {
          setShare(next);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load share settings');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, isGuest, boardId]);

  const shareUrl =
    share && typeof window !== 'undefined' ? `${window.location.origin}/s/${share.token}` : '';

  const handleUpdate = async (patch: {
    enabled?: boolean;
    defaultMode?: ShareDefaultMode;
    allowComments?: boolean;
  }) => {
    if (patch.enabled !== undefined) {
      setOptimisticEnabled(patch.enabled);
    }
    if (patch.allowComments !== undefined) {
      setOptimisticAllowComments(patch.allowComments);
    }
    setSaving(true);
    setError(null);
    try {
      const next = await api.updateBoardShare(boardId, patch);
      setShare(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update share link');
    } finally {
      setOptimisticEnabled(null);
      setOptimisticAllowComments(null);
      setSaving(false);
    }
  };

  const handleRotate = async () => {
    setSaving(true);
    setError(null);
    try {
      const next = await api.rotateBoardShare(boardId);
      setShare(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate share link');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) {
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored in headless browsers
    }
  };

  return (
    <div ref={containerRef} data-floating-menu={floatingMenuId} className="relative">
      <button
        type="button"
        data-testid="share-popover-btn"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="h-8 px-3.5 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        style={{
          background: 'var(--oc-active)',
          color: 'var(--oc-text)',
        }}
      >
        <span>Share</span>
      </button>

      {menuPresence.mounted && (
        <div
          data-testid="share-popover"
          data-state={menuPresence.state}
          data-origin="top-right"
          className="oc-glass-panel oc-popover-surface oc-menu-frosted absolute right-0 top-10 w-80 rounded-2xl p-3.5 z-50 space-y-3"
          style={{
            border: '1px solid var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold">Share Board</span>
            {(optimisticEnabled ?? share?.enabled) && (
              <span
                className="oc-pop-in text-[10.5px] font-medium px-2 py-0.5 rounded-full"
                style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
              >
                Public link active
              </span>
            )}
          </div>

          {isGuest ? (
            <div data-testid="share-guest-prompt" className="space-y-2.5">
              <p className="text-[12px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
                Sign in with GitHub or Google to share boards publicly and collect stakeholder
                comments.
              </p>
              <div className="flex flex-col gap-1.5">
                {providers.map((provider) => (
                  <a
                    key={provider}
                    href={`/auth/${provider}`}
                    className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center"
                  >
                    Continue with {provider === 'github' ? 'GitHub' : 'Google'}
                  </a>
                ))}
              </div>
            </div>
          ) : loading ? (
            <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
              Loading share settings...
            </p>
          ) : (
            <div>
              <label className="flex items-center justify-between gap-3 cursor-pointer select-none py-0.5">
                <span className="text-[12px] font-medium">Public link enabled</span>
                <input
                  type="checkbox"
                  data-testid="share-enabled-toggle"
                  checked={optimisticEnabled ?? share?.enabled ?? false}
                  disabled={saving}
                  onChange={(e) => void handleUpdate({ enabled: e.target.checked })}
                  className="oc-switch focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--oc-brand)]"
                />
              </label>

              {detailsPresence.mounted && share && (
                <div data-state={detailsPresence.state} className="oc-share-details-morph">
                  <div className="pt-3 space-y-3">
                    <div className="space-y-1.5">
                      <div
                        className="text-[11px] font-medium"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Default view
                      </div>
                      <div
                        className="relative grid grid-cols-2 p-1 rounded-xl"
                        style={{
                          background: 'var(--oc-seg-track)',
                          border: '1px solid var(--oc-border)',
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg pointer-events-none transition-transform duration-250"
                          style={{
                            background: 'var(--oc-seg-active-bg)',
                            boxShadow: 'var(--oc-seg-active-shadow)',
                            transform:
                              share.defaultMode === 'prototype'
                                ? 'translateX(100%)'
                                : 'translateX(0%)',
                            transitionTimingFunction: 'var(--oc-ease-spring)',
                          }}
                        />
                        {(['canvas', 'prototype'] as const).map((mode) => {
                          const active = share.defaultMode === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              data-testid={`share-mode-${mode}`}
                              disabled={saving}
                              onClick={() => void handleUpdate({ defaultMode: mode })}
                              className="relative z-10 h-7 rounded-lg text-[11.5px] font-semibold capitalize cursor-pointer transition-colors"
                              style={{
                                color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                              }}
                            >
                              {mode}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <label className="flex items-center justify-between gap-3 cursor-pointer select-none py-0.5">
                      <span className="text-[12px] font-medium">Allow stakeholder comments</span>
                      <input
                        type="checkbox"
                        data-testid="share-comments-toggle"
                        checked={optimisticAllowComments ?? share.allowComments}
                        disabled={saving}
                        onChange={(e) => void handleUpdate({ allowComments: e.target.checked })}
                        className="oc-switch focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--oc-brand)]"
                      />
                    </label>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        data-testid="share-url-input"
                        value={shareUrl}
                        onClick={(e) => (e.target as HTMLInputElement).select()}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-xl text-[11px] font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
                        style={{
                          background: 'var(--oc-surface-2)',
                          border: '1px solid var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      />
                      <button
                        type="button"
                        data-testid="share-copy-url-btn"
                        onClick={() => void handleCopy()}
                        className="h-8 px-2.5 rounded-xl text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors hover:bg-[var(--oc-active)]"
                        style={{
                          background: 'var(--oc-surface-2)',
                          border: '1px solid var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        {copied ? (
                          <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="share-rotate-btn"
                      disabled={saving}
                      onClick={() => void handleRotate()}
                      className="w-full h-8 px-2.5 rounded-xl text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors hover:bg-[var(--oc-active)]"
                      style={{
                        background: 'var(--oc-surface-2)',
                        border: '1px solid var(--oc-border)',
                        color: 'var(--oc-text-muted)',
                      }}
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Rotate Link</span>
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <p className="mt-3 text-[11px]" style={{ color: 'var(--oc-danger)' }}>
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
