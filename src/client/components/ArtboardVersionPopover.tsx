import { History, RotateCcw, X } from 'lucide-react';
import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import type { Artboard, ArtboardVersion } from '../../shared/types.js';
import * as api from '../lib/api.js';

export interface ArtboardVersionPopoverProps {
  artboard: Artboard;
  readOnly?: boolean;
  onClose: () => void;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  markLocalMutation: (artboardId: string) => void;
  onShowToast: (message: string) => void;
}

function formatVersionTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ArtboardVersionPopover({
  artboard,
  readOnly = false,
  onClose,
  setArtboards,
  markLocalMutation,
  onShowToast,
}: ArtboardVersionPopoverProps) {
  const [versions, setVersions] = useState<ArtboardVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revertingVersionId, setRevertingVersionId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void api
      .listArtboardVersions(artboard.id)
      .then((list) => {
        if (!cancelled) {
          setVersions(list);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load versions.');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [artboard.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleRevert = async (version: ArtboardVersion) => {
    if (readOnly || revertingVersionId !== null) {
      return;
    }
    setRevertingVersionId(version.id);
    try {
      markLocalMutation(artboard.id);
      const updated = await api.revertArtboardVersion(artboard.id, version.id);
      setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      onShowToast(`Reverted "${artboard.title}" to v${version.versionNumber}.`);
      onClose();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Failed to revert artboard version.');
    } finally {
      setRevertingVersionId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(10, 12, 16, 0.45)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Version history for ${artboard.title}`}
        data-testid="artboard-version-popover"
        className="w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-3 px-4 py-3 border-b"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-text-muted)' }} />
            <div className="min-w-0">
              <h2 className="text-[13.5px] font-semibold truncate">Versions — {artboard.title}</h2>
              <p className="text-[11px] truncate" style={{ color: 'var(--oc-text-subtle)' }}>
                1-click revert to any saved snapshot
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close versions"
            onClick={onClose}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--oc-border)]">
          {loading ? (
            <div className="px-4 py-6 text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              Loading version history…
            </div>
          ) : loadError ? (
            <div className="px-4 py-6 text-[12.5px]" style={{ color: 'var(--oc-danger)' }}>
              {loadError}
            </div>
          ) : versions.length === 0 ? (
            <div className="px-4 py-6 text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              No saved versions yet.
            </div>
          ) : (
            versions.map((version) => {
              const isCurrent = version.id === artboard.currentVersionId;
              const isReverting = revertingVersionId === version.id;
              return (
                <div
                  key={version.id}
                  data-testid={`artboard-version-row-${version.versionNumber}`}
                  className="flex items-center justify-between gap-3 px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-semibold font-mono tabular-nums">
                        v{version.versionNumber}
                      </span>
                      {isCurrent && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide"
                          style={{
                            background: 'var(--oc-surface-2)',
                            color: 'var(--oc-accent)',
                          }}
                        >
                          Current
                        </span>
                      )}
                      {version.note && (
                        <span
                          className="text-[12px] truncate"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          {version.note}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
                      {formatVersionTime(version.createdAt)}
                      {version.source?.agent ? ` · ${version.source.agent}` : ''}
                    </div>
                  </div>

                  {!readOnly && !isCurrent && (
                    <button
                      type="button"
                      data-testid={`artboard-version-revert-${version.versionNumber}`}
                      disabled={revertingVersionId !== null}
                      onClick={() => void handleRevert(version)}
                      className="h-7 px-2.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1.5 border cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{isReverting ? 'Reverting…' : 'Revert'}</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
