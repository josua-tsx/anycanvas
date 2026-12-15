import { FolderSearch, Layers, RefreshCw, Save, Sparkles, Unlink, Upload, X } from 'lucide-react';
import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { serializeRootTokensCss } from '../../shared/css-tokens.js';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import { parseDesignTokens, TokenImportError } from '../../shared/token-importer.js';
import type {
  Board,
  BoardFont,
  BoardFontStyle,
  BoardReference,
  BoardReferenceRole,
  DesignSystemApplyMode,
} from '../../shared/types.js';
import type { DesignSystemPanelTab, useDesignSystemPanel } from '../hooks/useDesignSystemPanel.js';
import * as api from '../lib/api.js';
import { DesignSystemAssetsTab } from './design-system/DesignSystemAssetsTab.js';

export interface DesignSystemPanelProps {
  panel: ReturnType<typeof useDesignSystemPanel>;
  board: Board | null;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  references: BoardReference[];
  setReferences?: Dispatch<SetStateAction<BoardReference[]>>;
  fonts: BoardFont[];
  setFonts?: Dispatch<SetStateAction<BoardFont[]>>;
  localFsEnabled?: boolean;
  isGuest?: boolean;
  readOnly?: boolean;
  onShowToast?: (message: string) => void;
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
  panel,
  board,
  setBoards,
  references,
  setReferences,
  fonts,
  setFonts,
  localFsEnabled = true,
  isGuest = false,
  readOnly = false,
  onShowToast,
}: DesignSystemPanelProps) {
  const [selectedPresetId, setSelectedPresetId] = useState(DESIGN_PRESETS[0]?.id ?? 'web-app');
  const [applyMode, setApplyMode] = useState<DesignSystemApplyMode>('merge');
  const [importText, setImportText] = useState('');
  const [scanPath, setScanPath] = useState('.');
  const [linkedPath, setLinkedPath] = useState(board?.linkedDesignMdPath ?? '');
  const [busyAction, setBusyAction] = useState(false);

  const [refRole, setRefRole] = useState<BoardReferenceRole>('inspiration');
  const [fontFamily, setFontFamily] = useState('');
  const [fontWeight, setFontWeight] = useState('400');
  const [fontStyle, setFontStyle] = useState<BoardFontStyle>('normal');

  useEffect(() => {
    setLinkedPath(board?.linkedDesignMdPath ?? '');
  }, [board?.linkedDesignMdPath]);

  useEffect(() => {
    if (!panel.open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        panel.closePanel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [panel]);

  if (!panel.open || !board) {
    return null;
  }

  const tabs: Array<{ id: DesignSystemPanelTab; label: string }> = [
    { id: 'skill', label: 'Design Skill' },
    { id: 'tokens', label: 'Tokens & DESIGN.md' },
    { id: 'references', label: 'References & Fonts' },
  ];

  const handleStageBlueprint = () => {
    if (readOnly) return;
    const preset = DESIGN_PRESETS.find((p) => p.id === selectedPresetId);
    if (!preset) return;
    panel.stageIncomingDraft({
      designMd: preset.designMd,
      mode: applyMode,
      label: preset.name,
    });
  };

  const handleImportTokens = () => {
    if (readOnly) return;
    const trimmed = importText.trim();
    if (!trimmed) {
      panel.setErrorMessage('Paste CSS :root, Tailwind @theme, or W3C/Figma JSON tokens first.');
      return;
    }
    try {
      const parsed = parseDesignTokens(trimmed);
      const tokensCss = serializeRootTokensCss(parsed);
      panel.stageIncomingDraft({
        tokensCss,
        mode: applyMode,
        label: 'imported tokens',
      });
    } catch (err) {
      panel.setErrorMessage(
        err instanceof TokenImportError || err instanceof Error
          ? err.message
          : 'Invalid token format.',
      );
    }
  };

  const handleScanCodebase = async () => {
    if (readOnly || !localFsEnabled || busyAction) return;
    setBusyAction(true);
    panel.setErrorMessage(null);
    try {
      const res = await api.scanCodebaseDesignSystem(board.id, {
        rootPath: scanPath.trim() || '.',
        mode: applyMode,
        dryRun: true,
      });
      panel.stageIncomingDraft({
        tokensCss: res.scan.tokensCss,
        designMd: res.scan.designMd || undefined,
        mode: applyMode,
        label: 'codebase scan',
      });
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Codebase scan failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRefreshLinkedDesignMd = async () => {
    if (readOnly || !localFsEnabled || busyAction) return;
    const targetPath = linkedPath.trim();
    if (!targetPath) {
      panel.setErrorMessage('Enter a local DESIGN.md path first.');
      return;
    }
    setBusyAction(true);
    panel.setErrorMessage(null);
    try {
      const updated = await api.refreshBoardDesignMd(board.id, targetPath);
      setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      panel.updateDraftDesignMd(updated.designMd);
      panel.setStatusMessage('Refreshed DESIGN.md from disk.');
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Failed to refresh DESIGN.md.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUnlinkDesignMd = async () => {
    if (readOnly || !localFsEnabled || busyAction) return;
    setBusyAction(true);
    panel.setErrorMessage(null);
    try {
      const updated = await api.updateBoard(board.id, { linkedDesignMdPath: null });
      setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setLinkedPath('');
      panel.setStatusMessage('Unlinked local DESIGN.md.');
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Failed to unlink DESIGN.md.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReferenceUpload = async (file: File | undefined) => {
    if (!file || readOnly) return;
    try {
      const isText = /\.(md|txt|css|json|svg)$/i.test(file.name);
      const payload = isText
        ? { text: await file.text(), filename: file.name, role: refRole }
        : { dataUrl: await readFileAsDataUrl(file), filename: file.name, role: refRole };
      const created = await api.uploadBoardReference(board.id, payload);
      setReferences?.((prev) => [created, ...prev]);
      onShowToast?.(`Uploaded reference "${file.name}".`);
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Failed to upload reference.');
    }
  };

  const handleDeleteReference = async (referenceId: string) => {
    if (readOnly) return;
    try {
      await api.deleteBoardReference(referenceId);
      setReferences?.((prev) => prev.filter((r) => r.id !== referenceId));
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Failed to delete reference.');
    }
  };

  const handleFontUpload = async (file: File | undefined) => {
    if (!file || readOnly) return;
    const family = fontFamily.trim() || file.name.replace(/\.[^.]+$/, '');
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const created = await api.uploadBoardFont(board.id, {
        dataUrl,
        filename: file.name,
        family,
        weight: fontWeight.trim() || '400',
        style: fontStyle,
      });
      setFonts?.((prev) => [created, ...prev]);
      setFontFamily('');
      onShowToast?.(`Uploaded font "${created.family}".`);
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Failed to upload font.');
    }
  };

  const handleDeleteFont = async (fontId: string) => {
    if (readOnly) return;
    try {
      await api.deleteBoardFont(fontId);
      setFonts?.((prev) => prev.filter((f) => f.id !== fontId));
    } catch (err) {
      panel.setErrorMessage(err instanceof Error ? err.message : 'Failed to delete font.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(10, 12, 16, 0.5)' }}
      onClick={panel.closePanel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Design System"
        data-testid="design-system-panel"
        className="w-full max-w-3xl max-h-[84vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{
          background: 'var(--oc-bg)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-3 px-5 py-3.5 border-b shrink-0"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold truncate">Design System</h2>
            <p className="text-[12px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
              {board.name}
            </p>
          </div>
          <button
            type="button"
            data-testid="ds-panel-close-btn"
            aria-label="Close Design System"
            onClick={panel.closePanel}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className="flex items-center gap-1 px-5 py-2 border-b shrink-0"
          style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-surface)' }}
          role="tablist"
          aria-label="Design System tabs"
        >
          {tabs.map((item) => {
            const active = panel.tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                data-testid={`ds-tab-${item.id}`}
                aria-selected={active}
                onClick={() => panel.setTab(item.id)}
                className="px-3 py-1.5 rounded-lg text-[12.5px] font-medium cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--oc-surface-2)' : 'transparent',
                  color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {panel.errorMessage && (
          <div
            data-testid="ds-panel-error"
            role="alert"
            className="mx-5 mt-3 px-3 py-2 rounded-lg border text-[12px]"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'var(--oc-danger)',
              color: 'var(--oc-danger)',
            }}
          >
            {panel.errorMessage}
          </div>
        )}

        {panel.statusMessage && !panel.errorMessage && (
          <div
            data-testid="ds-panel-status"
            className="mx-5 mt-3 px-3 py-2 rounded-lg border text-[12px]"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            {panel.statusMessage}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {panel.tab === 'skill' && (
            <div data-testid="ds-skill-tab" className="space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="text-[13.5px] font-semibold">Output-Type Blueprint</h3>
                  <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Stage a structural blueprint into your DESIGN.md draft before saving.
                  </p>
                </div>
                <div
                  className="inline-flex items-center p-0.5 rounded-lg border"
                  style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-surface)' }}
                >
                  {(['merge', 'replace'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`ds-apply-mode-${mode}`}
                      onClick={() => setApplyMode(mode)}
                      className="px-2.5 py-1 rounded-md text-[11.5px] font-medium capitalize cursor-pointer"
                      style={{
                        background: applyMode === mode ? 'var(--oc-surface-2)' : 'transparent',
                        color: applyMode === mode ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                      }}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {DESIGN_PRESETS.map((preset) => {
                  const selected = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`ds-blueprint-${preset.id}`}
                      onClick={() => setSelectedPresetId(preset.id)}
                      className="text-left p-3 rounded-xl border cursor-pointer transition-colors"
                      style={{
                        background: selected ? 'var(--oc-surface-2)' : 'var(--oc-surface)',
                        borderColor: selected ? 'var(--oc-accent)' : 'var(--oc-border)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Layers className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
                        <span className="text-[12.5px] font-semibold">{preset.name}</span>
                      </div>
                      <p className="text-[11.5px] mt-1" style={{ color: 'var(--oc-text-muted)' }}>
                        {preset.summary}
                      </p>
                    </button>
                  );
                })}
              </div>

              {!readOnly && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    data-testid="ds-stage-blueprint-btn"
                    onClick={handleStageBlueprint}
                    className="h-8 px-3 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Stage Blueprint ({applyMode})</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {panel.tab === 'tokens' && (
            <div data-testid="ds-tokens-tab" className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="ds-tokens-css-input" className="text-[12px] font-semibold block">
                    Shared CSS Tokens (:root)
                  </label>
                  <textarea
                    id="ds-tokens-css-input"
                    data-testid="ds-tokens-css-textarea"
                    rows={10}
                    readOnly={readOnly}
                    value={panel.draftTokensCss}
                    onChange={(e) => panel.updateDraftTokensCss(e.target.value)}
                    placeholder=":root { --brand: #0369a1; }"
                    className="w-full rounded-xl border p-3 text-[12px] font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ds-design-md-input" className="text-[12px] font-semibold block">
                    DESIGN.md Guidelines
                  </label>
                  <textarea
                    id="ds-design-md-input"
                    data-testid="ds-design-md-textarea"
                    rows={10}
                    readOnly={readOnly}
                    value={panel.draftDesignMd}
                    onChange={(e) => panel.updateDraftDesignMd(e.target.value)}
                    placeholder="# Design Guidelines"
                    className="w-full rounded-xl border p-3 text-[12px] font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                </div>
              </div>

              {!readOnly && (
                <div
                  className="p-3.5 rounded-xl border space-y-2.5"
                  style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold">Paste / Import Tokens</span>
                    <div className="inline-flex items-center gap-1">
                      {(['merge', 'replace'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setApplyMode(mode)}
                          className="px-2 py-0.5 rounded text-[11px] font-medium capitalize cursor-pointer"
                          style={{
                            background: applyMode === mode ? 'var(--oc-surface-2)' : 'transparent',
                            color: applyMode === mode ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                          }}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    data-testid="ds-import-tokens-textarea"
                    rows={3}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder=':root { --accent: #0ea5e9; } or { "color": { "brand": { "$value": "#0369a1" } } }'
                    className="w-full rounded-lg border p-2.5 text-[11.5px] font-mono outline-none"
                    style={{
                      background: 'var(--oc-bg)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="ds-import-tokens-btn"
                      onClick={handleImportTokens}
                      className="h-7 px-3 rounded-lg border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Import into Draft</span>
                    </button>
                  </div>
                </div>
              )}

              {localFsEnabled && !readOnly && (
                <div
                  className="p-3.5 rounded-xl border space-y-3"
                  style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      data-testid="ds-scan-path-input"
                      type="text"
                      value={scanPath}
                      onChange={(e) => setScanPath(e.target.value)}
                      placeholder="Local repo path (e.g. .)"
                      className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg border text-[12px] font-mono outline-none"
                      style={{
                        background: 'var(--oc-bg)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    />
                    <button
                      type="button"
                      data-testid="ds-scan-codebase-btn"
                      disabled={busyAction}
                      onClick={() => void handleScanCodebase()}
                      className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    >
                      <FolderSearch className="w-3.5 h-3.5" />
                      <span>Scan Codebase</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      data-testid="ds-linked-design-md-input"
                      type="text"
                      value={linkedPath}
                      onChange={(e) => setLinkedPath(e.target.value)}
                      placeholder="/path/to/DESIGN.md"
                      className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg border text-[12px] font-mono outline-none"
                      style={{
                        background: 'var(--oc-bg)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    />
                    <button
                      type="button"
                      data-testid="ds-refresh-linked-btn"
                      disabled={busyAction}
                      onClick={() => void handleRefreshLinkedDesignMd()}
                      className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh</span>
                    </button>
                    {board.linkedDesignMdPath && (
                      <button
                        type="button"
                        data-testid="ds-unlink-design-md-btn"
                        disabled={busyAction}
                        onClick={() => void handleUnlinkDesignMd()}
                        className="h-8 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        style={{
                          background: 'var(--oc-surface-2)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text-muted)',
                        }}
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        <span>Unlink</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {panel.tab === 'references' && (
            <DesignSystemAssetsTab
              isGuest={isGuest}
              readOnly={readOnly}
              references={references}
              fonts={fonts}
              hasUploadReference={Boolean(setReferences)}
              onReferenceUpload={(file) => void handleReferenceUpload(file)}
              onDeleteReference={handleDeleteReference}
              refRole={refRole}
              onRefRoleChange={setRefRole}
              hasUploadFont={Boolean(setFonts)}
              fontFamily={fontFamily}
              onFontFamilyChange={setFontFamily}
              fontWeight={fontWeight}
              onFontWeightChange={setFontWeight}
              fontStyle={fontStyle}
              onFontStyleChange={setFontStyle}
              onFontUpload={(file) => void handleFontUpload(file)}
              onDeleteFont={handleDeleteFont}
            />
          )}
        </div>

        <div
          className="flex items-center justify-between gap-3 px-5 py-3 border-t shrink-0"
          style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-surface)' }}
        >
          <span className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
            {readOnly
              ? 'Read-only viewer access'
              : panel.dirty
                ? 'Unsaved draft changes'
                : 'Up to date'}
          </span>
          <div className="flex items-center gap-2">
            {panel.dirty && !readOnly && (
              <button
                type="button"
                data-testid="ds-discard-btn"
                onClick={panel.discardDraft}
                className="h-8 px-3 rounded-lg border text-[12px] font-medium cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Discard
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                data-testid="ds-save-btn"
                disabled={!panel.dirty || panel.saving}
                onClick={() => void panel.saveDraft()}
                className="h-8 px-3.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
              >
                <Save className="w-3.5 h-3.5" />
                <span>{panel.saving ? 'Saving…' : 'Save'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
