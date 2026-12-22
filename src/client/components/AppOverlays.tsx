import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useState,
} from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  Board,
  BoardFont,
  BoardPage,
  BoardReference,
  PublicRuntimeConfig,
} from '../../shared/types.js';
import { isThumbnailWarmingEligible } from '../hooks/useArtboardThumbnails.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { useDesignSystemPanel } from '../hooks/useDesignSystemPanel.js';
import type { useHelpFeedback } from '../hooks/useHelpFeedback.js';
import type { usePreferences } from '../hooks/usePreferences.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import * as api from '../lib/api.js';
import { resolveUiTheme, type UiPrefs, type UiThemePreference } from '../lib/ui-prefs.js';
import { AccessRecoveryScreen } from './AccessRecoveryScreen.js';
import { AgentActivityToast } from './AgentActivityToast.js';
import { ArtboardVersionPopover } from './ArtboardVersionPopover.js';
import { CanvasModals, type CanvasModalsProps } from './CanvasModals.js';
import { CanvasToast, type ToastState } from './CanvasToast.js';
import { DesignSystemPanel } from './DesignSystemPanel.js';
import { FirstTimeTour } from './FirstTimeTour.js';
import { HelpFeedbackModal } from './HelpFeedbackModal.js';
import { PreferencesModal } from './PreferencesModal.js';
import { WorkspaceHomeOverlay } from './WorkspaceHomeOverlay.js';
import { CreateTeamModal } from './workspace/CreateTeamModal.js';
import { TeamSettingsModal } from './workspace/TeamSettingsModal.js';

export interface AppOverlaysProps {
  workspaceMode: 'design' | 'prototype';
  toolMode: string;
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
  exportArtboardPng: (artboard: Artboard, copyToClipboard: boolean) => Promise<void>;
  setContextMenu: Dispatch<SetStateAction<CanvasModalsProps['contextMenu']>>;
  setConfirmDelete: Dispatch<SetStateAction<CanvasModalsProps['confirmDelete']>>;
  loadBoards: (preferredBoardId?: string | null) => Promise<unknown>;
  executeDeleteArtboards: (targets: Artboard[]) => Promise<void>;
  onExecuteDeletePage?: (page: BoardPage) => Promise<void>;
  setShowCommandPalette: Dispatch<SetStateAction<boolean>>;
  setShowShortcutsModal: Dispatch<SetStateAction<boolean>>;
  setDecidedPromotePreview: Dispatch<SetStateAction<CanvasModalsProps['decidedPromotePreview']>>;
  versionPopoverArtboardId: string | null;
  setVersionPopoverArtboardId: Dispatch<SetStateAction<string | null>>;
  markLocalMutation: (artboardId: string) => void;
  toastMessage: ToastState | null;
  setToastMessage: Dispatch<SetStateAction<ToastState | null>>;
  performUndoIfTop: (entryId: number) => Promise<boolean>;
  closeOverlayModals: () => void;
  setWorkspaceMode: Dispatch<SetStateAction<'design' | 'prototype'>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  fitArtboards: (targets: Artboard[], animate?: boolean) => void;
  prefs: ReturnType<typeof usePreferences>;
  helpFeedback?: ReturnType<typeof useHelpFeedback>;
  onSelectTheme: (theme: UiThemePreference) => void;
  auth?: AuthState;
  agentActivity: AgentActivitySnapshot;
  rightDrawer: string | null;
  rightDrawerWidth: number;
  onOpenAgentHub: () => void;
  designSystemPanel?: ReturnType<typeof useDesignSystemPanel>;
  workspaceHome?: ReturnType<typeof useWorkspaceHome>;
  boards?: Board[];
  boardsLoaded?: boolean;
  onSelectBoard?: (boardId: string) => unknown;
  onCreateBoard?: (name: string) => Promise<void>;
  onRenameBoard?: (boardId: string, name: string) => Promise<void>;
  boardReferences?: BoardReference[];
  setBoardReferences?: Dispatch<SetStateAction<BoardReference[]>>;
  setBoardFonts?: Dispatch<SetStateAction<BoardFont[]>>;
}

export function AppOverlays({
  workspaceMode,
  toolMode: _toolMode,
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
  exportArtboardPng,
  setContextMenu,
  setConfirmDelete,
  loadBoards,
  executeDeleteArtboards,
  onExecuteDeletePage,
  setShowCommandPalette,
  setShowShortcutsModal,
  setDecidedPromotePreview,
  versionPopoverArtboardId,
  setVersionPopoverArtboardId,
  markLocalMutation,
  toastMessage,
  setToastMessage,
  performUndoIfTop,
  closeOverlayModals,
  setWorkspaceMode,
  setSelectedArtboardIds,
  fitArtboards,
  prefs,
  helpFeedback,
  onSelectTheme,
  auth,
  agentActivity,
  rightDrawer,
  rightDrawerWidth,
  onOpenAgentHub,
  designSystemPanel,
  workspaceHome,
  boards = [],
  boardsLoaded = true,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  boardReferences = [],
  setBoardReferences,
  setBoardFonts,
}: AppOverlaysProps) {
  const assetBaseUrl = runtimeConfig.assetBaseUrl;
  const cloudCsp = runtimeConfig.capabilities.cloudCsp;
  const oauthProviders = runtimeConfig.auth?.providers ?? [];
  const guestMode = runtimeConfig.auth?.guestMode ?? 'standard';
  const localFsEnabled = runtimeConfig.capabilities.localFs;
  const maxTeamsPerOwner = runtimeConfig.teams?.maxTeamsPerOwner ?? 5;
  const emailEnabled = runtimeConfig.invites?.emailEnabled === true;
  const proUpgradeUrl = runtimeConfig.plans?.proUpgradeUrl ?? null;
  const chromiumVisionEnabled = runtimeConfig.capabilities.chromiumVision;
  const resolvedTheme = resolveUiTheme(uiPrefs.theme);
  const versionPopoverTarget = versionPopoverArtboardId
    ? artboards.find((a) => a.id === versionPopoverArtboardId)
    : undefined;
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [tourManuallyReopened, setTourManuallyReopened] = useState(false);

  const handleCompleteTour = useCallback(() => {
    setTourManuallyReopened(false);
    setUiPrefs((prev) => (prev.tourCompleted ? prev : { ...prev, tourCompleted: true }));
  }, [setUiPrefs]);

  const handleReplayTour = useCallback(() => {
    setTourStepIndex(0);
    setTourManuallyReopened(true);
    setUiPrefs((prev) => ({ ...prev, tourCompleted: false }));
  }, [setUiPrefs]);

  const blockingOverlayOpen =
    workspaceHome?.homeOpen === true ||
    workspaceHome?.revokedWorkspaceName != null ||
    singleViewArtboardId !== null ||
    showCompareModal ||
    showCommandPalette ||
    showShortcutsModal ||
    prefs.preferencesOpen ||
    helpFeedback?.open === true ||
    designSystemPanel?.open === true;

  const tourAutoEligible =
    !uiPrefs.tourCompleted && activeBoardId !== null && artboards.length >= 1;
  const isTourOpen =
    workspaceMode === 'design' &&
    !blockingOverlayOpen &&
    (tourManuallyReopened || tourAutoEligible);

  return (
    <>
      <CanvasModals
        activeBoard={activeBoard}
        artboards={artboards}
        boardFonts={boardFonts}
        vendorBaseUrl={vendorBaseUrl}
        assetBaseUrl={assetBaseUrl}
        cloudCsp={cloudCsp}
        showCompareModal={showCompareModal}
        compareArtboardIds={compareArtboardIds}
        singleViewArtboardId={singleViewArtboardId}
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
        onExportPng={(art) => void exportArtboardPng(art, false)}
        onCloseSingleView={() => setSingleViewArtboardId(null)}
        onCloseContextMenu={() => setContextMenu(null)}
        onCancelDelete={() => setConfirmDelete(null)}
        onConfirmDelete={async (target) => {
          setConfirmDelete(null);
          if (target.type === 'board') {
            await api.deleteBoard(target.board.id);
            const remaining = boards.filter((b) => b.id !== target.board.id);
            const nextId =
              activeBoardId === target.board.id
                ? remaining.length === 1
                  ? remaining[0]!.id
                  : null
                : activeBoardId;
            await loadBoards(nextId);
            if (activeBoardId === target.board.id) {
              if (remaining.length === 1) {
                onSelectBoard?.(remaining[0]!.id);
              } else if (remaining.length >= 2) {
                workspaceHome?.openHome();
              } else if (typeof window !== 'undefined') {
                window.history.replaceState(null, '', '/');
              }
            }
          } else if (target.type === 'page') {
            await onExecuteDeletePage?.(target.page);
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

      {versionPopoverTarget && (
        <ArtboardVersionPopover
          artboard={versionPopoverTarget}
          readOnly={auth?.role === 'viewer'}
          onClose={() => setVersionPopoverArtboardId(null)}
          setArtboards={setArtboards}
          markLocalMutation={markLocalMutation}
          onShowToast={(msg) => setToastMessage({ id: Date.now(), text: msg, durationMs: 3200 })}
        />
      )}

      {toastMessage && (
        <CanvasToast
          key={toastMessage.id}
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

      <AgentActivityToast
        workspaceMode={workspaceMode}
        activeBoardId={activeBoardId}
        artboards={artboards}
        agentActivity={agentActivity}
        rightDrawer={rightDrawer}
        rightDrawerWidth={rightDrawerWidth}
        onOpenAgentHub={onOpenAgentHub}
      />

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
        cloudAuthEnabled={auth?.required === true}
        isGuest={auth?.workspace?.kind === 'guest'}
        guestMode={guestMode}
        activeTokens={auth?.usage?.activeTokens ?? 0}
        maxTokens={auth?.usage?.maxTokens ?? (guestMode === 'open' ? 3 : 1)}
        lifetimeTokensCreated={auth?.usage?.lifetimeTokensCreated ?? 0}
        oauthProviders={oauthProviders}
        workspaceName={auth?.workspace?.name ?? null}
        workspaceRole={auth?.role ?? null}
        onTokenCreated={prefs.handleTokenCreated}
        onTokenRevoked={prefs.handleTokenRevoked}
        onRefreshAuth={auth?.refresh}
      />

      {helpFeedback && (
        <HelpFeedbackModal
          feedback={helpFeedback}
          supportEmail={runtimeConfig.supportEmail ?? null}
          activeBoardId={activeBoardId}
          workspaceKind={auth?.workspace?.kind ?? null}
          workspaceRole={auth?.role ?? null}
          onReplayTour={handleReplayTour}
        />
      )}

      <FirstTimeTour
        open={isTourOpen}
        stepIndex={tourStepIndex}
        onStepChange={setTourStepIndex}
        onComplete={handleCompleteTour}
      />

      {designSystemPanel && (
        <DesignSystemPanel
          panel={designSystemPanel}
          board={activeBoard}
          setBoards={setBoards}
          references={boardReferences}
          setReferences={setBoardReferences}
          fonts={boardFonts}
          setFonts={setBoardFonts}
          localFsEnabled={localFsEnabled}
          isGuest={auth?.workspace?.kind === 'guest'}
          maxAssetBytes={auth?.usage?.maxAssetBytes ?? 0}
          readOnly={auth?.role === 'viewer'}
          onShowToast={(msg) => setToastMessage({ id: Date.now(), text: msg, durationMs: 3200 })}
        />
      )}

      {workspaceHome && onSelectBoard && onCreateBoard && onRenameBoard && (
        <>
          <WorkspaceHomeOverlay
            workspaceHome={workspaceHome}
            auth={auth}
            boards={boards}
            boardsLoaded={boardsLoaded}
            activeBoardId={activeBoardId}
            maxTeamsPerOwner={maxTeamsPerOwner}
            emailEnabled={emailEnabled}
            oauthProviders={oauthProviders}
            onSelectBoard={onSelectBoard}
            onCreateBoard={onCreateBoard}
            onRenameBoard={onRenameBoard}
            assetBaseUrl={assetBaseUrl}
            cloudCsp={cloudCsp}
            canWarmThumbnails={isThumbnailWarmingEligible(runtimeConfig, auth?.workspace?.plan)}
            onBoardThumbnailsReady={(readyByBoardId) => {
              setBoards((prev) =>
                prev.map((b) =>
                  readyByBoardId[b.id]
                    ? { ...b, previewThumbnailUrl: readyByBoardId[b.id], previewStale: false }
                    : b,
                ),
              );
            }}
            onDeleteBoard={async (boardId) => {
              await api.deleteBoard(boardId);
              await loadBoards(activeBoardId === boardId ? null : activeBoardId);
            }}
            preferencesOpen={prefs.preferencesOpen}
            onOpenPreferences={(tab) => prefs.openPreferences(tab)}
            onOpenAgentTokens={() => prefs.openAccessTokens()}
            onOpenHelpFeedback={helpFeedback ? () => helpFeedback.openModal() : undefined}
            resolvedTheme={resolvedTheme}
            onToggleTheme={() => onSelectTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            proUpgradeUrl={proUpgradeUrl}
            chromiumVisionEnabled={chromiumVisionEnabled}
          />
          {auth?.workspace?.kind === 'team' && auth.user && auth.role && (
            <TeamSettingsModal
              open={workspaceHome.teamSettingsOpen}
              workspaceId={auth.workspace.id}
              workspaceName={auth.workspace.name}
              currentUserId={auth.user.id}
              role={auth.role}
              onClose={workspaceHome.closeTeamSettings}
              onRefreshAuth={auth.refresh}
              onWorkspaceRevoked={(name) =>
                workspaceHome.triggerRevoked(name ?? auth.workspace?.name ?? 'this team workspace')
              }
              onMarkSelfLeft={workspaceHome.markSelfLeftWorkspace}
              onShowToast={(msg) =>
                setToastMessage({ id: Date.now(), text: msg, durationMs: 3200 })
              }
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
              workspaceHome.openHome();
            }}
          />
        </>
      )}
    </>
  );
}
