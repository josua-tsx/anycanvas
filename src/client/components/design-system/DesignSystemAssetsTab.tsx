import { Paperclip, Trash2, Type, Upload } from 'lucide-react';
import type {
  BoardFont,
  BoardFontStyle,
  BoardReference,
  BoardReferenceRole,
} from '../../../shared/types.js';

export interface DesignSystemAssetsTabProps {
  isGuest?: boolean;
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
  return (
    <div data-testid="ds-panel-assets" className="space-y-4">
      {hasUploadReference && (
        <div
          data-testid="board-references-section"
          className="space-y-2 pb-3.5"
          style={{ borderBottom: '1px solid var(--oc-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <Paperclip className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
              References ({references.length})
            </span>
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Reference role"
                value={refRole}
                onChange={(e) => onRefRoleChange(e.target.value as BoardReferenceRole)}
                className="rounded border px-1.5 py-0.5 text-[11px]"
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
              <label
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer"
                style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
              >
                <Upload className="w-3 h-3" />
                Attach
                <input
                  data-testid="upload-reference-file"
                  type="file"
                  accept={
                    isGuest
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
          </div>
          {isGuest && (
            <p
              data-testid="guest-binary-upload-notice"
              className="text-[11px] leading-snug"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Guest mode supports text/SVG references (.md, .txt, .css, .json, .svg). Sign in with
              GitHub or Google to upload images or PDFs.
            </p>
          )}
          {references.length > 0 && (
            <ul data-testid="board-references-list" className="space-y-1.5">
              {references.map((ref) => (
                <li
                  key={ref.id}
                  className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate">{ref.filename}</div>
                    <div className="text-[10px]" style={{ color: 'var(--oc-text-muted)' }}>
                      {ref.kind} · {ref.role}
                      {ref.status === 'degraded' ? ' · degraded (text only)' : ''}
                    </div>
                  </div>
                  {onDeleteReference && (
                    <button
                      type="button"
                      aria-label={`Delete reference ${ref.filename}`}
                      onClick={() => void onDeleteReference(ref.id)}
                      className="p-1 cursor-pointer"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {hasUploadFont && (
        <div className="space-y-2">
          <span className="flex items-center gap-1.5 text-xs font-medium">
            <Type className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
            Custom Fonts ({fonts.length})
          </span>
          {isGuest ? (
            <p
              data-testid="guest-font-signin-prompt"
              className="rounded-md border px-2.5 py-2 text-[11px] leading-snug"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              Sign in with GitHub or Google to upload custom font files (.woff2, .ttf, .otf).
            </p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  data-testid="custom-font-family"
                  type="text"
                  value={fontFamily}
                  onChange={(e) => onFontFamilyChange(e.target.value)}
                  placeholder="Family name"
                  className="col-span-2 rounded border px-2 py-1 text-[11px]"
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
                  className="rounded border px-2 py-1 text-[11px]"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="Font style"
                  value={fontStyle}
                  onChange={(e) => onFontStyleChange(e.target.value as BoardFontStyle)}
                  className="rounded border px-2 py-1 text-[11px]"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  <option value="normal">normal</option>
                  <option value="italic">italic</option>
                </select>
                <label
                  className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] cursor-pointer"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
                >
                  <Upload className="w-3 h-3" />
                  Upload Font (.woff2/.ttf/.otf)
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
            </>
          )}
          {fonts.length > 0 && (
            <ul data-testid="board-fonts-list" className="space-y-1">
              {fonts.map((f) => (
                <li
                  key={f.id}
                  className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1 text-[11px]"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <span className="truncate">
                    {f.family} ({f.weight} {f.style})
                  </span>
                  {onDeleteFont && (
                    <button
                      type="button"
                      aria-label={`Delete font ${f.family}`}
                      onClick={() => void onDeleteFont(f.id)}
                      className="p-1 cursor-pointer"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
