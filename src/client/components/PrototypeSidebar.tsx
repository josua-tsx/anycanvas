import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  FileText,
  MousePointerClick,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Artboard, Board, BoardPage, Flow, FlowTransition } from '../../shared/types.js';
import type { BoardFlowStartsControl } from '../hooks/useBoardFlowStarts.js';
import type { ClusteredPrototypeFlows, PrototypeNamedFlow } from '../lib/prototype-flows.js';
import { CloudEmblem } from './CloudEmblem.js';

export interface PrototypeSidebarProps {
  board: Board;
  pages: BoardPage[];
  activePageId: string | null;
  pageArtboards: Artboard[];
  currentArtboard: Artboard | null;
  clustered: ClusteredPrototypeFlows;
  activeFlowId: string | null;
  outgoingFlows: Flow[];
  artboardTitleById: Map<string, string>;
  selectorStatusByFlowId: Record<string, boolean>;
  historyLength: number;
  isPinnedStart: boolean;
  readOnly: boolean;
  presenceState: string;
  sidebarToggled: boolean;
  flowStartsControl?: BoardFlowStartsControl;
  onSelectPage?: (pageId: string) => void;
  onSelectFlow: (flow: PrototypeNamedFlow) => void;
  onNavigateTo: (targetId: string, transition?: FlowTransition, pushCurrent?: boolean) => void;
  onBack: () => void;
  onRestart: () => void;
  onToggleSidebar: () => void;
  onTogglePrototypeStart: (artboardId: string, nextStart: boolean) => void;
  onWireFlows: (artboardId: string) => void;
}

export function PrototypeSidebar({
  board,
  pages,
  activePageId,
  pageArtboards,
  currentArtboard,
  clustered,
  activeFlowId,
  outgoingFlows,
  artboardTitleById,
  selectorStatusByFlowId,
  historyLength,
  isPinnedStart,
  readOnly,
  presenceState,
  sidebarToggled,
  flowStartsControl,
  onSelectPage,
  onSelectFlow,
  onNavigateTo,
  onBack,
  onRestart,
  onToggleSidebar,
  onTogglePrototypeStart,
  onWireFlows,
}: PrototypeSidebarProps) {
  const [addingStart, setAddingStart] = useState(false);
  const [newStartArtboardId, setNewStartArtboardId] = useState('');
  const [newStartName, setNewStartName] = useState('');
  const [submittingStart, setSubmittingStart] = useState(false);

  const [renamingFlowStartId, setRenamingFlowStartId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const pinnedArtboardIds = new Set(
    (flowStartsControl?.flowStarts ?? []).map((fs) => fs.artboardId),
  );
  const unpinnedPageScreens = pageArtboards.filter((a) => !pinnedArtboardIds.has(a.id));

  useEffect(() => {
    void activePageId;
    void board.id;
    setAddingStart(false);
    setRenamingFlowStartId(null);
  }, [activePageId, board.id]);

  const handleOpenAddStart = () => {
    const preferred =
      (currentArtboard && !pinnedArtboardIds.has(currentArtboard.id)
        ? currentArtboard
        : unpinnedPageScreens[0]) ?? null;
    if (!preferred) {
      return;
    }
    setNewStartArtboardId(preferred.id);
    setNewStartName(preferred.title);
    setAddingStart((v) => !v);
  };

  const handleCreateStartSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!flowStartsControl || !newStartArtboardId || submittingStart) {
      return;
    }
    setSubmittingStart(true);
    try {
      const created = await flowStartsControl.onCreateFlowStart(
        newStartArtboardId,
        newStartName.trim() || undefined,
      );
      if (created) {
        setAddingStart(false);
        setNewStartName('');
      }
    } finally {
      setSubmittingStart(false);
    }
  };

  const handleBeginRename = (flow: PrototypeNamedFlow) => {
    if (!flow.flowStartId) return;
    setRenamingFlowStartId(flow.flowStartId);
    setRenameDraft(flow.name);
  };

  const handleCommitRename = async (flowStartId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingFlowStartId(null);
    if (!trimmed || !flowStartsControl) {
      return;
    }
    await flowStartsControl.onRenameFlowStart(flowStartId, trimmed);
  };

  const seenScreenIds = new Set<string>();

  return (
    <aside
      data-testid="proto-screens-drawer"
      data-state={presenceState}
      data-morph={sidebarToggled ? 'true' : 'false'}
      className="oc-glass-panel oc-sidebar-morph hidden sm:block fixed top-4 left-4 z-35 rounded-[22px] overflow-hidden select-none"
    >
      <div className="oc-sidebar-morph-inner flex flex-col">
        {/* Cloud Crest Header + Optional Page Switcher */}
        <div className="oc-cloud-crest px-3.5 pt-3.5 pb-3 shrink-0">
          <div className="relative z-10 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <CloudEmblem variant="tile" size={34} />
                <div className="min-w-0 flex flex-col">
                  <span
                    className="text-[13px] font-bold leading-tight tracking-[-0.015em] truncate"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    Prototype
                  </span>
                  <span
                    className="text-[10.5px] font-medium leading-tight truncate"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    {board.name}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                onClick={onToggleSidebar}
                className="oc-icon-orb"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            </div>

            {pages.length > 1 && onSelectPage && (
              <div className="relative flex items-center">
                <FileText
                  className="w-3.5 h-3.5 shrink-0 pointer-events-none absolute left-2.5"
                  style={{ color: 'var(--oc-accent)' }}
                />
                <select
                  data-testid="proto-page-switcher"
                  aria-label="Prototype page"
                  value={activePageId ?? pages[0]?.id ?? ''}
                  onChange={(e) => onSelectPage(e.target.value)}
                  className="w-full h-8 pl-8 pr-7 rounded-[9px] text-[12px] font-semibold border appearance-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer transition-colors"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="w-3.5 h-3.5 shrink-0 pointer-events-none absolute right-2.5"
                  style={{ color: 'var(--oc-text-subtle)' }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Scrollable Named Flows + Unlinked Screens + Links from this screen */}
        <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2.5 flex flex-col gap-3">
          {/* Named Flows Section */}
          <div data-testid="proto-named-flows-section" className="flex flex-col gap-1">
            <div className="px-1.5 flex items-center justify-between gap-1.5">
              <span
                className="text-[11.5px] font-semibold"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Flows
              </span>
              <div className="flex items-center gap-1.5">
                <span
                  className="oc-font-mono text-[11px] tabular-nums"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  {clustered.namedFlows.length}
                </span>
                {!readOnly && flowStartsControl && unpinnedPageScreens.length > 0 && (
                  <button
                    type="button"
                    data-testid="proto-add-flow-start-btn"
                    aria-label="Add flow starting point"
                    title="Add flow starting point"
                    onClick={handleOpenAddStart}
                    className="h-5 px-1.5 rounded-md inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                    style={{ color: 'var(--oc-accent)' }}
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                )}
              </div>
            </div>

            {addingStart &&
              !readOnly &&
              flowStartsControl &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  className="fixed inset-0 z-[70] flex items-center justify-center p-4"
                  style={{ background: 'rgba(9, 10, 14, 0.56)', backdropFilter: 'blur(2px)' }}
                  onPointerDown={(e) => {
                    if (e.target === e.currentTarget) {
                      setAddingStart(false);
                    }
                  }}
                >
                  <form
                    data-testid="proto-add-flow-start-form"
                    onSubmit={handleCreateStartSubmit}
                    className="w-full max-w-[400px] rounded-2xl border p-5 flex flex-col gap-4 shadow-2xl"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border-strong)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <h3 className="text-[15px] font-semibold leading-tight">New flow</h3>
                        <p
                          className="text-[12px] leading-snug"
                          style={{ color: 'var(--oc-text-subtle)' }}
                        >
                          Choose a starting screen and give this user journey a name.
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label="Close new flow modal"
                        onClick={() => setAddingStart(false)}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-3">
                      <label className="flex flex-col gap-1.5">
                        <span
                          className="text-[12px] font-medium"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          Start screen
                        </span>
                        <div className="relative flex items-center">
                          <select
                            aria-label="Start screen"
                            value={newStartArtboardId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setNewStartArtboardId(nextId);
                              const art = unpinnedPageScreens.find((a) => a.id === nextId);
                              if (art) {
                                setNewStartName(art.title);
                              }
                            }}
                            className="w-full h-9 pl-3 pr-8 rounded-lg text-[13px] border appearance-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border-strong)',
                              color: 'var(--oc-text)',
                            }}
                          >
                            {unpinnedPageScreens.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.title}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            className="w-4 h-4 pointer-events-none absolute right-2.5"
                            style={{ color: 'var(--oc-text-subtle)' }}
                          />
                        </div>
                      </label>

                      <label className="flex flex-col gap-1.5">
                        <span
                          className="text-[12px] font-medium"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          Flow name
                        </span>
                        <input
                          type="text"
                          autoFocus
                          aria-label="Flow name"
                          value={newStartName}
                          placeholder="e.g. Onboarding"
                          onChange={(e) => setNewStartName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setAddingStart(false);
                            }
                          }}
                          className="w-full h-9 px-3 rounded-lg text-[13px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border-strong)',
                            color: 'var(--oc-text)',
                          }}
                        />
                      </label>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setAddingStart(false)}
                        className="h-8 px-3.5 rounded-full text-[12.5px] font-medium border cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                        style={{
                          borderColor: 'var(--oc-border-strong)',
                          color: 'var(--oc-text-muted)',
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submittingStart || !newStartArtboardId}
                        className="h-8 px-4 rounded-full text-[12.5px] font-semibold text-white disabled:opacity-40 cursor-pointer transition-opacity hover:opacity-90"
                        style={{ background: 'var(--oc-brand)' }}
                      >
                        Add flow
                      </button>
                    </div>
                  </form>
                </div>,
                document.body,
              )}

            {clustered.namedFlows.length === 0 ? (
              <p
                className="px-1.5 py-1 text-[11.5px] leading-relaxed"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {pageArtboards.length === 0
                  ? 'No screens on this page yet.'
                  : 'No wired flows on this page yet.'}
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {clustered.namedFlows.map((flow) => {
                  const isActiveFlow = flow.id === activeFlowId;
                  const isRenaming =
                    flow.flowStartId !== null && renamingFlowStartId === flow.flowStartId;

                  return (
                    <div
                      key={flow.id}
                      data-testid={`proto-flow-group-${flow.id}`}
                      data-active={isActiveFlow ? 'true' : 'false'}
                      className="flex flex-col gap-0.5"
                    >
                      {isRenaming && flow.flowStartId ? (
                        <div className="flex items-center gap-1 px-1.5 py-0.5">
                          <input
                            type="text"
                            autoFocus
                            data-testid={`proto-flow-rename-input-${flow.flowStartId}`}
                            aria-label="Rename flow"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => void handleCommitRename(flow.flowStartId!)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCommitRename(flow.flowStartId!);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setRenamingFlowStartId(null);
                              }
                            }}
                            className="flex-1 min-w-0 h-6 px-1.5 rounded text-[12px] border outline-none"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-brand)',
                              color: 'var(--oc-text)',
                            }}
                          />
                          <button
                            type="button"
                            aria-label="Save flow name"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => void handleCommitRename(flow.flowStartId!)}
                            className="w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer"
                            style={{ color: 'var(--oc-accent)' }}
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel rename"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setRenamingFlowStartId(null)}
                            className="w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer"
                            style={{ color: 'var(--oc-text-subtle)' }}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <div
                          className="group h-8 px-2 rounded-[8px] flex items-center justify-between gap-1 transition-colors hover:bg-[var(--oc-active)]"
                          style={{
                            background: isActiveFlow ? 'var(--oc-accent-soft)' : undefined,
                          }}
                        >
                          <button
                            type="button"
                            data-testid={`proto-flow-select-${flow.id}`}
                            data-active={isActiveFlow ? 'true' : 'false'}
                            onClick={() => onSelectFlow(flow)}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                          >
                            <Play
                              className="w-2.5 h-2.5 shrink-0"
                              fill="currentColor"
                              style={{
                                color:
                                  isActiveFlow || flow.isPinned
                                    ? 'var(--oc-accent)'
                                    : 'var(--oc-text-subtle)',
                              }}
                            />
                            <span
                              className="text-[12.5px] truncate"
                              style={{
                                color: isActiveFlow ? 'var(--oc-accent)' : 'var(--oc-text)',
                                fontWeight: isActiveFlow ? 600 : 500,
                              }}
                            >
                              {flow.name}
                            </span>
                          </button>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {!readOnly && flowStartsControl && (
                              <span className="inline-flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                {flow.flowStartId ? (
                                  <>
                                    <button
                                      type="button"
                                      data-testid={`proto-flow-rename-btn-${flow.flowStartId}`}
                                      aria-label={`Rename flow ${flow.name}`}
                                      title="Rename flow"
                                      onClick={() => handleBeginRename(flow)}
                                      className="w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                                      style={{ color: 'var(--oc-text-muted)' }}
                                    >
                                      <Pencil className="w-2.5 h-2.5" />
                                    </button>
                                    <button
                                      type="button"
                                      data-testid={`proto-flow-remove-btn-${flow.flowStartId}`}
                                      aria-label={`Remove flow ${flow.name}`}
                                      title="Remove flow start"
                                      onClick={() =>
                                        void flowStartsControl.onDeleteFlowStart(flow.flowStartId!)
                                      }
                                      className="w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                                      style={{ color: 'var(--oc-text-muted)' }}
                                    >
                                      <Trash2 className="w-2.5 h-2.5" />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    data-testid={`proto-flow-pin-btn-${flow.startArtboardId}`}
                                    aria-label={`Pin flow ${flow.name}`}
                                    title="Pin as named flow start"
                                    onClick={() =>
                                      void flowStartsControl.onCreateFlowStart(
                                        flow.startArtboardId,
                                        flow.name,
                                      )
                                    }
                                    className="w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                                    style={{ color: 'var(--oc-text-subtle)' }}
                                  >
                                    <Star className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </span>
                            )}
                            <span
                              className="oc-font-mono text-[11px] tabular-nums pl-1"
                              style={{
                                color: isActiveFlow ? 'var(--oc-accent)' : 'var(--oc-text-subtle)',
                              }}
                            >
                              {flow.screens.length}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-col gap-0.5 pl-4">
                        {flow.screens.map((a) => {
                          const isActive = currentArtboard?.id === a.id;
                          const isFlowStart = flow.startArtboardId === a.id;
                          const isFirstOccurrence = !seenScreenIds.has(a.id);
                          seenScreenIds.add(a.id);
                          return (
                            <button
                              key={`${flow.id}-${a.id}`}
                              type="button"
                              data-testid={
                                isFirstOccurrence
                                  ? `proto-drawer-screen-${a.id}`
                                  : `proto-flow-screen-${flow.id}-${a.id}`
                              }
                              data-screen-id={a.id}
                              data-active={isActive ? 'true' : 'false'}
                              onClick={() => onNavigateTo(a.id, 'fade', true)}
                              className="h-7 px-2 rounded-[7px] flex items-center justify-between gap-1.5 text-left text-[12px] cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                              style={{
                                background: isActive ? 'var(--oc-surface-2)' : undefined,
                                color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                                fontWeight: isActive ? 600 : 400,
                              }}
                            >
                              <span className="truncate">{a.title}</span>
                              {isFlowStart && flow.isPinned && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
                                  style={{
                                    background: 'var(--oc-accent-soft)',
                                    color: 'var(--oc-accent)',
                                  }}
                                >
                                  Start
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Unlinked Screens Section */}
          {clustered.unlinked.length > 0 && (
            <div
              data-testid="proto-unlinked-section"
              className="pt-2.5 flex flex-col gap-1"
              style={{ borderTop: '1px solid var(--oc-border)' }}
            >
              <div className="px-1.5 flex items-center justify-between">
                <span
                  className="text-[11.5px] font-semibold"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  Unlinked screens
                </span>
                <span
                  className="oc-font-mono text-[11px] tabular-nums"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  {clustered.unlinked.length}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                {clustered.unlinked.map((a) => {
                  const isActive = currentArtboard?.id === a.id;
                  const isFirstOccurrence = !seenScreenIds.has(a.id);
                  seenScreenIds.add(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      data-testid={
                        isFirstOccurrence
                          ? `proto-drawer-screen-${a.id}`
                          : `proto-unlinked-screen-${a.id}`
                      }
                      data-screen-id={a.id}
                      data-active={isActive ? 'true' : 'false'}
                      onClick={() => onNavigateTo(a.id, 'fade', true)}
                      className="h-7 px-2 rounded-[7px] flex items-center justify-between gap-1.5 text-left text-[12px] cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                      style={{
                        background: isActive ? 'var(--oc-surface-2)' : undefined,
                        color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                        fontWeight: isActive ? 600 : 400,
                      }}
                    >
                      <span className="truncate">{a.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Links from this screen (AC-8) */}
          {currentArtboard && (
            <div
              data-testid="proto-outgoing-links-section"
              className="pt-2.5 flex flex-col gap-1"
              style={{ borderTop: '1px solid var(--oc-border)' }}
            >
              <div className="px-1.5 flex items-center justify-between">
                <span
                  className="text-[11.5px] font-semibold"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  Links from this screen
                </span>
                <span
                  className="oc-font-mono text-[11px] tabular-nums"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  {outgoingFlows.length}
                </span>
              </div>

              {outgoingFlows.length === 0 ? (
                <div className="px-1.5 flex flex-col gap-1.5">
                  <p
                    className="text-[11.5px] leading-relaxed"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    No outgoing links on this screen.
                  </p>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => onWireFlows(currentArtboard.id)}
                      className="self-start text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1"
                      style={{ color: 'var(--oc-accent)' }}
                    >
                      <span>Wire elements in Flow (F)</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {outgoingFlows.map((f) => {
                    const targetTitle = artboardTitleById.get(f.toArtboardId) ?? 'Next';
                    const triggerLabel =
                      f.label.trim() ||
                      f.triggerSnippet?.trim() ||
                      (f.triggerSelector ? f.triggerSelector : 'Screen click');
                    const isStale =
                      f.triggerSelector !== null && selectorStatusByFlowId[f.id] === false;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        data-testid={`proto-outgoing-link-${f.id}`}
                        onClick={() => onNavigateTo(f.toArtboardId, f.transition, true)}
                        className="px-2 py-1.5 rounded-[8px] text-left flex flex-col gap-1 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                        style={{
                          background: isStale ? 'var(--oc-surface)' : undefined,
                          border: isStale ? '1px solid var(--oc-warning)' : '1px solid transparent',
                        }}
                      >
                        <div className="flex items-start gap-1.5 text-[12px] font-medium leading-snug">
                          {f.triggerSelector ? (
                            <MousePointerClick
                              className="w-3 h-3 mt-0.5 shrink-0"
                              style={{ color: 'var(--oc-accent)' }}
                            />
                          ) : (
                            <ArrowRight
                              className="w-3 h-3 mt-0.5 shrink-0"
                              style={{ color: 'var(--oc-accent)' }}
                            />
                          )}
                          <span className="min-w-0 break-words">
                            <span>"{triggerLabel}"</span>{' '}
                            <span style={{ color: 'var(--oc-text-muted)' }}>→ {targetTitle}</span>
                          </span>
                        </div>
                        {isStale && (
                          <span
                            data-testid={`proto-outgoing-stale-${f.id}`}
                            className="self-start inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium"
                            style={{
                              background: 'var(--oc-warning-bg)',
                              color: 'var(--oc-warning)',
                            }}
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            Missing trigger
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: Back / Restart (R) / Set Start */}
        <div
          className="px-3 py-2.5 border-t flex items-center justify-between gap-1.5 shrink-0"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="proto-back-btn"
              aria-label="Back"
              title="Back (Backspace / Alt+←)"
              disabled={historyLength === 0}
              onClick={onBack}
              className="w-7 h-7 rounded-full inline-flex items-center justify-center disabled:opacity-35 cursor-pointer transition-colors"
              style={{ background: 'var(--oc-orb)', color: 'var(--oc-text-muted)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="proto-restart-btn"
              aria-label="Restart"
              title="Restart prototype (R)"
              disabled={!currentArtboard}
              onClick={onRestart}
              className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer transition-colors"
              style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Restart (R)</span>
            </button>
          </div>
          {!readOnly && currentArtboard && (
            <button
              type="button"
              data-testid="proto-pin-start-btn"
              aria-label={isPinnedStart ? 'Clear Start Screen' : 'Set Start'}
              title={isPinnedStart ? 'Clear Start Screen' : 'Set current screen as Start Screen'}
              onClick={() => onTogglePrototypeStart(currentArtboard.id, !isPinnedStart)}
              className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              style={{
                background: isPinnedStart ? 'var(--oc-accent-soft)' : 'var(--oc-orb)',
                color: isPinnedStart ? 'var(--oc-accent)' : 'var(--oc-text)',
              }}
            >
              <Star className="w-3 h-3" fill={isPinnedStart ? 'currentColor' : 'none'} />
              <span>{isPinnedStart ? 'Start' : 'Set Start'}</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
