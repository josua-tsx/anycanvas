import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardBrief,
  BoardFont,
  BoardReference,
  Comment,
  Flow,
  PublicRuntimeConfig,
  ViewportPreset,
} from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { useDesignSystemWorkspace } from '../hooks/useDesignSystemWorkspace.js';
import type { useFirstVisit } from '../hooks/useFirstVisit.js';
import type { useHandoffWorkspace } from '../hooks/useHandoffWorkspace.js';
import type { usePreferences } from '../hooks/usePreferences.js';
import type { useVisualHistory } from '../hooks/useVisualHistory.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import * as api from '../lib/api.js';
import type { BoardMeta, CanvasSection } from '../lib/board-meta.js';
import type { UiPrefs, UiThemePreference } from '../lib/ui-prefs.js';
import { AccessRecoveryScreen } from './AccessRecoveryScreen.js';
import { CanvasModals, type CanvasModalsProps } from './CanvasModals.js';
import { CanvasToast, type ToastState } from './CanvasToast.js';
import { CodeViewerModal, type LiveCodeDraftSnapshot } from './CodeViewerModal.js';
import { DesignSystemWorkspaceOverlay } from './DesignSystemWorkspaceOverlay.js';
import { FirstVisitModeTip, type FirstVisitTipMode } from './FirstVisitModeTip.js';
import { HandoffWorkspaceOverlay } from './HandoffWorkspaceOverlay.js';
import { PreferencesModal } from './PreferencesModal.js';
import { TryFirstOnboarding } from './TryFirstOnboarding.js';
import { VisualHistoryOverlay } from './VisualHistoryOverlay.js';
import { WorkspaceAccessTokensModal } from './WorkspaceAccessTokensModal.js';
import { WorkspaceHomeOverlay } from './WorkspaceHomeOverlay.js';
import { CreateTeamModal } from './workspace/CreateTeamModal.js';
import { InviteTeammatesModal } from './workspace/InviteTeammatesModal.js';
import { WorkspaceMembersView } from './workspace/WorkspaceMembersView.js';

export interface AppOverlaysProps {
  workspaceMode: 'design' | 'prototype';
  toolMode: string;
  firstVisit: ReturnType<typeof useFirstVisit>;
  uiPrefs: UiPrefs;
  setUiPrefs: Dispatch<SetStateAction<UiPrefs>>;
  toastCenterX: number;
  activeBoard: Board | null;
  activeBoardId: string | null;
  artboards: Artboard[];
  artboardsRef: MutableRefObject<Artboard[]>;
  boardFonts: BoardFont[];
  vendorBaseUrl: string;
  runtimeConfig: PublicRuntimeConfig;
  showCompareModal: boolean;
  compareArtboardIds: string[];
  singleViewArtboardId: string | null;
  singleViewInitialMode: CanvasModalsProps['singleViewInitialMode'];
  liveCompare: BoardMeta['liveCompare'];
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  contextMenu: CanvasModalsProps['contextMenu'];
  confirmDelete: CanvasModalsProps['confirmDelete'];
  showCommandPalette: boolean;
  commandPaletteActions: CanvasModalsProps['commandPaletteActions'];
  showShortcutsModal: boolean;
  decidedPromotePreview: CanvasModalsProps['decidedPromotePreview'];
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setShowCompareModal: Dispatch<SetStateAction<boolean>>;
  setSingleViewArtboardId: Dispatch<SetStateAction<string | null>>;
  handleChangeViewport: (artboardId: string, preset: ViewportPreset) => Promise<void>;
  exportArtboardPng: (artboard: Artboard, copyToClipboard: boolean) => Promise<void>;
  setContextMenu: Dispatch<SetStateAction<CanvasModalsProps['contextMenu']>>;
  setConfirmDelete: Dispatch<SetStateAction<CanvasModalsProps['confirmDelete']>>;
  loadBoards: (preferredBoardId?: string | null) => Promise<void>;
  executeDeleteArtboards: (targets: Artboard[]) => Promise<void>;
  setShowCommandPalette: Dispatch<SetStateAction<boolean>>;
  setShowShortcutsModal: Dispatch<SetStateAction<boolean>>;
  setDecidedPromotePreview: Dispatch<SetStateAction<CanvasModalsProps['decidedPromotePreview']>>;
  codeModalArtboardId: string | null;
  liveCodeDraft: LiveCodeDraftSnapshot | null;
  setCodeModalArtboardId: Dispatch<SetStateAction<string | null>>;
  toastMessage: ToastState | null;
  setToastMessage: Dispatch<SetStateAction<ToastState | null>>;
  performUndoIfTop: (entryId: number) => Promise<boolean>;
  closeOverlayModals: () => void;
  setWorkspaceMode: Dispatch<SetStateAction<'design' | 'prototype'>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  fitArtboards: (targets: Artboard[], animate?: boolean) => void;
  prefs: ReturnType<typeof usePreferences>;
  onSelectTheme: (theme: UiThemePreference) => void;
  auth?: AuthState;
  agentActivity: AgentActivitySnapshot;
  visualHistory?: ReturnType<typeof useVisualHistory>;
  handoffWorkspace?: ReturnType<typeof useHandoffWorkspace>;
  sections?: CanvasSection[];
  flows?: Flow[];
  notesCount?: number;
  openComments?: Comment[];
  pendingBriefs?: BoardBrief[];
  auditByArtboardId?: Record<string, ArtboardAuditReport>;
  selectedArtboardIds?: string[];
  designSystemWorkspace?: ReturnType<typeof useDesignSystemWorkspace>;
  workspaceHome?: ReturnType<typeof useWorkspaceHome>;
  boards?: Board[];
  onSelectBoard?: (boardId: string) => void;
  onCreateBoard?: (name: string) => Promise<void>;
  onRenameBoard?: (boardId: string, name: string) => Promise<void>;
  boardReferences?: BoardReference[];
  setBoardReferences?: Dispatch<SetStateAction<BoardReference[]>>;
  setBoardFonts?: Dispatch<SetStateAction<BoardFont[]>>;
}

export function AppOverlays({
  workspaceMode,
  toolMode,
  firstVisit,
  uiPrefs,
  setUiPrefs,
  toastCenterX,
  activeBoard,
  activeBoardId,
  artboards,
  artboardsRef,
  boardFonts,
  vendorBaseUrl,
  runtimeConfig,
  showCompareModal,
  compareArtboardIds,
  singleViewArtboardId,
  singleViewInitialMode,
  liveCompare,
  updateBoardMeta,
  contextMenu,
  confirmDelete,
  showCommandPalette,
  commandPaletteActions,
  showShortcutsModal,
  decidedPromotePreview,
  setBoards,
  setArtboards,
  setShowCompareModal,
  setSingleViewArtboardId,
  handleChangeViewport,
  exportArtboardPng,
  setContextMenu,
  setConfirmDelete,
  loadBoards,
  executeDeleteArtboards,
  setShowCommandPalette,
  setShowShortcutsModal,
  setDecidedPromotePreview,
  codeModalArtboardId,
  liveCodeDraft,
  setCodeModalArtboardId,
  toastMessage,
  setToastMessage,
  performUndoIfTop,
  closeOverlayModals,
  setWorkspaceMode,
  setSelectedArtboardIds,
  fitArtboards,
  prefs,
  onSelectTheme,
  auth,
  agentActivity,
  visualHistory,
  handoffWorkspace,
  sections = [],
  flows = [],
  notesCount = 0,
  openComments = [],
  pendingBriefs = [],
  auditByArtboardId = {},
  selectedArtboardIds = [],
  designSystemWorkspace,
  workspaceHome,
  boards = [],
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  boardReferences = [],
  setBoardReferences,
  setBoardFonts,
}: AppOverlaysProps) {
  const assetBaseUrl = runtimeConfig.assetBaseUrl;
  const cloudCsp = runtimeConfig.capabilities.cloudCsp;
  const liveLocalhostSnapshotEnabled = runtimeConfig.capabilities.liveLocalhostSnapshot;
  const oauthProviders = runtimeConfig.auth?.providers ?? [];
  const localFsEnabled = runtimeConfig.capabilities.localFs;
  const maxTeamsPerOwner = runtimeConfig.teams?.maxTeamsPerOwner ?? 5;
  const emailEnabled = runtimeConfig.invites?.emailEnabled === true;
  const codeModalTarget = codeModalArtboardId
    ? artboards.find((a) => a.id === codeModalArtboardId)
    : undefined;

  return (
    <>
      {workspaceMode === 'design' &&
        firstVisit.stage !== 'first-visit' &&
        (toolMode === 'flow' || toolMode === 'comment' || toolMode === 'edit') &&
        !uiPrefs.dismissedModeTips.includes(toolMode) && (
          <FirstVisitModeTip
            mode={toolMode as FirstVisitTipMode}
            centerX={toastCenterX}
            onDismiss={() =>
              setUiPrefs((prev) =>
                prev.dismissedModeTips.includes(toolMode)
                  ? prev
                  : { ...prev, dismissedModeTips: [...prev.dismissedModeTips, toolMode] },
              )
            }
          />
        )}

      {firstVisit.stage === 'first-visit' && (
        <TryFirstOnboarding
          manualRelaunch={firstVisit.manualOnboardingOpen}
          onComplete={firstVisit.completeFirstVisit}
          onClose={firstVisit.closeOnboardingTour}
        />
      )}

      <CanvasModals
        activeBoard={activeBoard}
        artboards={artboards}
        boardFonts={boardFonts}
        vendorBaseUrl={vendorBaseUrl}
        assetBaseUrl={assetBaseUrl}
        cloudCsp={cloudCsp}
        liveLocalhostSnapshotEnabled={liveLocalhostSnapshotEnabled}
        showCompareModal={showCompareModal}
        compareArtboardIds={compareArtboardIds}
        singleViewArtboardId={singleViewArtboardId}
        singleViewInitialMode={singleViewInitialMode}
        liveCompare={liveCompare}
        onChangeLiveCompare={(nextLiveCompare) =>
          updateBoardMeta((prev) => ({ ...prev, liveCompare: nextLiveCompare }))
        }
        contextMenu={contextMenu}
        confirmDelete={confirmDelete}
        showCommandPalette={showCommandPalette}
        commandPaletteActions={commandPaletteActions}
        showShortcutsModal={showShortcutsModal}
        decidedPromotePreview={decidedPromotePreview}
        onToggleCompareDecided={async (target) => {
          if (!activeBoard) {
            return;
          }
          const nextStatus = target.status === 'decided' ? 'draft' : 'decided';
          const updated = await api.updateArtboard(target.id, { status: nextStatus });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          if (nextStatus === 'draft' && activeBoard.decidedArtboardId === target.id) {
            setBoards((prev) =>
              prev.map((b) => (b.id === activeBoard.id ? { ...b, decidedArtboardId: null } : b)),
            );
          }
        }}
        onCloseCompare={() => setShowCompareModal(false)}
        onSelectSingleView={setSingleViewArtboardId}
        onChangeViewport={handleChangeViewport}
        onExportPng={(art) => void exportArtboardPng(art, false)}
        onCloseSingleView={() => setSingleViewArtboardId(null)}
        onCloseContextMenu={() => setContextMenu(null)}
        onCancelDelete={() => setConfirmDelete(null)}
        onConfirmDelete={async (target) => {
          setConfirmDelete(null);
          if (target.type === 'board') {
            await api.deleteBoard(target.board.id);
            await loadBoards(activeBoardId === target.board.id ? null : activeBoardId);
          } else {
            await executeDeleteArtboards(target.artboards);
          }
        }}
        onCloseCommandPalette={() => setShowCommandPalette(false)}
        onCloseShortcuts={() => setShowShortcutsModal(false)}
        onCancelDecidedPromote={() => setDecidedPromotePreview(null)}
        onConfirmDecidedPromote={(target, mode) => {
          setDecidedPromotePreview(null);
          if (mode === 'decided-only') {
            void api.updateArtboard(target.artboard.id, { status: 'decided' }).then((updated) => {
              setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            });
            return;
          }
          void api
            .setDecidedArtboard(target.boardId, {
              artboardId: target.artboard.id,
              promoteSystem: true,
              mode,
              dryRun: false,
            })
            .then((res) => {
              setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
              setArtboards((prev) =>
                prev.map((a) => (a.id === target.artboard.id ? { ...a, status: 'decided' } : a)),
              );
            });
        }}
      />

      {codeModalTarget && (
        <CodeViewerModal
          artboard={codeModalTarget}
          liveDraft={liveCodeDraft}
          onClose={() => setCodeModalArtboardId(null)}
        />
      )}

      {toastMessage && (
        <CanvasToast
          toast={toastMessage}
          centerX={toastCenterX}
          onAction={() => {
            if (typeof toastMessage.undoHistoryEntryId === 'number') {
              void performUndoIfTop(toastMessage.undoHistoryEntryId);
              setToastMessage(null);
              return;
            }
            if (toastMessage.artboardId) {
              const target = artboardsRef.current.find((a) => a.id === toastMessage.artboardId);
              closeOverlayModals();
              setWorkspaceMode('design');
              if (target) {
                setSelectedArtboardIds([target.id]);
                fitArtboards([target], true);
              }
              setToastMessage(null);
            }
          }}
          onDismiss={() => setToastMessage(null)}
        />
      )}

      <PreferencesModal
        open={prefs.preferencesOpen}
        tab={prefs.preferencesTab}
        onChangeTab={prefs.setPreferencesTab}
        onClose={prefs.closePreferences}
        themePref={uiPrefs.theme}
        onSelectTheme={onSelectTheme}
        cloudMotion={uiPrefs.cloudMotion}
        onChangeCloudMotion={prefs.setCloudMotion}
        reduceMotion={uiPrefs.reduceMotion}
        effectiveReduceMotion={prefs.effectiveReduceMotion}
        onChangeReduceMotion={prefs.setReduceMotion}
        localDisplayName={uiPrefs.localDisplayName}
        onSaveDisplayName={prefs.saveDisplayName}
        auth={auth}
        agentActivity={agentActivity}
      />

      <WorkspaceAccessTokensModal
        open={prefs.accessTokensOpen}
        onClose={prefs.closeAccessTokens}
        cloudAuthEnabled={auth?.required === true}
        isGuest={auth?.workspace?.kind === 'guest'}
        lifetimeTokensCreated={auth?.usage?.lifetimeTokensCreated ?? 0}
        oauthProviders={oauthProviders}
        workspaceName={auth?.workspace?.name ?? null}
        workspaceRole={auth?.role ?? null}
        onTokenCreated={prefs.handleTokenCreated}
        onTokenRevoked={prefs.handleTokenRevoked}
        onRefreshAuth={auth?.refresh}
      />

      {visualHistory && (
        <VisualHistoryOverlay
          open={visualHistory.historyOpen}
          board={activeBoard}
          artboards={artboards}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          activeArtboardId={visualHistory.activeArtboardId}
          versions={visualHistory.activeVersions}
          boardVersionEntries={visualHistory.boardVersionEntries}
          loading={visualHistory.loading}
          errorMessage={visualHistory.errorMessage}
          selectedIndex={visualHistory.selectedIndex}
          compareMode={visualHistory.compareMode}
          compareSplitPct={visualHistory.compareSplitPct}
          restoreConfirmOpen={visualHistory.restoreConfirmOpen}
          restoring={visualHistory.restoring}
          onSelectIndex={visualHistory.setSelectedIndex}
          onSelectArtboard={visualHistory.selectArtboard}
          onToggleCompare={() => visualHistory.setCompareMode((c) => !c)}
          onChangeCompareSplit={visualHistory.setCompareSplitPct}
          onRequestRestore={() => visualHistory.setRestoreConfirmOpen(true)}
          onCancelRestore={() => visualHistory.setRestoreConfirmOpen(false)}
          onConfirmRestore={visualHistory.confirmRestore}
          onRetry={visualHistory.retryLoad}
          onClose={visualHistory.closeHistory}
          readOnly={auth?.role === 'viewer'}
        />
      )}

      {handoffWorkspace && (
        <HandoffWorkspaceOverlay
          open={handoffWorkspace.handoffOpen}
          board={activeBoard}
          artboards={artboards}
          sections={sections}
          flows={flows}
          notesCount={notesCount}
          openComments={openComments}
          pendingBriefs={pendingBriefs}
          auditByArtboardId={auditByArtboardId}
          selectedArtboardIds={selectedArtboardIds}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          viewMode={handoffWorkspace.viewMode}
          onChangeViewMode={handoffWorkspace.setViewMode}
          scope={handoffWorkspace.scope}
          onChangeScope={handoffWorkspace.setScope}
          selectedSectionId={handoffWorkspace.selectedSectionId}
          onChangeSelectedSectionId={handoffWorkspace.setSelectedSectionId}
          activeArtboardId={handoffWorkspace.activeArtboardId}
          onChangeActiveArtboardId={handoffWorkspace.setActiveArtboardId}
          extras={handoffWorkspace.extras}
          onChangeExtras={handoffWorkspace.setExtras}
          promptKind={handoffWorkspace.promptKind}
          onChangePromptKind={handoffWorkspace.setPromptKind}
          onClose={handoffWorkspace.closeHandoff}
        />
      )}

      {designSystemWorkspace && (
        <DesignSystemWorkspaceOverlay
          workspace={designSystemWorkspace}
          board={activeBoard}
          artboards={artboards}
          boardFonts={boardFonts}
          references={boardReferences}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          localFsEnabled={localFsEnabled}
          isGuest={auth?.workspace?.kind === 'guest'}
          readOnly={auth?.role === 'viewer'}
          onRefreshFromDisk={async (path) => {
            if (!activeBoard) return;
            const updated = await api.refreshBoardDesignMd(activeBoard.id, path);
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onUnlinkPath={async () => {
            if (!activeBoard) return;
            const updated = await api.updateBoard(activeBoard.id, { linkedDesignMdPath: null });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onScanCodebase={async (input) => {
            if (!activeBoard) {
              throw new Error('No active board');
            }
            const res = await api.scanCodebaseDesignSystem(activeBoard.id, input);
            if (!input.dryRun) {
              setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
            }
            return res.scan;
          }}
          onUploadReference={
            setBoardReferences
              ? async (input) => {
                  if (!activeBoard) return;
                  const created = await api.uploadBoardReference(activeBoard.id, input);
                  setBoardReferences((prev) => [...prev, created]);
                }
              : undefined
          }
          onDeleteReference={
            setBoardReferences
              ? async (referenceId) => {
                  await api.deleteBoardReference(referenceId);
                  setBoardReferences((prev) => prev.filter((r) => r.id !== referenceId));
                }
              : undefined
          }
          onUploadFont={
            setBoardFonts
              ? async (input) => {
                  if (!activeBoard) return;
                  const created = await api.uploadBoardFont(activeBoard.id, input);
                  setBoardFonts((prev) => [...prev, created]);
                }
              : undefined
          }
          onDeleteFont={
            setBoardFonts
              ? async (fontId) => {
                  await api.deleteBoardFont(fontId);
                  setBoardFonts((prev) => prev.filter((f) => f.id !== fontId));
                }
              : undefined
          }
        />
      )}

      {workspaceHome && onSelectBoard && onCreateBoard && onRenameBoard && (
        <>
          <WorkspaceHomeOverlay
            workspaceHome={workspaceHome}
            auth={auth}
            boards={boards}
            activeBoardId={activeBoardId}
            maxTeamsPerOwner={maxTeamsPerOwner}
            emailEnabled={emailEnabled}
            onSelectBoard={onSelectBoard}
            onCreateBoard={onCreateBoard}
            onRenameBoard={onRenameBoard}
            onDeleteBoard={async (boardId) => {
              await api.deleteBoard(boardId);
              await loadBoards(activeBoardId === boardId ? null : activeBoardId);
            }}
            membersView={
              auth?.workspace?.kind === 'team' && auth.user ? (
                <WorkspaceMembersView
                  workspaceId={auth.workspace.id}
                  workspaceName={auth.workspace.name}
                  isOwner={auth.role === 'owner'}
                  selfUserId={auth.user.id}
                  invitesNonce={workspaceHome.invitesNonce}
                  onOpenInviteModal={workspaceHome.openInviteModal}
                  onWorkspaceChanged={async () => {
                    await auth.refresh();
                  }}
                  onLeftWorkspace={async () => {
                    workspaceHome.markSelfLeftWorkspace();
                    await auth.refresh();
                    workspaceHome.setHomeSection('boards');
                  }}
                />
              ) : undefined
            }
          />
          {auth?.workspace?.kind === 'team' && (
            <InviteTeammatesModal
              open={workspaceHome.inviteModalOpen}
              workspaceId={auth.workspace.id}
              workspaceName={auth.workspace.name}
              emailEnabled={emailEnabled}
              onClose={workspaceHome.closeInviteModal}
              onInvited={workspaceHome.bumpInvitesNonce}
            />
          )}
          {workspaceHome.revokedWorkspaceName !== null && (
            <AccessRecoveryScreen
              reason="revoked"
              workspaceName={workspaceHome.revokedWorkspaceName}
              userEmail={auth?.user?.email ?? null}
              onGoPersonal={workspaceHome.dismissRevokedToPersonal}
            />
          )}
          <CreateTeamModal
            open={workspaceHome.createTeamOpen}
            onClose={workspaceHome.closeCreateTeam}
            onCreated={async () => {
              await auth?.refresh();
              workspaceHome.openHome('boards');
            }}
          />
        </>
      )}
    </>
  );
}
