import { ShieldAlert, X } from 'lucide-react';
import { type Dispatch, type MutableRefObject, type SetStateAction, useState } from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardAuditReport,
  ArtboardVersion,
  Board,
  BoardBrief,
  BoardFont,
  BoardReference,
  BriefFidelity,
  BriefIntent,
  Comment,
  Flow,
  FlowTransition,
  OAuthProvider,
  UpdateFlowInput,
  WorkspaceRole,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import type { HistoryCommand } from '../lib/history.js';
import { BriefsPanel } from './BriefsPanel.js';
import { CodeEditorPanel } from './CodeEditorPanel.js';
import type { LiveCodeDraftSnapshot } from './CodeViewerModal.js';
import { CommentsPanel, type PendingCommentPick } from './CommentsPanel.js';
import { ConnectAgentDrawer } from './ConnectAgentDrawer.js';
import { DesignSystemPanel, type DesignSystemTab } from './DesignSystemPanel.js';
import { FlowsPanel } from './FlowsPanel.js';
import { TweakPanel } from './TweakPanel.js';
import { VersionHistoryDrawer } from './VersionHistoryDrawer.js';

export type ArtboardInspectTab = 'tweaks' | 'code' | 'versions' | 'audit';

export interface CanvasRightDrawersProps {
  rightDrawer: RightDrawerKind;
  designSystemTab: DesignSystemTab;
  inspectTab: ArtboardInspectTab;
  onChangeInspectTab: (tab: ArtboardInspectTab) => void;
  activeBoard: Board | null;
  artboards: Artboard[];
  selectedArtboardIds: string[];
  artboardsRef: MutableRefObject<Artboard[]>;
  activeBoardIdRef: MutableRefObject<string | null>;
  boardReferences: BoardReference[];
  boardFonts: BoardFont[];
  briefs: BoardBrief[];
  flows: Flow[];
  flowSelectorStatusById: Record<string, boolean>;
  auditByArtboardId: Record<string, ArtboardAuditReport>;
  historyArtboard: Artboard | null;
  historyVersions: ArtboardVersion[];
  historyLoading: boolean;
  tweakArtboardId: string | null;
  pendingCommentPick: PendingCommentPick | null;
  comments: Comment[];
  commentsRef: MutableRefObject<Comment[]>;
  artboardTitles: Record<string, string>;
  activeCommentId: string | null;
  agentActivity: AgentActivitySnapshot;
  vendorBaseUrl: string;
  localFsEnabled?: boolean;
  cloudAuthEnabled?: boolean;
  isGuest?: boolean;
  lifetimeTokensCreated?: number;
  workspaceRole?: WorkspaceRole | null;
  actorUserId?: string | null;
  oauthProviders?: OAuthProvider[];
  onRefreshAuth?: () => Promise<void>;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  loadComments: (boardId: string | null) => Promise<void>;
  onSelectTweakArtboard: Dispatch<SetStateAction<string | null>>;
  onPreviewTweaks: (
    artboardId: string,
    payload: {
      layer?: 'artboard' | 'board';
      css?: string;
      dataAttrs?: Record<string, string | null>;
    },
  ) => void;
  codeDiscardNonce: number;
  onCodeDirtyChange: (dirty: boolean) => void;
  onCodeDraftSnapshotChange?: (snapshot: LiveCodeDraftSnapshot | null) => void;
  onOpenCodeViewerModal?: (artboardId: string) => void;
  onPreviewHtmlChange: (artboardId: string, html: string | null) => void;
  onRevertVersion: (artboardId: string, versionId: string) => Promise<void>;
  onSelectComment: (comment: Comment) => void;
  onCopyCommentPrompt: (comment: Comment) => Promise<void>;
  onCreateBrief: (input: {
    intent: BriefIntent;
    fidelity: BriefFidelity;
    prompt: string;
    targetArtboardIds: string[];
  }) => Promise<void>;
  onUpdateBriefStatus: (briefId: string, status: 'pending' | 'done') => Promise<void>;
  onDeleteBrief: (briefId: string) => Promise<void>;
  onTogglePrototypeStart: (artboardId: string, nextStart: boolean) => Promise<void>;
  onCreateFlow: (input: {
    fromArtboardId: string;
    toArtboardId: string;
    label: string;
    transition: FlowTransition;
  }) => Promise<Flow | null>;
  onUpdateFlow: (flowId: string, patch: UpdateFlowInput) => Promise<void>;
  onDeleteFlow: (flowId: string) => Promise<void>;
  onJumpToFlow: (flow: Flow) => void;
  onStartRePickFlow: (flow: Flow) => void;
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
  designSystemTab,
  inspectTab,
  onChangeInspectTab,
  activeBoard,
  artboards,
  selectedArtboardIds,
  artboardsRef,
  activeBoardIdRef,
  boardReferences,
  boardFonts,
  briefs,
  flows,
  flowSelectorStatusById,
  auditByArtboardId,
  historyArtboard,
  historyVersions,
  historyLoading,
  tweakArtboardId,
  pendingCommentPick,
  comments,
  commentsRef,
  artboardTitles,
  activeCommentId,
  agentActivity,
  vendorBaseUrl,
  localFsEnabled = true,
  cloudAuthEnabled = false,
  isGuest = false,
  lifetimeTokensCreated = 0,
  workspaceRole = null,
  actorUserId = null,
  oauthProviders = [],
  onRefreshAuth,
  markLocalMutation,
  recordHistory,
  loadComments,
  onSelectTweakArtboard,
  onPreviewTweaks,
  codeDiscardNonce,
  onCodeDirtyChange,
  onCodeDraftSnapshotChange,
  onOpenCodeViewerModal,
  onPreviewHtmlChange,
  onRevertVersion,
  onSelectComment,
  onCopyCommentPrompt,
  onCreateBrief,
  onUpdateBriefStatus,
  onDeleteBrief,
  onTogglePrototypeStart,
  onCreateFlow,
  onUpdateFlow,
  onDeleteFlow,
  onJumpToFlow,
  onStartRePickFlow,
  setBoards,
  setArtboards,
  setBoardReferences,
  setBoardFonts,
  setComments,
  setPendingCommentPick,
  setHistoryArtboardId,
  setRightDrawer,
}: CanvasRightDrawersProps) {
  const [codeExpanded, setCodeExpanded] = useState(false);

  const inspectedArtboard =
    artboards.find(
      (a) => a.id === (tweakArtboardId ?? selectedArtboardIds[0] ?? historyArtboard?.id),
    ) ??
    historyArtboard ??
    artboards[0] ??
    null;
  const inspectedAudit = inspectedArtboard ? auditByArtboardId[inspectedArtboard.id] : undefined;

  const handleCloseInspectDrawer = () => {
    setRightDrawer(null);
  };

  return (
    <>
      {rightDrawer === 'design-system' && activeBoard && (
        <DesignSystemPanel
          board={activeBoard}
          initialTab={designSystemTab}
          localFsEnabled={localFsEnabled}
          isGuest={isGuest}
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

      {rightDrawer === 'briefs' && activeBoard && (
        <BriefsPanel
          board={activeBoard}
          artboards={artboards}
          selectedArtboardIds={selectedArtboardIds}
          briefs={briefs}
          onCreateBrief={onCreateBrief}
          onUpdateBriefStatus={onUpdateBriefStatus}
          onDeleteBrief={onDeleteBrief}
          onClose={() => setRightDrawer(null)}
        />
      )}

      {rightDrawer === 'flows' && activeBoard && (
        <FlowsPanel
          board={activeBoard}
          artboards={artboards}
          flows={flows}
          flowSelectorStatusById={flowSelectorStatusById}
          onTogglePrototypeStart={onTogglePrototypeStart}
          onCreateFlow={onCreateFlow}
          onUpdateFlow={onUpdateFlow}
          onDeleteFlow={onDeleteFlow}
          onJumpToFlow={onJumpToFlow}
          onStartRePick={onStartRePickFlow}
          onClose={() => setRightDrawer(null)}
        />
      )}

      {rightDrawer === 'artboard-inspect' && activeBoard && inspectedArtboard && (
        <aside
          data-testid="artboard-inspect-panel"
          className={`${
            inspectTab === 'code' && codeExpanded ? 'w-[560px]' : 'w-[316px]'
          } shrink-0 flex flex-col h-full px-3.5 pt-2 pb-4 relative z-20 transition-[width] duration-150`}
          style={{ color: 'var(--oc-text)' }}
        >
          <div className="h-9 flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-[13px] font-semibold truncate">{inspectedArtboard.title}</h2>
            <button
              type="button"
              aria-label="Close Inspector"
              onClick={handleCloseInspectDrawer}
              className="w-6 h-6 rounded flex items-center justify-center cursor-pointer hover:bg-white/5"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            className="flex items-center gap-4 pt-1 pb-2 text-[11.5px] shrink-0"
            style={{ borderBottom: '1px solid var(--oc-border)' }}
          >
            {(
              [
                { id: 'tweaks', label: 'Tweaks' },
                { id: 'code', label: 'Code' },
                { id: 'versions', label: 'Versions' },
                {
                  id: 'audit',
                  label: `Audit (${inspectedAudit?.issues.length ?? 0})`,
                },
              ] as const
            ).map((tab) => {
              const active = inspectTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`inspect-tab-${tab.id}`}
                  onClick={() => onChangeInspectTab(tab.id)}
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

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {inspectTab === 'tweaks' && (
              <TweakPanel
                embedded
                board={activeBoard}
                artboards={artboards}
                selectedArtboardId={inspectedArtboard.id}
                onSelectArtboard={onSelectTweakArtboard}
                onPreviewTweaks={onPreviewTweaks}
                onSaveArtboardTweaks={async (artboardId, tokensCss, tweakControls, label) => {
                  const existing = artboardsRef.current.find((a) => a.id === artboardId);
                  markLocalMutation(artboardId);
                  const updated = await api.updateArtboard(artboardId, {
                    tokensCss,
                    tweakControls,
                  });
                  setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
                  if (existing) {
                    recordHistory({
                      type: 'tweaks',
                      label: label ?? `Update tweaks on ${updated.title}`,
                      artboardId,
                      beforeCss: existing.tokensCss,
                      afterCss: tokensCss,
                      beforeTweakControls: structuredClone(existing.tweakControls),
                      afterTweakControls: structuredClone(tweakControls),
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

            {inspectTab === 'code' && (
              <CodeEditorPanel
                artboard={inspectedArtboard}
                expanded={codeExpanded}
                discardSignal={codeDiscardNonce}
                onToggleExpand={() => setCodeExpanded((prev) => !prev)}
                onDirtyChange={onCodeDirtyChange}
                onDraftSnapshotChange={onCodeDraftSnapshotChange}
                onOpenFullViewer={
                  onOpenCodeViewerModal
                    ? () => onOpenCodeViewerModal(inspectedArtboard.id)
                    : undefined
                }
                onPreviewHtmlChange={onPreviewHtmlChange}
                onSaveHtml={async (artboardId, html) => {
                  const existing = artboardsRef.current.find((a) => a.id === artboardId);
                  markLocalMutation(artboardId);
                  const updated = await api.updateArtboard(artboardId, {
                    html,
                    note: 'Code Peek edit',
                  });
                  setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
                  if (existing && existing.currentVersionId !== updated.currentVersionId) {
                    recordHistory({
                      type: 'version',
                      label: `Edit HTML on ${updated.title}`,
                      artboardId,
                      beforeVersionId: existing.currentVersionId,
                      afterVersionId: updated.currentVersionId,
                    });
                  }
                  return updated;
                }}
              />
            )}

            {inspectTab === 'versions' && (
              <VersionHistoryDrawer
                embedded
                artboard={inspectedArtboard}
                versions={historyVersions}
                loading={historyLoading}
                onRevert={onRevertVersion}
                onClose={() => {
                  setHistoryArtboardId(null);
                  setRightDrawer(null);
                }}
              />
            )}

            {inspectTab === 'audit' && (
              <div
                data-testid={`artboard-audit-drawer-${inspectedArtboard.id}`}
                className="flex-1 overflow-y-auto pt-3 space-y-2.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">Score: {inspectedAudit?.score ?? 100}/100</span>
                  <span
                    className="font-mono text-[10.5px]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    {inspectedAudit?.issues.length ?? 0} issue(s)
                  </span>
                </div>
                {!inspectedAudit || inspectedAudit.issues.length === 0 ? (
                  <p className="text-[11.5px] py-4" style={{ color: 'var(--oc-text-muted)' }}>
                    No static audit issues detected on this screen.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {inspectedAudit.issues.map((issue) => (
                      <li
                        key={`${issue.ruleId}-${issue.message}-${issue.fixHint}`}
                        className="rounded-lg border p-2.5 space-y-1"
                        style={{
                          background: 'var(--oc-surface)',
                          borderColor: 'var(--oc-border)',
                        }}
                      >
                        <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                          <ShieldAlert
                            className="w-3.5 h-3.5 shrink-0"
                            style={{
                              color:
                                issue.severity === 'error'
                                  ? 'var(--oc-danger)'
                                  : 'var(--oc-warning)',
                            }}
                          />
                          <span
                            style={{
                              color:
                                issue.severity === 'error'
                                  ? 'var(--oc-danger)'
                                  : 'var(--oc-warning)',
                            }}
                          >
                            [{issue.ruleId}]
                          </span>
                        </div>
                        <p className="text-[11.5px]" style={{ color: 'var(--oc-text)' }}>
                          {issue.message}
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                          {issue.fixHint}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </aside>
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
              wPct: pendingCommentPick.wPct ?? null,
              hPct: pendingCommentPick.hPct ?? null,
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
          actorRole={workspaceRole}
          actorUserId={actorUserId}
        />
      )}

      {rightDrawer === 'connect-agent' && (
        <ConnectAgentDrawer
          serverOrigin={vendorBaseUrl}
          boardId={activeBoard?.id ?? null}
          agentActivity={agentActivity}
          cloudAuthEnabled={cloudAuthEnabled}
          isGuest={isGuest}
          lifetimeTokensCreated={lifetimeTokensCreated}
          oauthProviders={oauthProviders}
          onRefreshAuth={onRefreshAuth}
          onClose={() => setRightDrawer(null)}
          workspaceRole={workspaceRole}
        />
      )}
    </>
  );
}
