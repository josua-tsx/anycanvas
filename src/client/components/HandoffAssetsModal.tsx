import { Check, ClipboardCopy, Image as ImageIcon, Layers, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { InspectedAssetEntry } from '../lib/iframe-bridge-inspect.js';

export interface HandoffAssetsModalProps {
  open: boolean;
  loading: boolean;
  assets: readonly InspectedAssetEntry[];
  artboardTitle: string;
  onClose: () => void;
}

export function HandoffAssetsModal({
  open,
  loading,
  assets,
  artboardTitle,
  onClose,
}: HandoffAssetsModalProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fallbackAsset, setFallbackAsset] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    if (!open) {
      setCopiedId(null);
      setFallbackAsset(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  if (!open) return null;

  const handleCopy = async (asset: InspectedAssetEntry) => {
    const payload = asset.kind === 'svg' ? (asset.markup ?? '') : (asset.src ?? '');
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(asset.id);
      setFallbackAsset(null);
      window.setTimeout(() => setCopiedId((cur) => (cur === asset.id ? null : cur)), 1800);
    } catch {
      setFallbackAsset({ id: asset.id, text: payload });
    }
  };

  return (
    <div
      data-testid="handoff-assets-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Assets in ${artboardTitle}`}
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      style={{ background: 'rgba(15, 23, 42, 0.56)', backdropFilter: 'blur(8px)' }}
      onClick={onClose}
    >
      <div
        className="oc-glass-panel oc-pop-in w-full max-w-2xl max-h-[82vh] rounded-3xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 flex items-center justify-between gap-3 shrink-0"
          style={{ borderBottom: '1px solid var(--oc-border)' }}
        >
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold truncate" style={{ color: 'var(--oc-text)' }}>
              Assets — {artboardTitle}
            </h2>
            <p className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              {loading
                ? 'Scanning screen for inline SVGs and images…'
                : `${assets.length} ${assets.length === 1 ? 'asset' : 'assets'} detected`}
            </p>
          </div>
          <button
            type="button"
            data-testid="handoff-assets-close-btn"
            aria-label="Close assets modal"
            onClick={onClose}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer"
            style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-3">
          {loading ? (
            <div
              className="py-10 text-center text-[12.5px]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Collecting SVG and image assets…
            </div>
          ) : assets.length === 0 ? (
            <div
              data-testid="handoff-assets-empty"
              className="py-10 text-center text-[12.5px] flex flex-col items-center gap-2"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <Layers className="w-6 h-6 opacity-60" />
              <span>No inline SVG or image assets found in this screen.</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {assets.map((asset) => {
                const isSvg = asset.kind === 'svg';
                const payload = isSvg ? (asset.markup ?? '') : (asset.src ?? '');
                const svgDataUri =
                  isSvg && asset.markup
                    ? `data:image/svg+xml;utf8,${encodeURIComponent(asset.markup)}`
                    : null;
                return (
                  <div
                    key={asset.id}
                    data-testid={`handoff-asset-card-${asset.id}`}
                    className="rounded-2xl p-3 flex flex-col gap-2.5"
                    style={{
                      background: 'var(--oc-surface)',
                      border: '1px solid var(--oc-border)',
                    }}
                  >
                    <div
                      className="h-24 rounded-xl flex items-center justify-center overflow-hidden p-2"
                      style={{ background: 'var(--oc-surface-alt)' }}
                    >
                      {svgDataUri ? (
                        <img
                          src={svgDataUri}
                          alt={asset.label}
                          className="max-w-full max-h-full object-contain"
                        />
                      ) : asset.src ? (
                        <img
                          src={asset.src}
                          alt={asset.label}
                          className="max-w-full max-h-full object-contain"
                        />
                      ) : (
                        <ImageIcon
                          className="w-6 h-6 opacity-50"
                          style={{ color: 'var(--oc-text-muted)' }}
                        />
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div
                          className="text-[12px] font-semibold truncate"
                          style={{ color: 'var(--oc-text)' }}
                        >
                          {asset.label}
                        </div>
                        <div
                          className="oc-font-mono tabular-nums text-[10.5px]"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          {asset.kind.toUpperCase()} · {asset.width} × {asset.height}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`handoff-asset-copy-${asset.id}`}
                        disabled={!payload}
                        onClick={() => void handleCopy(asset)}
                        className="h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-40"
                        style={{
                          background: 'var(--oc-accent-soft)',
                          color: 'var(--oc-accent)',
                        }}
                      >
                        {copiedId === asset.id ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <ClipboardCopy className="w-3 h-3" />
                        )}
                        <span>
                          {copiedId === asset.id ? 'Copied' : isSvg ? 'Copy SVG' : 'Copy URL'}
                        </span>
                      </button>
                    </div>

                    {fallbackAsset?.id === asset.id && (
                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                          Clipboard unavailable — press ⌘C / Ctrl+C to copy:
                        </span>
                        <textarea
                          readOnly
                          rows={2}
                          value={fallbackAsset.text}
                          onFocus={(e) => e.currentTarget.select()}
                          className="oc-font-mono text-[10.5px] p-1.5 rounded-lg w-full resize-none"
                          style={{
                            background: 'var(--oc-surface-alt)',
                            color: 'var(--oc-text)',
                            border: '1px solid var(--oc-border)',
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
