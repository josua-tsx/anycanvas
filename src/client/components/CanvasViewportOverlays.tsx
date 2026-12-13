import { AlertTriangle, X } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  Artboard,
  Board,
  BoardBrief,
  Comment,
  CommentTag,
  PromotedSystemPreview,
  WorkspaceRole,
} from '../../shared/types.js';
import type { useFirstVisit } from '../hooks/useFirstVisit.js';
import * as api from '../lib/api.js';
import type { CanvasSection } from '../lib/board-meta.js';
import { type ArtboardSnapshot, snapshotArtboard } from '../lib/history.js';
import type { ToolMode } from '../lib/iframe-bridge.js';
import type { WsConnectionStatus } from '../lib/ws.js';
import { CommentPinPopover } from './CommentPinPopover.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import { EmptyBoardPromptStage } from './EmptyBoardPromptStage.js';
import { SelectionActionBar } from './SelectionActionBar.js';

export interface ActivePinPopoverData {
  comment: Comment;
  artboardTitle: string;
  screenX: number;
  screenY: number;
}

export interface PendingPinPopoverData {
  pendingPick: PendingCommentPick;
  artboardTitle: string;
  screenX: number;
  screenY: number;
}

export interface CanvasViewportOverlaysProps {
  activeBoard: Board | null;
  readOnly?: boolean;
  firstVisit: ReturnType<typeof useFirstVisit>;
  briefs: BoardBrief[];
  wsStatus: WsConnectionStatus;
  onReconnectWs: () => void;
  boardLoadError?: string | null;
  onRetryBoardLoad?: () => void;
  flowWiringKind?: string;
  toolMode?: ToolMode;
  suppressFlowHint?: boolean;
  hintCenterX?: number;
  rightDrawer: string | null;
  inlineEditWarning: string | null;
  selectionActionScreenPos: { centerX: number; topY: number } | null;
  selectedDisplayedArtboards: Artboard[];
  lockedSet: Set<string>;
  activePinPopoverData: ActivePinPopoverData | null;
  pendingPinPopoverData: PendingPinPopoverData | null;
  moreMenuOpen?: boolean;
  onSetMoreMenuOpen?: (open: boolean) => void;
  onRenameArtboard?: (artboard: Artboard) => void;
  onViewCode?: (artboard: Artboard) => void;
  onDismissInlineEditWarning: () => void;
  onInspectArtboard: (artboard: Artboard) => void;
  onOpenSingleView: (artboardId: string) => void;
  onEnterEditText?: (artboard: Artboard) => void;
  onMarkLocalMutation?: (artboardId: string) => void;
  onSetBoards: Dispatch<SetStateAction<Board[]>>;
  onSetArtboards: Dispatch<SetStateAction<Artboard[]>>;
  onSetDecidedPromotePreview: Dispatch<
    SetStateAction<{
      boardId: string;
      artboard: Artboard;
      preview: PromotedSystemPreview | null;
    } | null>
  >;
  onDuplicateSnapshots: (snapshots: ArtboardSnapshot[]) => void;
  onToggleLock: (ids: string[]) => void;
  onExportPng: (artboard: Artboard) => void;
  onOpenHandoff: (artboards: Artboard[]) => void;
  onOpenLiveCompare?: (artboards: Artboard[]) => void;
  onCompare: (artboardIds: string[]) => void;
  onTidyRow: (items: Artboard[]) => void;
  onGroupSection: (items: Artboard[]) => void;
  sharedSection?: CanvasSection | null;
  onUngroupSection?: (section: CanvasSection) => void;
  onRequestDelete: (items: Artboard[]) => void;
  onSetComments: Dispatch<SetStateAction<Comment[]>>;
  onSubmitInlineComment: (input: { body: string; tag: CommentTag | null }) => Promise<void>;
  onCancelPendingComment: () => void;
  onClosePinPopover: () => void;
  onCopySingleCommentPrompt: (comment: Comment) => Promise<void>;
  actorRole?: WorkspaceRole | null;
  actorUserId?: string | null;
  onOpenConnectAgent: () => void;
}

export function CanvasViewportOverlays({
  activeBoard,
  readOnly = false,
  firstVisit,
  briefs,
  wsStatus,
  onReconnectWs,
  boardLoadError = null,
  onRetryBoardLoad,
  flowWiringKind = 'idle',
  toolMode = 'select',
  suppressFlowHint = false,
  hintCenterX,
  rightDrawer,
  inlineEditWarning,
  selectionActionScreenPos,
  selectedDisplayedArtboards,
  lockedSet,
  activePinPopoverData,
  pendingPinPopoverData,
  moreMenuOpen = false,
  onSetMoreMenuOpen,
  onRenameArtboard,
  onViewCode,
  onDismissInlineEditWarning,
  onInspectArtboard,
  onOpenSingleView,
  onEnterEditText,
  onMarkLocalMutation,
  onSetBoards,
  onSetArtboards,
  onSetDecidedPromotePreview,
  onDuplicateSnapshots,
  onToggleLock,
  onExportPng,
  onOpenHandoff,
  onOpenLiveCompare,
  onCompare,
  onTidyRow,
  onGroupSection,
  sharedSection = null,
  onUngroupSection,
  onRequestDelete,
  onSetComments,
  onSubmitInlineComment,
  onCancelPendingComment,
  onClosePinPopover,
  onCopySingleCommentPrompt,
  actorRole = null,
  actorUserId = null,
  onOpenConnectAgent,
}: CanvasViewportOverlaysProps) {
  return (
    <>
      {inlineEditWarning && (
        <div
          data-testid="inline-edit-warning"
          role="alert"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-md border border-amber-500/50 bg-amber-950/95 px-3 py-2 text-xs text-amber-100 shadow-lg"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>{inlineEditWarning}</span>
          <button
            type="button"
            aria-label="Dismiss warning"
            onClick={onDismissInlineEditWarning}
            className="p-0.5 text-amber-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeBoard && selectionActionScreenPos && selectedDisplayedArtboards.length > 0 && (
        <SelectionActionBar
          readOnly={readOnly}
          selectedArtboards={selectedDisplayedArtboards}
          lockedIds={lockedSet}
          screenCenterX={selectionActionScreenPos.centerX}
          screenTopY={selectionActionScreenPos.topY}
          moreMenuOpen={moreMenuOpen}
          onSetMoreMenuOpen={onSetMoreMenuOpen}
          onInspectArtboard={onInspectArtboard}
          onOpenSingleView={(art) => onOpenSingleView(art.id)}
          onEnterEditText={onEnterEditText}
          onRenameArtboard={onRenameArtboard}
          onViewCode={onViewCode}
          onToggleDecided={async (art) => {
            onMarkLocalMutation?.(art.id);
            if (art.status === 'decided') {
              const updated = await api.updateArtboard(art.id, { status: 'draft' });
              onSetArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
              if (activeBoard.decidedArtboardId === art.id) {
                onSetBoards((prev) =>
                  prev.map((b) =>
                    b.id === activeBoard.id ? { ...b, decidedArtboardId: null } : b,
                  ),
                );
              }
              return true;
            }
            const isPopulated =
              activeBoard.designMd.trim().length > 0 || activeBoard.tokensCss.trim().length > 0;
            if (isPopulated) {
              const previewRes = await api.setDecidedArtboard(activeBoard.id, {
                artboardId: art.id,
                promoteSystem: true,
                dryRun: true,
              });
              onSetDecidedPromotePreview({
                boardId: activeBoard.id,
                artboard: art,
                preview: previewRes.promotedPreview,
              });
              return false;
            }
            const res = await api.setDecidedArtboard(activeBoard.id, {
              artboardId: art.id,
              promoteSystem: true,
              mode: 'replace',
              dryRun: false,
            });
            onSetBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
            onSetArtboards((prev) =>
              prev.map((a) => (a.id === art.id ? { ...a, status: 'decided' } : a)),
            );
            return true;
          }}
          onDuplicate={(items) => onDuplicateSnapshots(items.map(snapshotArtboard))}
          onToggleLock={onToggleLock}
          onDownloadPng={onExportPng}
          onOpenHandoff={onOpenHandoff}
          onOpenLiveCompare={onOpenLiveCompare}
          onCompare={onCompare}
          onTidyRow={onTidyRow}
          onGroupSection={onGroupSection}
          sharedSection={sharedSection}
          onUngroupSection={onUngroupSection}
          onRequestDelete={onRequestDelete}
        />
      )}

      {pendingPinPopoverData ? (
        <CommentPinPopover
          pendingPick={pendingPinPopoverData.pendingPick}
          artboardTitle={pendingPinPopoverData.artboardTitle}
          screenX={pendingPinPopoverData.screenX}
          screenY={pendingPinPopoverData.screenY}
          onSubmitPending={onSubmitInlineComment}
          onCancelPending={onCancelPendingComment}
          onResolve={() => {}}
          onCopyPrompt={() => {}}
          onDelete={() => {}}
          onClose={onCancelPendingComment}
        />
      ) : (
        activePinPopoverData && (
          <CommentPinPopover
            comment={activePinPopoverData.comment}
            artboardTitle={activePinPopoverData.artboardTitle}
            screenX={activePinPopoverData.screenX}
            screenY={activePinPopoverData.screenY}
            onResolve={async (commentId) => {
              const resolved = await api.resolveComment(commentId);
              onSetComments((prev) => prev.map((c) => (c.id === resolved.id ? resolved : c)));
              onClosePinPopover();
            }}
            onCopyPrompt={onCopySingleCommentPrompt}
            onDelete={async (commentId) => {
              await api.deleteComment(commentId);
              onSetComments((prev) => prev.filter((c) => c.id !== commentId));
              onClosePinPopover();
            }}
            onClose={onClosePinPopover}
            actorRole={actorRole}
            actorUserId={actorUserId}
          />
        )
      )}

      {toolMode === 'flow' && activeBoard && !suppressFlowHint && (
        <div
          data-testid="flow-mode-hint-pill"
          className="oc-glass-pill oc-pop-in pointer-events-none fixed bottom-[76px] z-20 h-9 px-3.5 rounded-full text-[11.5px] whitespace-nowrap flex items-center gap-2"
          style={{
            left: hintCenterX !== undefined ? `${hintCenterX}px` : '50%',
            transform: 'translateX(-50%)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <span>Click any button, link, or card to wire</span>
          <span aria-hidden="true" style={{ color: 'var(--oc-border-strong)' }}>
            |
          </span>
          <span>
            <strong style={{ color: 'var(--oc-text)' }}>⇧ Shift + Click</strong> for whole-screen
            link
          </span>
        </div>
      )}

      {toolMode === 'flow' && (
        <div
          data-testid="flow-wiring-hint"
          className="oc-glass-pill fixed top-14 left-1/2 -translate-x-1/2 z-30 h-8 px-3.5 rounded-full flex items-center gap-2 text-[11.5px] font-medium pointer-events-none"
          style={{ color: 'var(--oc-text)' }}
        >
          <span>
            {flowWiringKind === 'dragging-port'
              ? 'Drop on destination screen to connect · Esc to cancel'
              : flowWiringKind === 'picking-target'
                ? 'Click destination screen to connect · Esc to cancel'
                : flowWiringKind === 'repicking-trigger'
                  ? 'Click a button or screen header on source to re-pick · Esc to cancel'
                  : 'Drag a + port or click a button to wire a flow · Esc to exit'}
          </span>
        </div>
      )}

      {(firstVisit.stage === 'loading' ||
        firstVisit.stage === 'load-error' ||
        (firstVisit.stage === 'empty-prompt' && !rightDrawer)) && (
        <EmptyBoardPromptStage
          key={activeBoard?.id ?? 'no-board'}
          mode={
            firstVisit.stage === 'loading'
              ? 'loading'
              : firstVisit.stage === 'load-error'
                ? 'load-error'
                : 'empty-prompt'
          }
          activeBoard={activeBoard}
          briefs={briefs}
          wsStatus={wsStatus}
          boardLoadError={boardLoadError}
          onRetryBoardLoad={onRetryBoardLoad}
          actorRole={actorRole}
          onReconnectWs={onReconnectWs}
          onSaveNewPrompt={firstVisit.saveNewPrompt}
          onUpdatePrompt={firstVisit.updatePrompt}
          onAddScreenManually={firstVisit.addScreenManually}
          onOpenConnectAgent={onOpenConnectAgent}
        />
      )}
    </>
  );
}
