import { ShieldAlert, X } from 'lucide-react';
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardAuditReport,
  Board,
  Comment,
  Flow,
  FlowTransition,
  GuestMode,
  UpdateFlowInput,
} from '../../shared/types.js';
import type { BoardFlowStartsControl } from '../hooks/useBoardFlowStarts.js';
import type { SidebarPagesControl } from '../hooks/useBoardPages.js';
import { useInspectTweaksDraft } from '../hooks/useInspectTweaksDraft.js';
import * as api from '../lib/api.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import type { HistoryCommand } from '../lib/history.js';
import type { InspectDiscardIntent } from '../lib/inspect-guard.js';
import { CodeViewerPanel } from './CodeViewerPanel.js';
import { CommentsPanel, type PendingCommentPick } from './CommentsPanel.js';
import { ConnectAgentDrawer } from './ConnectAgentDrawer.js';
import { FlowsPanel } from './FlowsPanel.js';
import { InspectAuditSection } from './InspectAuditSection.js';
import { TweakPanel } from './TweakPanel.js';

export type ArtboardInspectTab = 'tweaks' | 'code' | 'audit';

export interface CanvasRightDrawersProps {
  workspaceMode: 'design' | 'prototype';
  rightDrawerWrapperRef: MutableRefObject<HTMLDivElement | null>;
  rightDrawer: RightDrawerKind;
  inspectTab: ArtboardInspectTab;
  onChangeInspectTab: (tab: ArtboardInspectTab) => void;
  activeBoard: Board | null;
  artboards: Artboard[];
  selectedArtboardIds: string[];
  artboardsRef: MutableRefObject<Artboard[]>;
  activeBoardIdRef: MutableRefObject<string | null>;
  flows: Flow[];
  flowSelectorStatusById: Record<string, boolean>;
  flowStartsControl?: BoardFlowStartsControl;
  pagesControl?: Pick<SidebarPagesControl, 'pages' | 'activePageId'>;
  auditByArtboardId: Record<string, ArtboardAuditReport>;
  tweakArtboardId: string | null;
  pendingCommentPick: PendingCommentPick | null;
  comments: Comment[];
  commentsRef: MutableRefObject<Comment[]>;
  artboardTitles: Record<string, string>;
  activeCommentId: string | null;
  agentActivity: AgentActivitySnapshot;
  vendorBaseUrl: string;
  auth?: import('../hooks/useAuth.js').AuthState;
  guestMode?: GuestMode;
  createdBearerToken?: string | null;
  onOpenAccessTokens?: () => void;
  onOpenSignIn?: () => void;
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
  inspectGuardProps?: {
    tweakDiscardNonce: number;
    onTweaksDirtyChange: (dirty: boolean) => void;
    pendingDiscardIntent: InspectDiscardIntent | null;
    onKeepEditing: () => void;
    onConfirmDiscard: () => void;
  };
  onShowToast?: (message: string) => void;
  onSelectComment: (comment: Comment) => void;
  onCopyCommentPrompt: (comment: Comment) => Promise<void>;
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
  onShowArtboard?: (artboardId: string) => void;
  onVerifiedActivity?: (snapshot: AgentActivitySnapshot) => void;
  agentHubRequestedTab?: { tab: 'activity' | 'setup'; nonce: number } | null;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setComments: Dispatch<SetStateAction<Comment[]>>;
  setPendingCommentPick: Dispatch<SetStateAction<PendingCommentPick | null>>;
  setRightDrawer: Dispatch<SetStateAction<RightDrawerKind>>;
}

export function CanvasRightDrawers({
  workspaceMode,
  rightDrawerWrapperRef,
  rightDrawer,
  inspectTab,
  onChangeInspectTab,
  activeBoard,
  artboards,
  selectedArtboardIds,
  artboardsRef,
  activeBoardIdRef,
  flows,
  flowSelectorStatusById,
  flowStartsControl,
  pagesControl,
  auditByArtboardId,
  tweakArtboardId,
  pendingCommentPick,
  comments,
  commentsRef,
  artboardTitles,
  activeCommentId,
  agentActivity,
  vendorBaseUrl,
  auth,
  guestMode: guestModeProp,
  createdBearerToken = null,
  onOpenAccessTokens,
  onOpenSignIn,
  markLocalMutation,
  recordHistory,
  loadComments,
  onSelectTweakArtboard,
  onPreviewTweaks,
  inspectGuardProps,
  onShowToast,
  onSelectComment,
  onCopyCommentPrompt,
  onTogglePrototypeStart,
  onCreateFlow,
  onUpdateFlow,
  onDeleteFlow,
  onJumpToFlow,
  onStartRePickFlow,
  onShowArtboard,
  onVerifiedActivity,
  agentHubRequestedTab = null,
  setBoards,
  setArtboards,
  setComments,
  setPendingCommentPick,
  setRightDrawer,
}: CanvasRightDrawersProps) {
  const [codeExpanded, _setCodeExpanded] = useState(false);

  const inspectedArtboard =
    artboards.find((a) => a.id === (tweakArtboardId ?? selectedArtboardIds[0])) ??
    artboards[0] ??
    null;
  const inspectedAudit = inspectedArtboard ? auditByArtboardId[inspectedArtboard.id] : undefined;

  const tweakDiscardNonce = inspectGuardProps?.tweakDiscardNonce ?? 0;
  const onTweaksDirtyChange = inspectGuardProps?.onTweaksDirtyChange;
  const pendingDiscardIntent = inspectGuardProps?.pendingDiscardIntent ?? null;
  const onKeepEditing = inspectGuardProps?.onKeepEditing;
  const onConfirmDiscard = inspectGuardProps?.onConfirmDiscard;

  const guestMode = guestModeProp ?? auth?.guestMode ?? 'standard';
  const cloudAuthEnabled = auth?.required === true;
  const workspaceRole = auth?.role ?? null;
  const actorUserId = auth?.user?.id ?? null;
  const onGuestSignIn = auth?.workspace?.kind === 'guest' ? onOpenSignIn : undefined;

  const tweaksDraft = useInspectTweaksDraft({
    board: rightDrawer === 'artboard-inspect' ? activeBoard : null,
    artboard: rightDrawer === 'artboard-inspect' ? inspectedArtboard : null,
    onPreviewTweaks,
  });

  useEffect(() => {
    onTweaksDirtyChange?.(rightDrawer === 'artboard-inspect' && tweaksDraft.tweaksDirty);
  }, [onTweaksDirtyChange, rightDrawer, tweaksDraft.tweaksDirty]);

  const lastTweakDiscardNonceRef = useRef(tweakDiscardNonce);
  useEffect(() => {
    if (tweakDiscardNonce !== lastTweakDiscardNonceRef.current) {
      lastTweakDiscardNonceRef.current = tweakDiscardNonce;
      tweaksDraft.resetDraftToSaved();
    }
  }, [tweakDiscardNonce, tweaksDraft]);

  const handleCloseInspectDrawer = () => {
    setRightDrawer(null);
  };

  if (workspaceMode !== 'design' || rightDrawer === null) {
    return null;
  }

  return (
    <div
      ref={rightDrawerWrapperRef}
      className="oc-drawer-right absolute top-0 bottom-0 right-0 z-40 sm:z-20 flex pointer-events-auto"
      style={{
        background: 'var(--oc-bg)',
        borderLeft: '1px solid var(--oc-border)',
      }}
    >
      {rightDrawer === 'flows' && activeBoard && (
        <FlowsPanel
          board={activeBoard}
          artboards={artboards}
          flows={flows}
          pages={pagesControl?.pages}
          flowSelectorStatusById={flowSelectorStatusById}
          flowStartsControl={flowStartsControl}
          readOnly={workspaceRole === 'viewer'}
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
          className={`oc-mobile-sheet ${
            inspectTab === 'code' && codeExpanded ? 'sm:w-[560px]' : 'sm:w-[336px]'
          } shrink-0 flex flex-col fixed inset-x-0 bottom-0 w-full h-auto max-h-[75dvh] rounded-t-[24px] border-t z-40 shadow-[var(--oc-depth)] sm:relative sm:inset-auto sm:h-full sm:my-0 sm:mr-0 sm:max-h-none sm:rounded-none sm:border-t-0 sm:z-20 sm:shadow-none px-4 pt-4 pb-4 transition-[width] duration-200 overflow-hidden`}
          style={{
            color: 'var(--oc-text)',
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
          }}
        >
          <div className="h-10 flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] truncate">
              {inspectedArtboard.title}
            </h2>
            <button
              type="button"
              aria-label="Close Inspector"
              onClick={handleCloseInspectDrawer}
              className="oc-icon-orb w-7 h-7"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {pendingDiscardIntent && (
            <div
              data-testid="inspect-discard-guard"
              className="my-2 rounded-xl border p-3 space-y-2.5 text-[12px] shrink-0"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border-strong)',
                boxShadow: 'var(--oc-shadow-soft)',
              }}
            >
              <div className="space-y-0.5">
                <div className="font-semibold text-[12.5px]" style={{ color: 'var(--oc-text)' }}>
                  Discard unsaved changes?
                </div>
                <p
                  className="text-[11.5px] leading-relaxed"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  You have unsaved edits in Inspect. Keep editing or discard them to continue.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="inspect-discard-keep"
                  onClick={() => onKeepEditing?.()}
                  className="flex-1 h-8 rounded-lg text-[11.5px] font-semibold cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    background: 'var(--oc-brand)',
                    color: '#ffffff',
                  }}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  data-testid="inspect-discard-confirm"
                  onClick={() => onConfirmDiscard?.()}
                  className="flex-1 h-8 rounded-lg border text-[11.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-danger)',
                  }}
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          <div
            className="flex items-center gap-1 p-1 rounded-full my-1.5 text-[11.5px] shrink-0"
            style={{ background: 'var(--oc-active)' }}
          >
            {(
              [
                { id: 'tweaks', label: 'Tweaks' },
                { id: 'code', label: 'Code' },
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
                  className="flex-1 py-1.5 px-2.5 rounded-full cursor-pointer transition-colors"
                  style={{
                    background: active ? 'var(--oc-surface)' : 'transparent',
                    color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    fontWeight: active ? 600 : 500,
                    boxShadow: active ? 'var(--oc-depth)' : 'none',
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
                draftState={tweaksDraft}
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
              <CodeViewerPanel
                artboard={inspectedArtboard}
                boardTokensCss={activeBoard.tokensCss}
                onShowToast={onShowToast}
              />
            )}

            {inspectTab === 'audit' && (
              <div
                data-testid={`artboard-audit-drawer-${inspectedArtboard.id}`}
                className="flex-1 overflow-y-auto pt-3 space-y-2.5 text-xs"
              >
                <InspectAuditSection
                  effectiveTokens={tweaksDraft.effectiveTokens}
                  draftOverrides={tweaksDraft.dirtyCssVars}
                  previewFixApplied={tweaksDraft.previewFixApplied}
                  onPreviewFix={tweaksDraft.previewTokenFix}
                />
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
          onReopenComment={async (commentId) => {
            const reopened = await api.reopenComment(commentId);
            setComments((prev) => prev.map((c) => (c.id === reopened.id ? reopened : c)));
            onSelectComment(reopened);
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
          artboards={artboards}
          agentActivity={agentActivity}
          requestedTab={agentHubRequestedTab}
          cloudAuthEnabled={cloudAuthEnabled}
          createdBearerToken={createdBearerToken}
          onOpenAccessTokens={onOpenAccessTokens}
          onShowArtboard={onShowArtboard}
          onVerifiedActivity={onVerifiedActivity}
          onClose={() => setRightDrawer(null)}
          workspaceRole={workspaceRole}
          guestMode={guestMode}
          usage={auth?.usage ?? null}
          onGuestSignIn={onGuestSignIn}
        />
      )}
    </div>
  );
}
