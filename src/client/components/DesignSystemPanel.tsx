import {
  AlertTriangle,
  FileText,
  Palette,
  Paperclip,
  RefreshCw,
  Trash2,
  Type,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import type {
  Board,
  BoardFont,
  BoardFontStyle,
  BoardReference,
  BoardReferenceRole,
} from '../../shared/types.js';

export interface DesignSystemPanelProps {
  board: Board;
  references?: BoardReference[];
  fonts?: BoardFont[];
  onSaveDesignSystem: (input: { designMd: string; tokensCss: string }) => Promise<void>;
  onRefreshFromDisk: (path?: string) => Promise<void>;
  onUnlinkPath: () => Promise<void>;
  onApplyPreset?: (presetId: string) => Promise<void>;
  onImportTokens?: (input: { content: string; format: 'auto' | 'css' | 'tailwind' | 'json' }) => Promise<number>;
  onUploadReference?: (input: {
    filename: string;
    role: BoardReferenceRole;
    dataUrl?: string;
    text?: string;
  }) => Promise<void>;
  onDeleteReference?: (referenceId: string) => Promise<void>;
  onUploadFont?: (input: {
    filename: string;
    family: string;
    weight: string;
    style: BoardFontStyle;
    dataUrl: string;
  }) => Promise<void>;
  onDeleteFont?: (fontId: string) => Promise<void>;
  onClose: () => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function DesignSystemPanel({
  board,
  references = [],
  fonts = [],
  onSaveDesignSystem,
  onRefreshFromDisk,
  onUnlinkPath,
  onApplyPreset,
  onImportTokens,
  onUploadReference,
  onDeleteReference,
  onUploadFont,
  onDeleteFont,
  onClose,
}: DesignSystemPanelProps) {
  const [designMd, setDesignMd] = useState(board.designMd);
  const [tokensCss, setTokensCss] = useState(board.tokensCss);
  const [linkedPath, setLinkedPath] = useState(board.linkedDesignMdPath ?? '');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(DESIGN_PRESETS[0]!.id);
  const [refRole, setRefRole] = useState<BoardReferenceRole>('inspiration');
  const [fontFamily, setFontFamily] = useState('');
  const [fontWeight, setFontWeight] = useState('400');
  const [fontStyle, setFontStyle] = useState<BoardFontStyle>('normal');
  const [busyAction, setBusyAction] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setDesignMd(board.designMd);
    setTokensCss(board.tokensCss);
    setLinkedPath(board.linkedDesignMdPath ?? '');
  }, [board.id, board.designMd, board.tokensCss, board.linkedDesignMdPath]);

  useEffect(() => {
    setErrorMessage(null);
    setStatusMessage(null);
  }, [board.id]);

  const handleSave = async () => {
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onSaveDesignSystem({ designMd, tokensCss });
      setStatusMessage('Saved design system.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save design system.');
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const trimmed = linkedPath.trim();
      await onRefreshFromDisk(trimmed.length > 0 ? trimmed : undefined);
      setStatusMessage('Refreshed DESIGN.md from disk.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to refresh DESIGN.md.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleUnlink = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    await onUnlinkPath();
    setLinkedPath('');
    setStatusMessage('Unlinked local DESIGN.md path.');
  };

  const handleApplyPreset = async () => {
    if (!onApplyPreset) return;
    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onApplyPreset(selectedPresetId);
      setStatusMessage('Applied studio design preset.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to apply preset.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleImportTokenFile = async (file: File | undefined) => {
    if (!file || !onImportTokens) return;
    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const content = await file.text();
      const count = await onImportTokens({ content, format: 'auto' });
      setStatusMessage(`Imported ${count} CSS token(s) from ${file.name}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to import tokens.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReferenceUpload = async (file: File | undefined) => {
    if (!file || !onUploadReference) return;
    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const lower = file.name.toLowerCase();
      if (/\.(md|markdown|txt|css|json|svg)$/i.test(lower)) {
        const text = await file.text();
        await onUploadReference({ filename: file.name, role: refRole, text });
      } else {
        const dataUrl = await readFileAsDataUrl(file);
        await onUploadReference({ filename: file.name, role: refRole, dataUrl });
      }
      setStatusMessage(`Attached reference "${file.name}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to attach reference.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleFontUpload = async (file: File | undefined) => {
    if (!file || !onUploadFont) return;
    const derivedFamily = fontFamily.trim() || file.name.replace(/\.[^.]+$/, '');
    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await onUploadFont({
        filename: file.name,
        family: derivedFamily,
        weight: fontWeight.trim() || '400',
        style: fontStyle,
        dataUrl,
      });
      setFontFamily('');
      setStatusMessage(`Uploaded custom font "${derivedFamily}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to upload font.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <aside
      data-testid="design-system-panel"
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div className="px-3 h-10 flex items-center justify-between" style={{ borderBottom: '1px solid var(--oc-hair)' }}>
        <div className="flex items-center gap-3 text-[12px]">
          <FileText className="w-3.5 h-3.5" style={{ color: 'var(--oc-mute)' }} />
          <span>DESIGN.md</span>
        </div>
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="h-7 px-2 rounded text-[11px] font-medium cursor-pointer"
          style={{ color: 'var(--oc-dock-mute)', border: '1px solid var(--oc-hair)' }}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        <button
          type="button"
          aria-label="Close Design System panel"
          onClick={onClose}
          className="p-1 rounded cursor-pointer"
          style={{ color: 'var(--oc-mute)' }}
        >
          <X className="w-4 h-4" />
        </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {errorMessage && (
          <div
            data-testid="design-md-error"
            role="alert"
            className="rounded-md border border-rose-500/40 bg-rose-950/60 p-2.5 text-xs text-rose-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {statusMessage && (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-2 text-xs text-emerald-200">
            {statusMessage}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-300" htmlFor="linked-design-md-path">
            Linked local DESIGN.md path
          </label>
          <input
            id="linked-design-md-path"
            type="text"
            value={linkedPath}
            onChange={(e) => setLinkedPath(e.target.value)}
            placeholder="/path/to/repo/DESIGN.md"
            className="w-full rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshing || (!linkedPath.trim() && !board.linkedDesignMdPath)}
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-2.5 py-1.5 text-xs font-medium text-slate-100 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh from Disk
            </button>
            {board.linkedDesignMdPath && (
              <button
                type="button"
                onClick={() => void handleUnlink()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                Unlink
              </button>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-300" htmlFor="board-design-md">
            DESIGN.md
          </label>
          <textarea
            id="board-design-md"
            rows={8}
            value={designMd}
            onChange={(e) => setDesignMd(e.target.value)}
            placeholder="# Design System guidelines..."
            className="w-full rounded-md bg-slate-950 border border-slate-700 p-2.5 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        {onApplyPreset && (
          <div className="space-y-1.5 pb-3 border-b" style={{ borderColor: 'var(--oc-hair)' }}>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300" htmlFor="design-preset-select">
              <Palette className="w-3.5 h-3.5" style={{ color: 'var(--oc-mute)' }} />
              Studio Design Presets
            </label>
            <div className="flex items-center gap-2">
              <select
                id="design-preset-select"
                data-testid="design-preset-select"
                value={selectedPresetId}
                onChange={(e) => setSelectedPresetId(e.target.value)}
                className="flex-1 rounded-md bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs text-slate-100"
              >
                {DESIGN_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="apply-preset-btn"
                disabled={busyAction}
                onClick={() => void handleApplyPreset()}
                className="rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-2.5 py-1.5 text-xs font-medium text-slate-100 cursor-pointer"
              >
                Apply
              </button>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--oc-mute)' }}>
              {DESIGN_PRESETS.find((p) => p.id === selectedPresetId)?.summary}
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-slate-300" htmlFor="board-tokens-css">
              Shared CSS Tokens (:root)
            </label>
            {onImportTokens && (
              <label
                className="inline-flex items-center gap-1 rounded border border-slate-700 hover:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 cursor-pointer"
                title="Import CSS :root, Tailwind @theme, or W3C/Figma JSON tokens"
              >
                <Upload className="w-3 h-3" />
                Import Tokens
                <input
                  data-testid="import-tokens-file"
                  type="file"
                  accept=".css,.json,.txt"
                  className="hidden"
                  onChange={(e) => {
                    void handleImportTokenFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
          <textarea
            id="board-tokens-css"
            rows={6}
            value={tokensCss}
            onChange={(e) => setTokensCss(e.target.value)}
            placeholder=":root { --brand: #4f46e5; }"
            className="w-full rounded-md bg-slate-950 border border-slate-700 p-2.5 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        {onUploadReference && (
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--oc-hair)' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Paperclip className="w-3.5 h-3.5" style={{ color: 'var(--oc-mute)' }} />
                References ({references.length})
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Reference role"
                  value={refRole}
                  onChange={(e) => setRefRole(e.target.value as BoardReferenceRole)}
                  className="rounded bg-slate-950 border border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-200"
                >
                  <option value="inspiration">inspiration</option>
                  <option value="brand">brand</option>
                  <option value="wireframe">wireframe</option>
                  <option value="spec">spec</option>
                  <option value="tokens">tokens</option>
                  <option value="other">other</option>
                </select>
                <label className="inline-flex items-center gap-1 rounded border border-slate-700 hover:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 cursor-pointer">
                  <Upload className="w-3 h-3" />
                  Attach
                  <input
                    data-testid="upload-reference-file"
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.md,.txt,.css,.json,.svg"
                    className="hidden"
                    onChange={(e) => {
                      void handleReferenceUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
            {references.length > 0 && (
              <ul data-testid="board-references-list" className="space-y-1.5">
                {references.map((ref) => (
                  <li
                    key={ref.id}
                    className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-2 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-slate-200">{ref.filename}</div>
                      <div className="text-[10px]" style={{ color: 'var(--oc-mute)' }}>
                        {ref.kind} · {ref.role}
                        {ref.status === 'degraded' ? ' · degraded (text only)' : ''}
                      </div>
                    </div>
                    {onDeleteReference && (
                      <button
                        type="button"
                        aria-label={`Delete reference ${ref.filename}`}
                        onClick={() => void onDeleteReference(ref.id)}
                        className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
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

        {onUploadFont && (
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--oc-hair)' }}>
            <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Type className="w-3.5 h-3.5" style={{ color: 'var(--oc-mute)' }} />
              Custom Fonts ({fonts.length})
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                data-testid="custom-font-family"
                type="text"
                value={fontFamily}
                onChange={(e) => setFontFamily(e.target.value)}
                placeholder="Family name"
                className="col-span-2 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] text-slate-100 placeholder-slate-500"
              />
              <input
                type="text"
                value={fontWeight}
                onChange={(e) => setFontWeight(e.target.value)}
                placeholder="400"
                aria-label="Font weight"
                className="rounded bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] text-slate-100"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <select
                aria-label="Font style"
                value={fontStyle}
                onChange={(e) => setFontStyle(e.target.value as BoardFontStyle)}
                className="rounded bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] text-slate-200"
              >
                <option value="normal">normal</option>
                <option value="italic">italic</option>
              </select>
              <label className="inline-flex items-center gap-1 rounded border border-slate-700 hover:bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 cursor-pointer">
                <Upload className="w-3 h-3" />
                Upload Font (.woff2/.ttf/.otf)
                <input
                  data-testid="upload-font-file"
                  type="file"
                  accept=".woff2,.ttf,.otf"
                  className="hidden"
                  onChange={(e) => {
                    void handleFontUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {fonts.length > 0 && (
              <ul data-testid="board-fonts-list" className="space-y-1">
                {fonts.map((f) => (
                  <li
                    key={f.id}
                    className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px]"
                  >
                    <span className="truncate text-slate-200">
                      {f.family} ({f.weight} {f.style})
                    </span>
                    {onDeleteFont && (
                      <button
                        type="button"
                        aria-label={`Delete font ${f.family}`}
                        onClick={() => void onDeleteFont(f.id)}
                        className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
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

      <div className="p-4 border-t border-slate-800">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="w-full rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Design System'}
        </button>
      </div>
    </aside>
  );
}
