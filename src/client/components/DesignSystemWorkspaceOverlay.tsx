import { AlertTriangle, ArrowLeft, Columns2, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { extractRootCssVariables } from '../../shared/css-tokens.js';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type {
  Artboard,
  Board,
  BoardFont,
  BoardFontStyle,
  BoardReference,
  BoardReferenceRole,
  CodebaseScanResult,
  DesignSystemApplyMode,
} from '../../shared/types.js';
import type { useDesignSystemWorkspace } from '../hooks/useDesignSystemWorkspace.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { DesignSystemAssetsTab } from './design-system/DesignSystemAssetsTab.js';
import { DesignSystemGuidelinesTab } from './design-system/DesignSystemGuidelinesTab.js';
import { DesignSystemReviewView } from './design-system/DesignSystemReviewView.js';
import { DesignSystemSourcesTab } from './design-system/DesignSystemSourcesTab.js';
import { DesignSystemStylesTab } from './design-system/DesignSystemStylesTab.js';

export interface DesignSystemWorkspaceOverlayProps {
  workspace: ReturnType<typeof useDesignSystemWorkspace>;
  board: Board | null;
  artboards: Artboard[];
  boardFonts: BoardFont[];
  references: BoardReference[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  localFsEnabled?: boolean;
  isGuest?: boolean;
  readOnly?: boolean;
  onRefreshFromDisk: (path?: string) => Promise<void>;
  onUnlinkPath: () => Promise<void>;
  onScanCodebase?: (input: {
    rootPath: string;
    dryRun: boolean;
    mode?: DesignSystemApplyMode;
  }) => Promise<CodebaseScanResult>;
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
  onImportTokens?: (input: {
    content: string;
    format: 'auto' | 'css' | 'tailwind' | 'json';
  }) => Promise<number>;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function DesignSystemWorkspaceOverlay({
  workspace,
  board,
  artboards,
  boardFonts,
  references,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  localFsEnabled = true,
  isGuest = false,
  readOnly = false,
  onRefreshFromDisk,
  onUnlinkPath,
  onScanCodebase,
  onUploadReference,
  onDeleteReference,
  onUploadFont,
  onDeleteFont,
}: DesignSystemWorkspaceOverlayProps) {
  const [linkedPath, setLinkedPath] = useState(board?.linkedDesignMdPath ?? '');
  const [scanPath, setScanPath] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState(DESIGN_PRESETS[0]!.id);
  const [refRole, setRefRole] = useState<BoardReferenceRole>('inspiration');
  const [fontFamily, setFontFamily] = useState('');
  const [fontWeight, setFontWeight] = useState('400');
  const [fontStyle, setFontStyle] = useState<BoardFontStyle>('normal');
  const [busyAction, setBusyAction] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setLinkedPath(board?.linkedDesignMdPath ?? '');
  }, [board?.linkedDesignMdPath]);

  useEffect(() => {
    if (!workspace.open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (workspace.reviewMode) {
          workspace.setReviewMode(false);
          workspace.setCompareMode(false);
        } else {
          workspace.closeWorkspace();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [workspace]);

  const activeArtboard = useMemo(
    () => artboards.find((a) => a.id === workspace.previewArtboardId) ?? artboards[0] ?? null,
    [artboards, workspace.previewArtboardId],
  );

  const beforeSrcDoc = useMemo(() => {
    if (!activeArtboard || !board) {
      return '';
    }
    return renderArtboardDocument({
      artboard: activeArtboard,
      boardTokensCss: board.tokensCss,
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
    });
  }, [activeArtboard, board, boardFonts, vendorBaseUrl, assetBaseUrl, cloudCsp]);

  const draftSrcDoc = useMemo(() => {
    if (!activeArtboard) {
      return '';
    }
    return renderArtboardDocument({
      artboard: activeArtboard,
      boardTokensCss: workspace.draftTokensCss,
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
    });
  }, [activeArtboard, workspace.draftTokensCss, boardFonts, vendorBaseUrl, assetBaseUrl, cloudCsp]);

  const parsedTokens = useMemo(
    () => extractRootCssVariables(workspace.draftTokensCss, 'board-tokens'),
    [workspace.draftTokensCss],
  );

  if (!workspace.open || !board) {
    return null;
  }

  const diffCount = workspace.reviewSummary.diffs.length;

  const handleScanCodebase = async () => {
    if (!onScanCodebase) return;
    setBusyAction(true);
    workspace.setErrorMessage(null);
    try {
      const scan = await onScanCodebase({ rootPath: scanPath.trim(), dryRun: true });
      workspace.stageSource({
        kind: 'scan',
        label: 'Codebase scan',
        tokensCss: scan.tokensCss,
        designMd: scan.designMd,
        scan,
      });
    } catch (err) {
      workspace.setErrorMessage(err instanceof Error ? err.message : 'Failed to scan codebase.');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePreviewPreset = () => {
    const preset = DESIGN_PRESETS.find((p) => p.id === selectedPresetId);
    if (!preset) return;
    workspace.stageSource({
      kind: 'blueprint',
      label: preset.name,
      presetId: preset.id,
      tokensCss: preset.tokensCss,
      designMd: preset.designMd,
    });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    workspace.setErrorMessage(null);
    try {
      const trimmed = linkedPath.trim();
      await onRefreshFromDisk(trimmed.length > 0 ? trimmed : undefined);
      workspace.setStatusMessage('Refreshed DESIGN.md from disk.');
    } catch (err) {
      workspace.setErrorMessage(
        err instanceof Error ? err.message : 'Failed to refresh DESIGN.md.',
      );
    } finally {
      setRefreshing(false);
    }
  };

  const handleUnlink = async () => {
    workspace.setErrorMessage(null);
    await onUnlinkPath();
    setLinkedPath('');
    workspace.setStatusMessage('Unlinked local DESIGN.md path.');
  };

  const handleReferenceUpload = async (file: File | undefined) => {
    if (!file || !onUploadReference) return;
    setBusyAction(true);
    workspace.setErrorMessage(null);
    try {
      const lower = file.name.toLowerCase();
      if (/\.(md|markdown|txt|css|json|svg)$/i.test(lower)) {
        const text = await file.text();
        await onUploadReference({ filename: file.name, role: refRole, text });
      } else {
        const dataUrl = await readFileAsDataUrl(file);
        await onUploadReference({ filename: file.name, role: refRole, dataUrl });
      }
      workspace.setStatusMessage(`Attached reference "${file.name}".`);
    } catch (err) {
      workspace.setErrorMessage(err instanceof Error ? err.message : 'Failed to attach reference.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleFontUpload = async (file: File | undefined) => {
    if (!file || !onUploadFont) return;
    const derivedFamily = fontFamily.trim() || file.name.replace(/\.[^.]+$/, '');
    setBusyAction(true);
    workspace.setErrorMessage(null);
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
      workspace.setStatusMessage(`Uploaded custom font "${derivedFamily}".`);
    } catch (err) {
      workspace.setErrorMessage(err instanceof Error ? err.message : 'Failed to upload font.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      data-testid="design-system-panel"
      role="dialog"
      aria-modal="true"
      aria-label="Design system workspace"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      {/* Top Floating Header Pills */}
      <header className="relative z-10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="oc-glass-pill h-10 px-2 rounded-full flex items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="ds-back-btn"
            onClick={workspace.closeWorkspace}
            className="h-7 px-2.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-white/10"
            style={{ color: 'var(--oc-text)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="truncate max-w-[140px]">{board.name}</span>
          </button>
          <span className="w-px h-4" style={{ background: 'var(--oc-border)' }} />
          <span className="pr-2 text-[12.5px] font-semibold">Design system</span>
        </div>

        <div className="oc-glass-pill h-10 px-2 rounded-full flex items-center gap-1.5">
          {workspace.lastUndoEntryId !== null && !workspace.hasTokenChanges && !readOnly && (
            <button
              type="button"
              data-testid="ds-undo-apply-btn"
              disabled={workspace.saving}
              onClick={() => void workspace.undoLastApply()}
              className="h-7 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-white/10"
              style={{ color: 'var(--oc-text)' }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Undo apply</span>
            </button>
          )}
          {workspace.hasTokenChanges && (
            <button
              type="button"
              data-testid="ds-discard-btn"
              onClick={workspace.discardChanges}
              className="h-7 px-3 rounded-full text-[12px] font-medium cursor-pointer hover:bg-white/10"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Discard
            </button>
          )}
          {!workspace.reviewMode && (
            <button
              type="button"
              data-testid="ds-review-btn"
              disabled={!workspace.hasTokenChanges}
              onClick={() => {
                workspace.setActiveTab('styles');
                workspace.setReviewMode(true);
                workspace.setCompareMode(true);
              }}
              className="oc-sky-cta h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-40"
            >
              {workspace.hasTokenChanges
                ? `Review ${diffCount || ''} ${diffCount === 1 ? 'change' : 'changes'}`.trim()
                : 'No changes'}
            </button>
          )}
        </div>
      </header>

      {/* Main Responsive 2-Column Stage */}
      <div className="relative z-10 flex-1 min-h-0 px-4 pb-4 grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-4 overflow-y-auto lg:overflow-hidden">
        {/* Left: Live Screen Preview + Split Compare + Thumbnail Strip */}
        <section className="flex flex-col min-w-0 min-h-[320px] lg:min-h-0 gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12.5px] font-semibold truncate">
              {activeArtboard ? `${board.name} / ${activeArtboard.title}` : 'No screens yet'}
            </div>
            <button
              type="button"
              data-testid="ds-compare-toggle"
              aria-pressed={workspace.compareMode}
              disabled={!workspace.hasTokenChanges || !activeArtboard}
              onClick={() => workspace.setCompareMode(!workspace.compareMode)}
              className="h-7 px-3 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              style={{
                background: workspace.compareMode ? 'var(--oc-active-row-bg)' : 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Compare</span>
            </button>
          </div>

          <div
            data-testid="ds-preview-stage"
            className="relative flex-1 min-h-[260px] rounded-2xl border overflow-hidden"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              boxShadow: 'var(--oc-shadow-lg)',
            }}
          >
            {activeArtboard ? (
              workspace.compareMode ? (
                <>
                  <iframe
                    title={`${activeArtboard.title} before`}
                    sandbox="allow-scripts"
                    srcDoc={beforeSrcDoc}
                    className="absolute inset-0 w-full h-full border-0 pointer-events-none"
                  />
                  <iframe
                    title={`${activeArtboard.title} draft`}
                    sandbox="allow-scripts"
                    srcDoc={draftSrcDoc}
                    className="absolute inset-0 w-full h-full border-0 pointer-events-none"
                    style={{ clipPath: `inset(0 0 0 ${workspace.compareCut}%)` }}
                  />
                  <span
                    className="absolute top-3 left-3 px-2 py-0.5 rounded-full text-[10.5px] font-semibold pointer-events-none"
                    style={{
                      background: 'var(--oc-surface)',
                      color: 'var(--oc-text)',
                      border: '1px solid var(--oc-border)',
                    }}
                  >
                    Before
                  </span>
                  <span
                    className="absolute top-3 right-3 px-2 py-0.5 rounded-full text-[10.5px] font-semibold pointer-events-none"
                    style={{
                      background: 'var(--oc-brand)',
                      color: '#ffffff',
                    }}
                  >
                    Draft
                  </span>
                  <div
                    className="absolute inset-y-0 w-0.5 pointer-events-none"
                    style={{ left: `${workspace.compareCut}%`, background: 'var(--oc-brand)' }}
                  />
                  <input
                    type="range"
                    data-testid="ds-compare-scrubber"
                    aria-label="Compare before and draft"
                    min={0}
                    max={100}
                    value={workspace.compareCut}
                    onChange={(e) => workspace.setCompareCut(Number(e.target.value))}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-10"
                  />
                </>
              ) : (
                <iframe
                  title={`${activeArtboard.title} preview`}
                  sandbox="allow-scripts"
                  srcDoc={draftSrcDoc}
                  className="w-full h-full border-0"
                />
              )
            ) : (
              <div
                className="w-full h-full flex items-center justify-center text-xs"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Add a screen to preview design system changes live.
              </div>
            )}
          </div>

          {artboards.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1 shrink-0">
              {artboards.map((art) => {
                const selected = activeArtboard?.id === art.id;
                return (
                  <button
                    key={art.id}
                    type="button"
                    data-testid={`ds-strip-screen-${art.id}`}
                    aria-pressed={selected}
                    onClick={() => workspace.setPreviewArtboardId(art.id)}
                    className="px-3 py-1.5 rounded-xl border text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors"
                    style={{
                      background: selected ? 'var(--oc-active-row-bg)' : 'var(--oc-surface)',
                      borderColor: selected ? 'var(--oc-accent)' : 'var(--oc-border)',
                      color: selected ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    {art.title}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Spec Sheet */}
        <aside
          className="oc-glass-panel rounded-2xl p-4 flex flex-col min-h-[340px] lg:min-h-0 overflow-hidden"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          {!workspace.reviewMode && (
            <div
              className="grid grid-cols-4 gap-1 p-1 rounded-xl border mb-3 shrink-0"
              style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
            >
              {(
                [
                  { id: 'styles', label: 'Styles' },
                  { id: 'sources', label: 'Sources' },
                  { id: 'guidelines', label: 'Guidelines' },
                  { id: 'assets', label: 'Assets' },
                ] as const
              ).map((tab) => {
                const active = workspace.activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`ds-tab-${tab.id}`}
                    aria-pressed={active}
                    onClick={() => workspace.setActiveTab(tab.id)}
                    className="h-7 rounded-lg text-[11.5px] font-medium cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--oc-active-row-bg)' : 'transparent',
                      color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                      fontWeight: active ? 600 : 500,
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-0.5">
            {workspace.errorMessage && (
              <div
                data-testid="design-md-error"
                role="alert"
                className="rounded-xl border p-2.5 text-xs flex items-start gap-2"
                style={{
                  background: 'var(--oc-danger-bg)',
                  borderColor: 'var(--oc-danger)',
                  color: 'var(--oc-danger)',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{workspace.errorMessage}</span>
              </div>
            )}

            {workspace.statusMessage && (
              <div
                role="status"
                className="rounded-xl border px-3 py-2 text-xs"
                style={{
                  background: 'var(--oc-success-bg)',
                  borderColor: 'var(--oc-success)',
                  color: 'var(--oc-success)',
                }}
              >
                {workspace.statusMessage}
              </div>
            )}

            {workspace.reviewMode ? (
              <DesignSystemReviewView
                summary={workspace.reviewSummary}
                draftTokensCss={workspace.draftTokensCss}
                pendingSource={workspace.pendingSource}
                isBoardPopulated={workspace.isBoardPopulated}
                saving={workspace.saving}
                readOnly={readOnly}
                onChangeApplyMode={workspace.setPendingApplyMode}
                onKeepEditing={() => {
                  workspace.setReviewMode(false);
                  workspace.setCompareMode(false);
                }}
                onApply={() => void workspace.applyChanges()}
              />
            ) : workspace.activeTab === 'styles' ? (
              <DesignSystemStylesTab
                boardName={board.name}
                artboards={artboards}
                tokensCss={workspace.draftTokensCss}
                rawCssMode={workspace.rawCssMode}
                readOnly={readOnly}
                onToggleRawCss={() => workspace.setRawCssMode((v) => !v)}
                onUpdateToken={workspace.updateTokenValue}
                onChangeRawCss={workspace.setDraftTokensCss}
              />
            ) : workspace.activeTab === 'sources' ? (
              <DesignSystemSourcesTab
                savedTokensCss={board.tokensCss}
                readOnly={readOnly}
                hasScanCodebase={Boolean(onScanCodebase)}
                hasApplyPreset={!readOnly}
                localFsEnabled={localFsEnabled}
                scanPath={scanPath}
                onScanPathChange={setScanPath}
                onScanCodebase={() => void handleScanCodebase()}
                linkedPath={linkedPath}
                boardLinkedDesignMdPath={board.linkedDesignMdPath}
                onLinkedPathChange={setLinkedPath}
                onRefreshFromDisk={() => void handleRefresh()}
                onUnlinkPath={() => void handleUnlink()}
                selectedPresetId={selectedPresetId}
                onSelectedPresetIdChange={setSelectedPresetId}
                onApplyPreset={handlePreviewPreset}
                onStageImportTokens={(tokensCss) =>
                  workspace.stageSource({
                    kind: 'import',
                    label: 'Imported tokens',
                    tokensCss,
                  })
                }
                busyAction={busyAction}
                refreshing={refreshing}
              />
            ) : workspace.activeTab === 'guidelines' ? (
              <DesignSystemGuidelinesTab
                designMd={workspace.draftDesignMd}
                onDesignMdChange={workspace.setDraftDesignMd}
                savedDesignMd={board.designMd}
                saving={workspace.saving}
                readOnly={readOnly}
                onSaveGuidelines={() => void workspace.saveGuidelines()}
              />
            ) : (
              <DesignSystemAssetsTab
                isGuest={isGuest}
                readOnly={readOnly}
                references={references}
                fonts={boardFonts}
                hasUploadReference={Boolean(onUploadReference) && !readOnly}
                onReferenceUpload={(file) => void handleReferenceUpload(file)}
                onDeleteReference={readOnly ? undefined : onDeleteReference}
                refRole={refRole}
                onRefRoleChange={setRefRole}
                hasUploadFont={Boolean(onUploadFont) && !readOnly}
                fontFamily={fontFamily}
                onFontFamilyChange={setFontFamily}
                fontWeight={fontWeight}
                onFontWeightChange={setFontWeight}
                fontStyle={fontStyle}
                onFontStyleChange={setFontStyle}
                onFontUpload={(file) => void handleFontUpload(file)}
                onDeleteFont={readOnly ? undefined : onDeleteFont}
              />
            )}

            {!workspace.reviewMode &&
              parsedTokens.length > 0 &&
              workspace.activeTab === 'styles' && (
                <div className="text-[10.5px] font-mono" style={{ color: 'var(--oc-text-subtle)' }}>
                  {parsedTokens.length} active CSS token{parsedTokens.length === 1 ? '' : 's'}
                </div>
              )}
          </div>
        </aside>
      </div>
    </div>
  );
}
