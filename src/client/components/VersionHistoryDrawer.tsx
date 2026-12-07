import { History, RotateCcw, X } from 'lucide-react';
import type { Artboard, ArtboardVersion } from '../../shared/types.js';

export interface VersionHistoryDrawerProps {
  embedded?: boolean;
  artboard: Artboard;
  versions: ArtboardVersion[];
  loading: boolean;
  onRevert: (artboardId: string, versionId: string) => Promise<void>;
  onClose: () => void;
}

export function VersionHistoryDrawer({
  embedded = false,
  artboard,
  versions,
  loading,
  onRevert,
  onClose,
}: VersionHistoryDrawerProps) {
  const ordered = [...versions].reverse();

  const listContent = (
    <div
      className={
        embedded ? 'flex-1 overflow-y-auto pt-3 space-y-2' : 'flex-1 overflow-y-auto p-3 space-y-2'
      }
    >
      {loading ? (
        <p className="text-xs text-center py-6" style={{ color: 'var(--oc-text-muted)' }}>
          Loading versions...
        </p>
      ) : ordered.length === 0 ? (
        <p className="text-xs text-center py-6" style={{ color: 'var(--oc-text-subtle)' }}>
          No versions recorded
        </p>
      ) : (
        ordered.map((ver) => {
          const isCurrent = ver.id === artboard.currentVersionId;
          const sourceBadge = [ver.source.agent, ver.source.model].filter(Boolean).join(' / ');
          return (
            <div
              key={ver.id}
              data-testid={`version-item-${ver.versionNumber}`}
              className="rounded-lg border p-2.5 text-xs space-y-1.5"
              style={{
                background: isCurrent ? 'var(--oc-accent-soft)' : 'var(--oc-surface)',
                borderColor: isCurrent ? 'var(--oc-accent)' : 'var(--oc-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                  v{ver.versionNumber} {isCurrent && '(Current)'}
                </span>
                {!isCurrent && (
                  <button
                    type="button"
                    onClick={() => void onRevert(artboard.id, ver.id)}
                    className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer"
                    style={{
                      background: 'var(--oc-surface-2)',
                      borderColor: 'var(--oc-border-strong)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    <RotateCcw className="w-3 h-3" />
                    Revert
                  </button>
                )}
              </div>
              {ver.note && <p style={{ color: 'var(--oc-text-muted)' }}>{ver.note}</p>}
              {sourceBadge && (
                <p className="text-[11px] font-mono" style={{ color: 'var(--oc-accent)' }}>
                  {sourceBadge}
                </p>
              )}
              <p className="text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                {new Date(ver.createdAt).toLocaleString()}
              </p>
            </div>
          );
        })
      )}
    </div>
  );

  if (embedded) {
    return (
      <div data-testid="version-history-drawer" className="flex-1 min-h-0 flex flex-col">
        {listContent}
      </div>
    );
  }

  return (
    <aside
      data-testid="version-history-drawer"
      className="w-[316px] shrink-0 flex flex-col h-full relative z-20"
      style={{ color: 'var(--oc-text)' }}
    >
      <div
        className="px-3.5 py-2.5 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <History className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-text-muted)' }} />
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold truncate">Version History</h2>
            <p className="text-[11px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
              {artboard.title}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close Version History"
          onClick={onClose}
          className="p-1 rounded cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {listContent}
    </aside>
  );
}
