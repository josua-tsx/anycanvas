import { AlertTriangle, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { extractRootCssVariables } from '../../shared/css-tokens.js';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import type {
  Board,
  BoardFont,
  BoardFontStyle,
  BoardReference,
  BoardReferenceRole,
  CodebaseScanResult,
  DesignSystemApplyMode,
} from '../../shared/types.js';
import { DesignSystemAssetsTab } from './design-system/DesignSystemAssetsTab.js';
import { DesignSystemGuidelinesTab } from './design-system/DesignSystemGuidelinesTab.js';
import { DesignSystemSourcesTab } from './design-system/DesignSystemSourcesTab.js';
import { DesignSystemTokensTab } from './design-system/DesignSystemTokensTab.js';

export type DesignSystemTab = 'sources' | 'tokens' | 'guidelines' | 'assets';

export interface DesignSystemPanelProps {
  board: Board;
  initialTab?: DesignSystemTab;
  localFsEnabled?: boolean;
  isGuest?: boolean;
  references?: BoardReference[];
  fonts?: BoardFont[];
  onSaveDesignSystem: (input: { designMd: string; tokensCss: string }) => Promise<void>;
  onRefreshFromDisk: (path?: string) => Promise<void>;
  onUnlinkPath: () => Promise<void>;
  onScanCodebase?: (input: {
    rootPath: string;
    dryRun: boolean;
    mode?: DesignSystemApplyMode;
  }) => Promise<CodebaseScanResult>;
  onApplyPreset?: (presetId: string, mode?: DesignSystemApplyMode) => Promise<void>;
  onImportTokens?: (input: {
    content: string;
    format: 'auto' | 'css' | 'tailwind' | 'json';
  }) => Promise<number>;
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

type PendingOverwritePreview =
  | {
      kind: 'preset';
      presetId: string;
      name: string;
      summary: string;
      designMd: string;
      tokensCss: string;
    }
  | {
      kind: 'scan';
      scan: CodebaseScanResult;
    };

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
  initialTab = 'sources',
  localFsEnabled = true,
  isGuest = false,
  references = [],
  fonts = [],
  onSaveDesignSystem,
  onRefreshFromDisk,
  onUnlinkPath,
  onScanCodebase,
  onApplyPreset,
  onImportTokens,
  onUploadReference,
  onDeleteReference,
  onUploadFont,
  onDeleteFont,
  onClose,
}: DesignSystemPanelProps) {
  const [activeTab, setActiveTab] = useState<DesignSystemTab>(initialTab);
  const [designMd, setDesignMd] = useState(board.designMd);
  const [tokensCss, setTokensCss] = useState(board.tokensCss);
  const [linkedPath, setLinkedPath] = useState(board.linkedDesignMdPath ?? '');
  const [scanPath, setScanPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(DESIGN_PRESETS[0]!.id);
  const [refRole, setRefRole] = useState<BoardReferenceRole>('inspiration');
  const [fontFamily, setFontFamily] = useState('');
  const [fontWeight, setFontWeight] = useState('400');
  const [fontStyle, setFontStyle] = useState<BoardFontStyle>('normal');
  const [busyAction, setBusyAction] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<PendingOverwritePreview | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isBoardPopulated = board.designMd.trim().length > 0 || board.tokensCss.trim().length > 0;
  const parsedTokens = useMemo(
    () => extractRootCssVariables(tokensCss, 'board-tokens'),
    [tokensCss],
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset editor drafts when switching boards
  useEffect(() => {
    setDesignMd(board.designMd);
    setTokensCss(board.tokensCss);
    setLinkedPath(board.linkedDesignMdPath ?? '');
  }, [board.id, board.designMd, board.tokensCss, board.linkedDesignMdPath]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: clear transient messages when switching boards
  useEffect(() => {
    setErrorMessage(null);
    setStatusMessage(null);
    setPendingPreview(null);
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

  const handleScanCodebase = async () => {
    if (!onScanCodebase) return;
    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const scan = await onScanCodebase({ rootPath: scanPath.trim(), dryRun: true });
      setPendingPreview({ kind: 'scan', scan });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to scan codebase.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleApplyPreset = async () => {
    if (!onApplyPreset) return;
    const blueprint = DESIGN_PRESETS.find((p) => p.id === selectedPresetId);
    if (!blueprint) return;

    if (isBoardPopulated) {
      setErrorMessage(null);
      setStatusMessage(null);
      setPendingPreview({
        kind: 'preset',
        presetId: blueprint.id,
        name: blueprint.name,
        summary: blueprint.summary,
        designMd: blueprint.designMd,
        tokensCss: blueprint.tokensCss,
      });
      return;
    }

    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onApplyPreset(selectedPresetId, 'replace');
      setStatusMessage(`Applied ${blueprint.name} blueprint.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to apply blueprint.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmPreview = async (mode: DesignSystemApplyMode) => {
    if (!pendingPreview) return;
    setBusyAction(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      if (pendingPreview.kind === 'preset' && onApplyPreset) {
        await onApplyPreset(pendingPreview.presetId, mode);
        setStatusMessage(`Applied ${pendingPreview.name} blueprint (${mode}).`);
      } else if (pendingPreview.kind === 'scan' && onScanCodebase) {
        await onScanCodebase({
          rootPath: pendingPreview.scan.rootPath,
          dryRun: false,
          mode,
        });
        setStatusMessage(
          `Applied codebase scan (${pendingPreview.scan.tokenCount} tokens, ${mode}).`,
        );
      }
      setPendingPreview(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to apply design system.');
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
      className="w-[316px] shrink-0 flex flex-col h-full px-3.5 pt-2 pb-4 relative z-20"
      style={{ color: 'var(--oc-text)' }}
    >
      <div className="h-9 flex items-center justify-between shrink-0">
        <h2 className="text-[13px] font-semibold">Design System</h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="h-6 px-2.5 rounded text-[11px] font-medium border cursor-pointer disabled:opacity-40"
            style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
          <button
            type="button"
            aria-label="Close Design System panel"
            onClick={onClose}
            className="w-6 h-6 rounded flex items-center justify-center cursor-pointer hover:bg-white/5"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Focused 4-Tab Bar */}
      <div
        className="flex items-center gap-3.5 pt-1 pb-2 text-[11.5px] shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        {(
          [
            { id: 'sources', label: 'Sources' },
            { id: 'tokens', label: 'Tokens' },
            { id: 'guidelines', label: 'Guidelines' },
            { id: 'assets', label: 'Assets' },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`ds-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className="pb-1 cursor-pointer transition-colors"
              style={{
                color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                fontWeight: active ? 500 : 400,
                borderBottom: active ? '1.5px solid var(--oc-text)' : '1.5px solid transparent',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        className="flex-1 overflow-y-auto pt-3 space-y-4 pr-0.5"
        style={{
          maskImage: 'linear-gradient(180deg, black 0%, black 90%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(180deg, black 0%, black 90%, transparent 100%)',
        }}
      >
        {errorMessage && (
          <div
            data-testid="design-md-error"
            role="alert"
            className="rounded-lg border p-2.5 text-xs flex items-start gap-2"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'var(--oc-danger)',
              color: 'var(--oc-danger)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {statusMessage && (
          <div
            className="rounded-lg border px-2.5 py-2 text-xs"
            style={{
              background: 'var(--oc-success-bg)',
              borderColor: 'var(--oc-success)',
              color: 'var(--oc-success)',
            }}
          >
            {statusMessage}
          </div>
        )}

        {pendingPreview && (
          <div
            data-testid="design-system-overwrite-preview"
            className="rounded-lg border p-3 space-y-2 text-xs"
            style={{
              background: 'var(--oc-warning-bg)',
              borderColor: 'var(--oc-warning)',
            }}
          >
            <div className="font-semibold" style={{ color: 'var(--oc-warning)' }}>
              {pendingPreview.kind === 'scan'
                ? `Codebase Scan Preview (${pendingPreview.scan.tokenCount} tokens)`
                : `Apply "${pendingPreview.name}" Blueprint`}
            </div>
            {pendingPreview.kind === 'scan' ? (
              <div className="text-[11px] space-y-1" style={{ color: 'var(--oc-text-muted)' }}>
                <div>Files: {pendingPreview.scan.scannedFiles.join(', ') || 'none'}</div>
                {pendingPreview.scan.detectedStack.length > 0 && (
                  <div>Stack: {pendingPreview.scan.detectedStack.join(', ')}</div>
                )}
              </div>
            ) : (
              <p className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                {pendingPreview.summary}
              </p>
            )}
            <p className="text-[11px]" style={{ color: 'var(--oc-text)' }}>
              {isBoardPopulated
                ? 'This board already has a design system. Merge incoming tokens/sections or replace them cleanly:'
                : 'Review extracted files and apply to this empty board:'}
            </p>
            <div className="flex items-center gap-1.5 pt-1">
              {isBoardPopulated && (
                <button
                  type="button"
                  data-testid="confirm-apply-merge"
                  disabled={busyAction}
                  onClick={() => void handleConfirmPreview('merge')}
                  className="rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                  style={{
                    background: 'var(--oc-success-bg)',
                    color: 'var(--oc-success)',
                    border: '1px solid color-mix(in srgb, var(--oc-success) 35%, transparent)',
                  }}
                >
                  Merge
                </button>
              )}
              <button
                type="button"
                data-testid="confirm-apply-replace"
                disabled={busyAction}
                onClick={() => void handleConfirmPreview('replace')}
                className="rounded px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--oc-brand)' }}
              >
                {isBoardPopulated ? 'Replace' : 'Apply'}
              </button>
              <button
                type="button"
                data-testid="cancel-apply-preview"
                disabled={busyAction}
                onClick={() => setPendingPreview(null)}
                className="rounded border px-2.5 py-1 text-[11px] cursor-pointer"
                style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {activeTab === 'sources' && (
          <DesignSystemSourcesTab
            hasScanCodebase={Boolean(onScanCodebase)}
            hasApplyPreset={Boolean(onApplyPreset)}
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
            onApplyPreset={() => void handleApplyPreset()}
            busyAction={busyAction}
            refreshing={refreshing}
          />
        )}

        {activeTab === 'tokens' && (
          <DesignSystemTokensTab
            tokensCss={tokensCss}
            onTokensCssChange={setTokensCss}
            parsedTokens={parsedTokens}
            hasImportTokens={Boolean(onImportTokens)}
            onImportTokenFile={(file) => void handleImportTokenFile(file)}
          />
        )}

        {activeTab === 'guidelines' && (
          <DesignSystemGuidelinesTab designMd={designMd} onDesignMdChange={setDesignMd} />
        )}

        {activeTab === 'assets' && (
          <DesignSystemAssetsTab
            isGuest={isGuest}
            references={references}
            fonts={fonts}
            hasUploadReference={Boolean(onUploadReference)}
            onReferenceUpload={(file) => void handleReferenceUpload(file)}
            onDeleteReference={onDeleteReference}
            refRole={refRole}
            onRefRoleChange={setRefRole}
            hasUploadFont={Boolean(onUploadFont)}
            fontFamily={fontFamily}
            onFontFamilyChange={setFontFamily}
            fontWeight={fontWeight}
            onFontWeightChange={setFontWeight}
            fontStyle={fontStyle}
            onFontStyleChange={setFontStyle}
            onFontUpload={(file) => void handleFontUpload(file)}
            onDeleteFont={onDeleteFont}
          />
        )}
      </div>

      <div className="pt-3 mt-2" style={{ borderTop: '1px solid var(--oc-border)' }}>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="w-full rounded-md py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
          style={{ background: 'var(--oc-brand)' }}
        >
          {saving ? 'Saving...' : 'Save Design System'}
        </button>
      </div>
    </aside>
  );
}
