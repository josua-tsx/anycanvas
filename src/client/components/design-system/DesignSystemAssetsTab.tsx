import { Paperclip, Type, Upload } from 'lucide-react';
import { useState } from 'react';
import type {
  BoardFont,
  BoardFontStyle,
  BoardReference,
  BoardReferenceRole,
} from '../../../shared/types.js';

export interface DesignSystemAssetsTabProps {
  isGuest?: boolean;
  maxAssetBytes?: number;
  readOnly?: boolean;
  references: BoardReference[];
  fonts: BoardFont[];
  hasUploadReference: boolean;
  onReferenceUpload: (file: File | undefined) => void;
  onDeleteReference?: (referenceId: string) => Promise<void>;
  refRole: BoardReferenceRole;
  onRefRoleChange: (role: BoardReferenceRole) => void;
  hasUploadFont: boolean;
  fontFamily: string;
  onFontFamilyChange: (value: string) => void;
  fontWeight: string;
  onFontWeightChange: (value: string) => void;
  fontStyle: BoardFontStyle;
  onFontStyleChange: (style: BoardFontStyle) => void;
  onFontUpload: (file: File | undefined) => void;
  onDeleteFont?: (fontId: string) => Promise<void>;
}

export function DesignSystemAssetsTab({
  isGuest = false,
  maxAssetBytes = 0,
  readOnly = false,
  references,
  fonts,
  hasUploadReference,
  onReferenceUpload,
  onDeleteReference,
  refRole,
  onRefRoleChange,
  hasUploadFont,
  fontFamily,
  onFontFamilyChange,
  fontWeight,
  onFontWeightChange,
  fontStyle,
  onFontStyleChange,
  onFontUpload,
  onDeleteFont,
}: DesignSystemAssetsTabProps) {
  const [segment, setSegment] = useState<'references' | 'fonts'>('references');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const uploadsBlocked = isGuest && (maxAssetBytes ?? 0) === 0;

  return (
    <div data-testid="ds-panel-assets" className="space-y-4">
      <div>
        <h2 className="text-[15px] font-semibold">Board assets</h2>
        <p className="text-[12px] mt-0.5" style={{ color: 'var(--oc-text-muted)' }}>
          Available to every screen on this board.
        </p>
      </div>

      <div
        role="group"
        aria-label="Asset category"
        className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <button
          type="button"
          data-testid="ds-assets-tab-references"
          aria-pressed={segment === 'references'}
          onClick={() => {
            setSegment('references');
            setConfirmRemoveId(null);
          }}
          className="h-7 rounded-lg text-[11.5px] font-medium cursor-pointer"
          style={{
            background: segment === 'references' ? 'var(--oc-active-row-bg)' : 'transparent',
            color: segment === 'references' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
          }}
        >
          References ({references.length})
        </button>
        <button
          type="button"
          data-testid="ds-assets-tab-fonts"
          aria-pressed={segment === 'fonts'}
          onClick={() => {
            setSegment('fonts');
            setConfirmRemoveId(null);
          }}
          className="h-7 rounded-lg text-[11.5px] font-medium cursor-pointer"
          style={{
            background: segment === 'fonts' ? 'var(--oc-active-row-bg)' : 'transparent',
            color: segment === 'fonts' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
          }}
        >
          Fonts ({fonts.length})
        </button>
      </div>

      {segment === 'references' ? (
        <div data-testid="board-references-section" className="space-y-3">
          {uploadsBlocked && !readOnly && (
            <p
              data-testid="guest-binary-upload-notice"
              className="rounded-xl border px-3 py-2 text-[11px] leading-snug"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              Guest mode supports text/SVG references (.md, .txt, .css, .json, .svg). Sign in with
              GitHub or Google to upload images or PDFs.
            </p>
          )}

          {references.length === 0 ? (
            <p className="text-xs py-2" style={{ color: 'var(--oc-text-muted)' }}>
              No reference files attached yet.
            </p>
          ) : (
            <ul data-testid="board-references-list" className="space-y-1.5">
              {references.map((ref) => {
                const armed = confirmRemoveId === `ref:${ref.id}`;
                return (
                  <li
                    key={ref.id}
                    className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-[11.5px]"
                    style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-mono font-bold shrink-0"
                        style={{ background: 'var(--oc-bg)', color: 'var(--oc-accent)' }}
                      >
                        {ref.kind === 'pdf' ? 'PDF' : ref.kind === 'image' ? 'IMG' : 'TXT'}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{ref.filename}</div>
                        <div className="text-[10px]" style={{ color: 'var(--oc-text-muted)' }}>
                          {ref.kind} ({ref.role}){ref.status === 'degraded' ? ', degraded' : ''}
                        </div>
                      </div>
                    </div>
                    {onDeleteReference && !readOnly && (
                      <button
                        type="button"
                        data-testid={`ds-remove-ref-${ref.id}`}
                        aria-label={
                          armed ? `Confirm remove ${ref.filename}` : `Remove ${ref.filename}`
                        }
                        onClick={() => {
                          if (armed) {
                            setConfirmRemoveId(null);
                            void onDeleteReference(ref.id);
                          } else {
                            setConfirmRemoveId(`ref:${ref.id}`);
                          }
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer shrink-0"
                        style={{
                          color: armed ? '#ffffff' : 'var(--oc-danger)',
                          background: armed ? 'var(--oc-danger)' : 'transparent',
                        }}
                      >
                        {armed ? 'Confirm' : 'Remove'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {hasUploadReference && !readOnly && (
            <div className="flex items-center gap-2 pt-1">
              <select
                aria-label="Reference role"
                value={refRole}
                onChange={(e) => onRefRoleChange(e.target.value as BoardReferenceRole)}
                className="h-8 rounded-lg border px-2 text-[11.5px]"
                style={{
                  background: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                <option value="inspiration">inspiration</option>
                <option value="brand">brand</option>
                <option value="wireframe">wireframe</option>
                <option value="spec">spec</option>
                <option value="tokens">tokens</option>
                <option value="other">other</option>
              </select>
              <label className="oc-sky-cta flex-1 h-8 rounded-full text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                <Paperclip className="w-3.5 h-3.5" />
                <span>Attach reference</span>
                <input
                  data-testid="upload-reference-file"
                  type="file"
                  accept={
                    uploadsBlocked
                      ? '.md,.txt,.css,.json,.svg'
                      : '.png,.jpg,.jpeg,.webp,.gif,.pdf,.md,.txt,.css,.json,.svg'
                  }
                  className="hidden"
                  onChange={(e) => {
                    onReferenceUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          )}
        </div>
      ) : (
        <div data-testid="board-fonts-section" className="space-y-3">
          {fonts.length === 0 ? (
            <p className="text-xs py-2" style={{ color: 'var(--oc-text-muted)' }}>
              No custom fonts uploaded yet.
            </p>
          ) : (
            <ul data-testid="board-fonts-list" className="space-y-1.5">
              {fonts.map((f) => {
                const armed = confirmRemoveId === `font:${f.id}`;
                return (
                  <li
                    key={f.id}
                    className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-[11.5px]"
                    style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[13px] font-semibold shrink-0"
                        style={{
                          background: 'var(--oc-bg)',
                          color: 'var(--oc-text)',
                          fontFamily: f.family,
                        }}
                      >
                        Aa
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{f.family}</div>
                        <div className="text-[10px]" style={{ color: 'var(--oc-text-muted)' }}>
                          {f.weight}, {f.style}
                        </div>
                      </div>
                    </div>
                    {onDeleteFont && !readOnly && (
                      <button
                        type="button"
                        data-testid={`ds-remove-font-${f.id}`}
                        aria-label={armed ? `Confirm remove ${f.family}` : `Remove ${f.family}`}
                        onClick={() => {
                          if (armed) {
                            setConfirmRemoveId(null);
                            void onDeleteFont(f.id);
                          } else {
                            setConfirmRemoveId(`font:${f.id}`);
                          }
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer shrink-0"
                        style={{
                          color: armed ? '#ffffff' : 'var(--oc-danger)',
                          background: armed ? 'var(--oc-danger)' : 'transparent',
                        }}
                      >
                        {armed ? 'Confirm' : 'Remove'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {hasUploadFont &&
            !readOnly &&
            (uploadsBlocked ? (
              <p
                data-testid="guest-font-signin-prompt"
                className="rounded-xl border px-3 py-2 text-[11px] leading-snug"
                style={{
                  background: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                Sign in with GitHub or Google to upload custom font files (.woff2, .ttf, .otf).
              </p>
            ) : (
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-3 gap-1.5">
                  <input
                    data-testid="custom-font-family"
                    type="text"
                    value={fontFamily}
                    onChange={(e) => onFontFamilyChange(e.target.value)}
                    placeholder="Family name"
                    className="col-span-2 rounded-lg border px-2 py-1.5 text-[11.5px]"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                  <input
                    type="text"
                    value={fontWeight}
                    onChange={(e) => onFontWeightChange(e.target.value)}
                    placeholder="400"
                    aria-label="Font weight"
                    className="rounded-lg border px-2 py-1.5 text-[11.5px]"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Font style"
                    value={fontStyle}
                    onChange={(e) => onFontStyleChange(e.target.value as BoardFontStyle)}
                    className="h-8 rounded-lg border px-2 text-[11.5px]"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    <option value="normal">normal</option>
                    <option value="italic">italic</option>
                  </select>
                  <label className="oc-sky-cta flex-1 h-8 rounded-full text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                    <Type className="w-3.5 h-3.5" />
                    <Upload className="w-3 h-3" />
                    <span>Choose font</span>
                    <input
                      data-testid="upload-font-file"
                      type="file"
                      accept=".woff2,.ttf,.otf"
                      className="hidden"
                      onChange={(e) => {
                        onFontUpload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
