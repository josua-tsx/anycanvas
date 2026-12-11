import { AlertTriangle, X } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  Artboard,
  Board,
  BriefFidelity,
  BriefIntent,
  Comment,
  CommentTag,
  PromotedSystemPreview,
  WorkspaceRole,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { CanvasSection } from '../lib/board-meta.js';
import { type ArtboardSnapshot, snapshotArtboard } from '../lib/history.js';
import type { ToolMode } from '../lib/iframe-bridge.js';
import type { ResolvedUiTheme } from '../lib/ui-prefs.js';
import { CommentPinPopover } from './CommentPinPopover.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import type { DesignSystemTab } from './DesignSystemPanel.js';
import { EmptyBoardOnboarding } from './EmptyBoardOnboarding.js';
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
  resolvedTheme: ResolvedUiTheme;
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
  showWizard: boolean;
  moreMenuOpen?: boolean;
  onSetMoreMenuOpen?: (open: boolean) => void;
  onRenameArtboard?: (artboard: Artboard) => void;
  onViewCode?: (artboard: Artboard) => void;
  onDismissInlineEditWarning: () => void;
  onInspectArtboard: (artboard: Artboard) => void;
  onOpenSingleView: (artboardId: string) => void;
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
  onCopyScopedPrompt: (ids: string[]) => void;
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
  resolvedTheme,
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
  showWizard,
  moreMenuOpen = false,
  onSetMoreMenuOpen,
  onRenameArtboard,
  onViewCode,
  onDismissInlineEditWarning,
  onInspectArtboard,
  onOpenSingleView,
  onSetBoards,
  onSetArtboards,
  onSetDecidedPromotePreview,
  onDuplicateSnapshots,
  onToggleLock,
  onExportPng,
  onCopyScopedPrompt,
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

      {activeBoard && selectionActionScreenPos && selectedDisplayedArtboards.length > 0 && (
        <SelectionActionBar
          boardId={activeBoard.id}
          selectedArtboards={selectedDisplayedArtboards}
          lockedIds={lockedSet}
          screenCenterX={selectionActionScreenPos.centerX}
          screenTopY={selectionActionScreenPos.topY}
          moreMenuOpen={moreMenuOpen}
          onSetMoreMenuOpen={onSetMoreMenuOpen}
          onInspectArtboard={onInspectArtboard}
          onOpenSingleView={(art) => onOpenSingleView(art.id)}
          onRenameArtboard={onRenameArtboard}
          onViewCode={onViewCode}
          onToggleDecided={async (art) => {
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
          onCopyScopedPrompt={(items) => onCopyScopedPrompt(items.map((i) => i.id))}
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

      {activeBoard && showWizard && (
        <div className={rightDrawer ? 'hidden' : undefined}>
          <EmptyBoardOnboarding
            key={activeBoard.id}
            board={activeBoard}
            resolvedTheme={resolvedTheme}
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
