import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  Artboard,
  ArtboardVersion,
  Board,
  BoardFont,
  BoardReference,
  Comment,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import type { HistoryCommand } from '../lib/history.js';
import { CommentsPanel, type PendingCommentPick } from './CommentsPanel.js';
import { ConnectAgentDrawer } from './ConnectAgentDrawer.js';
import { DesignSystemPanel } from './DesignSystemPanel.js';
import { TweakPanel } from './TweakPanel.js';
import { VersionHistoryDrawer } from './VersionHistoryDrawer.js';

export interface CanvasRightDrawersProps {
  rightDrawer: RightDrawerKind;
  activeBoard: Board | null;
  artboards: Artboard[];
  artboardsRef: MutableRefObject<Artboard[]>;
  activeBoardIdRef: MutableRefObject<string | null>;
  boardReferences: BoardReference[];
  boardFonts: BoardFont[];
  historyArtboard: Artboard | null;
  historyVersions: ArtboardVersion[];
  historyLoading: boolean;
  tweakArtboardId: string | null;
  pendingCommentPick: PendingCommentPick | null;
  comments: Comment[];
  commentsRef: MutableRefObject<Comment[]>;
  artboardTitles: Record<string, string>;
  activeCommentId: string | null;
  vendorBaseUrl: string;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  loadComments: (boardId: string | null) => Promise<void>;
  onSelectTweakArtboard: Dispatch<SetStateAction<string | null>>;
  onPreviewTokens: (artboardId: string, artboardTokensCss: string) => void;
  onRevertVersion: (artboardId: string, versionId: string) => Promise<void>;
  onSelectComment: (comment: Comment) => void;
  onCopyCommentPrompt: (comment: Comment) => Promise<void>;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setBoardReferences: Dispatch<SetStateAction<BoardReference[]>>;
  setBoardFonts: Dispatch<SetStateAction<BoardFont[]>>;
  setComments: Dispatch<SetStateAction<Comment[]>>;
  setPendingCommentPick: Dispatch<SetStateAction<PendingCommentPick | null>>;
  setHistoryArtboardId: Dispatch<SetStateAction<string | null>>;
  setRightDrawer: Dispatch<SetStateAction<RightDrawerKind>>;
}

export function CanvasRightDrawers({
  rightDrawer,
  activeBoard,
  artboards,
  artboardsRef,
  activeBoardIdRef,
  boardReferences,
  boardFonts,
  historyArtboard,
  historyVersions,
  historyLoading,
  tweakArtboardId,
  pendingCommentPick,
  comments,
  commentsRef,
  artboardTitles,
  activeCommentId,
  vendorBaseUrl,
  markLocalMutation,
  recordHistory,
  loadComments,
  onSelectTweakArtboard,
  onPreviewTokens,
  onRevertVersion,
  onSelectComment,
  onCopyCommentPrompt,
  setBoards,
  setArtboards,
  setBoardReferences,
  setBoardFonts,
  setComments,
  setPendingCommentPick,
  setHistoryArtboardId,
  setRightDrawer,
}: CanvasRightDrawersProps) {
  return (
    <>
      {rightDrawer === 'design-system' && activeBoard && (
        <DesignSystemPanel
          board={activeBoard}
          references={boardReferences}
          fonts={boardFonts}
          onSaveDesignSystem={async (input) => {
            const updated = await api.updateBoard(activeBoard.id, input);
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onRefreshFromDisk={async (path) => {
            const updated = await api.refreshBoardDesignMd(activeBoard.id, path);
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onUnlinkPath={async () => {
            const updated = await api.updateBoard(activeBoard.id, {
              linkedDesignMdPath: null,
            });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onScanCodebase={async (input) => {
            const res = await api.scanCodebaseDesignSystem(activeBoard.id, input);
            if (!input.dryRun) {
              setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
            }
            return res.scan;
          }}
          onApplyPreset={async (presetId, mode) => {
            const updated = await api.applyDesignPreset(activeBoard.id, presetId, mode);
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
          onImportTokens={async (input) => {
            const res = await api.importDesignTokens(activeBoard.id, input);
            setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
            return res.importedCount;
          }}
          onUploadReference={async (input) => {
            const created = await api.uploadBoardReference(activeBoard.id, input);
            setBoardReferences((prev) => [...prev, created]);
          }}
          onDeleteReference={async (referenceId) => {
            await api.deleteBoardReference(referenceId);
            setBoardReferences((prev) => prev.filter((r) => r.id !== referenceId));
          }}
          onUploadFont={async (input) => {
            const created = await api.uploadBoardFont(activeBoard.id, input);
            setBoardFonts((prev) => [...prev, created]);
          }}
          onDeleteFont={async (fontId) => {
            await api.deleteBoardFont(fontId);
            setBoardFonts((prev) => prev.filter((f) => f.id !== fontId));
          }}
          onClose={() => setRightDrawer(null)}
        />
      )}

      {rightDrawer === 'history' && historyArtboard && (
        <VersionHistoryDrawer
          artboard={historyArtboard}
          versions={historyVersions}
          loading={historyLoading}
          onRevert={onRevertVersion}
          onClose={() => {
            setHistoryArtboardId(null);
            setRightDrawer(null);
          }}
        />
      )}

      {rightDrawer === 'tweaks' && activeBoard && (
        <TweakPanel
          board={activeBoard}
          artboards={artboards}
          selectedArtboardId={tweakArtboardId}
          onSelectArtboard={onSelectTweakArtboard}
          onPreviewTokens={onPreviewTokens}
          onSaveArtboardTokens={async (artboardId, tokensCss) => {
            const existing = artboardsRef.current.find((a) => a.id === artboardId);
            markLocalMutation(artboardId);
            const updated = await api.updateArtboard(artboardId, { tokensCss });
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            if (existing) {
              recordHistory({
                type: 'tokens',
                label: `Update tokens on ${updated.title}`,
                scope: 'artboard',
                targetId: artboardId,
                beforeCss: existing.tokensCss ?? '',
                afterCss: tokensCss,
              });
            }
          }}
          onSaveBoardTokens={async (tokensCss) => {
            const beforeCss = activeBoard.tokensCss;
            const updated = await api.updateBoard(activeBoard.id, { tokensCss });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
            recordHistory({
              type: 'tokens',
              label: 'Update board tokens',
              scope: 'board',
              targetId: activeBoard.id,
              beforeCss,
              afterCss: tokensCss,
            });
          }}
          onClose={() => setRightDrawer(null)}
        />
      )}

      {rightDrawer === 'comments' && activeBoard && (
        <CommentsPanel
          pendingPick={pendingCommentPick}
          comments={comments}
          artboardTitles={artboardTitles}
          activeCommentId={activeCommentId}
          onSelectComment={onSelectComment}
          onSubmitComment={async (body) => {
            if (!pendingCommentPick) {
              return;
            }
            const created = await api.createComment(pendingCommentPick.artboardId, {
              selector: pendingCommentPick.selector,
              elementSnippet: pendingCommentPick.elementSnippet,
              xPct: pendingCommentPick.xPct,
              yPct: pendingCommentPick.yPct,
              body,
            });
            setComments((prev) => [...prev, created]);
            setPendingCommentPick(null);
          }}
          onCancelPending={() => setPendingCommentPick(null)}
          onResolveComment={async (commentId) => {
            const resolved = await api.resolveComment(commentId);
            setComments((prev) => prev.map((c) => (c.id === resolved.id ? resolved : c)));
          }}
          onResolveAll={async () => {
            const openList = commentsRef.current.filter((c) => c.status === 'open');
            await Promise.all(openList.map((c) => api.resolveComment(c.id)));
            if (activeBoardIdRef.current) {
              await loadComments(activeBoardIdRef.current);
            }
          }}
          onCopyCommentPrompt={onCopyCommentPrompt}
          onDeleteComment={async (commentId) => {
            await api.deleteComment(commentId);
            setComments((prev) => prev.filter((c) => c.id !== commentId));
          }}
          onClose={() => setRightDrawer(null)}
        />
      )}

      {rightDrawer === 'connect-agent' && (
        <ConnectAgentDrawer serverOrigin={vendorBaseUrl} onClose={() => setRightDrawer(null)} />
      )}
    </>
  );
}
