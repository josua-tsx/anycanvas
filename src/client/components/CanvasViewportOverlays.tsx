import { AlertTriangle, X } from 'lucide-react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  Artboard,
  Board,
  BriefFidelity,
  BriefIntent,
  Comment,
  CommentTag,
  PromotedSystemPreview,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import { type ArtboardSnapshot, snapshotArtboard } from '../lib/history.js';
import { CommentPinPopover } from './CommentPinPopover.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import type { DesignSystemTab } from './DesignSystemPanel.js';
import { EmptyBoardOnboarding } from './EmptyBoardOnboarding.js';
import { SelectionActionBar } from './SelectionActionBar.js';

export interface CanvasToastMessage {
  text: string;
  actionLabel?: string;
  artboardId?: string;
  artboard?: Artboard;
}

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
  artboardsRef: MutableRefObject<Artboard[]>;
  rightDrawer: string | null;
  inlineEditWarning: string | null;
  toastMessage: CanvasToastMessage | null;
  selectionActionScreenPos: { centerX: number; topY: number } | null;
  selectedDisplayedArtboards: Artboard[];
  lockedSet: Set<string>;
  activePinPopoverData: ActivePinPopoverData | null;
  pendingPinPopoverData: PendingPinPopoverData | null;
  showWizard: boolean;
  onDismissInlineEditWarning: () => void;
  onDismissToast: () => void;
  onSelectAndFitArtboard: (artboard: Artboard) => void;
  onInspectArtboard: (artboard: Artboard) => void;
  onOpenSingleView: (artboardId: string) => void;
  onSetBoards: Dispatch<SetStateAction<Board[]>>;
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
  onCopyScopedPrompt: (ids: string[]) => void;
  onCompare: (leftId: string, rightId: string) => void;
  onTidyRow: (items: Artboard[]) => void;
  onGroupSection: (items: Artboard[]) => void;
  onRequestDelete: (items: Artboard[]) => void;
  onSetComments: Dispatch<SetStateAction<Comment[]>>;
  onSubmitInlineComment: (input: { body: string; tag: CommentTag | null }) => Promise<void>;
  onCancelPendingComment: () => void;
  onClosePinPopover: () => void;
  onCopySingleCommentPrompt: (comment: Comment) => Promise<void>;
  onDismissOnboarding: (boardId: string) => void;
  onOpenDesignSystem: (tab?: DesignSystemTab) => void;
  onOpenConnectAgent: () => void;
  onApplyPreset: (presetId: string) => Promise<void>;
  onQueueBrief: (input: {
    intent: BriefIntent;
    fidelity: BriefFidelity;
    prompt: string;
    targetArtboardIds: string[];
  }) => Promise<void>;
}

export function CanvasViewportOverlays({
  activeBoard,
  artboardsRef,
  rightDrawer,
  inlineEditWarning,
  toastMessage,
  selectionActionScreenPos,
  selectedDisplayedArtboards,
  lockedSet,
  activePinPopoverData,
  pendingPinPopoverData,
  showWizard,
  onDismissInlineEditWarning,
  onDismissToast,
  onSelectAndFitArtboard,
  onInspectArtboard,
  onOpenSingleView,
  onSetBoards,
  onSetDecidedPromotePreview,
  onDuplicateSnapshots,
  onToggleLock,
  onExportPng,
  onCopyScopedPrompt,
  onCompare,
  onTidyRow,
  onGroupSection,
  onRequestDelete,
  onSetComments,
  onSubmitInlineComment,
  onCancelPendingComment,
  onClosePinPopover,
  onCopySingleCommentPrompt,
  onDismissOnboarding,
  onOpenDesignSystem,
  onOpenConnectAgent,
  onApplyPreset,
  onQueueBrief,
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

      {toastMessage && (
        <div
          data-testid="canvas-toast"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-20 left-1/2 -translate-x-1/2 z-30 oc-dock px-3 py-2 flex items-center gap-2.5 text-xs"
          style={{ color: 'var(--oc-ink)' }}
        >
          <span>{toastMessage.text}</span>
          {toastMessage.actionLabel && toastMessage.artboardId && (
            <button
              type="button"
              onClick={() => {
                const target =
                  artboardsRef.current.find((a) => a.id === toastMessage.artboardId) ??
                  toastMessage.artboard;
                if (target) {
                  onSelectAndFitArtboard(target);
                }
                onDismissToast();
              }}
              className="px-2 py-0.5 rounded font-medium text-white cursor-pointer"
              style={{ background: 'var(--oc-brand)' }}
            >
              {toastMessage.actionLabel}
            </button>
          )}
        </div>
      )}

      {activeBoard && selectionActionScreenPos && selectedDisplayedArtboards.length > 0 && (
        <SelectionActionBar
          boardId={activeBoard.id}
          selectedArtboards={selectedDisplayedArtboards}
          lockedIds={lockedSet}
          decidedArtboardId={activeBoard.decidedArtboardId}
          screenCenterX={selectionActionScreenPos.centerX}
          screenTopY={selectionActionScreenPos.topY}
          onInspectArtboard={onInspectArtboard}
          onOpenSingleView={(art) => onOpenSingleView(art.id)}
          onToggleDecided={(art) => {
            void (async () => {
              if (activeBoard.decidedArtboardId === art.id) {
                const res = await api.setDecidedArtboard(activeBoard.id, {
                  artboardId: null,
                });
                onSetBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                return;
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
              } else {
                const res = await api.setDecidedArtboard(activeBoard.id, {
                  artboardId: art.id,
                  promoteSystem: true,
                  mode: 'replace',
                  dryRun: false,
                });
                onSetBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
              }
            })();
          }}
          onDuplicate={(items) => onDuplicateSnapshots(items.map(snapshotArtboard))}
          onToggleLock={onToggleLock}
          onDownloadPng={onExportPng}
          onCopyScopedPrompt={(items) => onCopyScopedPrompt(items.map((i) => i.id))}
          onCompare={onCompare}
          onTidyRow={onTidyRow}
          onGroupSection={onGroupSection}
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
          />
        )
      )}

      {activeBoard && showWizard && (
        <div className={rightDrawer ? 'hidden' : undefined}>
          <EmptyBoardOnboarding
            key={activeBoard.id}
            board={activeBoard}
            onDismiss={() => onDismissOnboarding(activeBoard.id)}
            onOpenDesignSystem={onOpenDesignSystem}
            onOpenConnectAgent={onOpenConnectAgent}
            onApplyPreset={onApplyPreset}
            onQueueBrief={onQueueBrief}
          />
        </div>
      )}
    </>
  );
}
