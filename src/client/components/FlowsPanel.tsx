import {
  AlertTriangle,
  ArrowRight,
  Check,
  Crosshair,
  Flag,
  GitBranch,
  Navigation,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import type {
  Artboard,
  Board,
  BoardPage,
  Flow,
  FlowTransition,
  UpdateFlowInput,
} from '../../shared/types.js';
import type { BoardFlowStartsControl } from '../hooks/useBoardFlowStarts.js';
import { groupFlowsBySource } from '../lib/flow-geometry.js';

export interface FlowsPanelProps {
  board: Board;
  artboards: Artboard[];
  flows: Flow[];
  pages?: BoardPage[];
  flowSelectorStatusById: Record<string, boolean>;
  flowStartsControl?: BoardFlowStartsControl;
  readOnly?: boolean;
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
  onStartRePick: (flow: Flow) => void;
  onClose: () => void;
}

const TRANSITION_LABELS: Record<FlowTransition, string> = {
  instant: 'Instant',
  fade: 'Fade',
  'slide-left': 'Slide',
};

export function FlowsPanel({
  board,
  artboards,
  flows,
  pages = [],
  flowSelectorStatusById,
  flowStartsControl,
  readOnly = false,
  onTogglePrototypeStart,
  onCreateFlow,
  onUpdateFlow,
  onDeleteFlow,
  onJumpToFlow,
  onStartRePick,
  onClose,
}: FlowsPanelProps) {
  const [showNewForm, setShowNewForm] = useState(false);
  const [fromId, setFromId] = useState<string>(() => artboards[0]?.id ?? '');
  const [toId, setToId] = useState<string>(() => artboards[1]?.id ?? artboards[0]?.id ?? '');
  const [newLabel, setNewLabel] = useState('');
  const [newTransition, setNewTransition] = useState<FlowTransition>('fade');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editToId, setEditToId] = useState('');
  const [editTransition, setEditTransition] = useState<FlowTransition>('fade');

  const [showAddStartForm, setShowAddStartForm] = useState(false);
  const [newStartArtId, setNewStartArtId] = useState('');
  const [newStartName, setNewStartName] = useState('');
  const [creatingStart, setCreatingStart] = useState(false);
  const [editingStartId, setEditingStartId] = useState<string | null>(null);
  const [editStartName, setEditStartName] = useState('');

  const artboardById = useMemo(() => new Map(artboards.map((a) => [a.id, a])), [artboards]);
  const pageNameById = useMemo(() => new Map(pages.map((p) => [p.id, p.name])), [pages]);
  const grouped = useMemo(() => groupFlowsBySource(artboards, flows), [artboards, flows]);
  const flowStarts = flowStartsControl?.flowStarts ?? [];
  const pinnedArtboardIds = useMemo(
    () => new Set(flowStarts.map((fs) => fs.artboardId)),
    [flowStarts],
  );
  const unpinnedArtboards = useMemo(
    () => artboards.filter((a) => !pinnedArtboardIds.has(a.id)),
    [artboards, pinnedArtboardIds],
  );

  const handleOpenAddStartForm = () => {
    const firstUnpinned = unpinnedArtboards[0];
    if (!firstUnpinned) return;
    setNewStartArtId(firstUnpinned.id);
    setNewStartName(firstUnpinned.title);
    setShowAddStartForm((v) => !v);
  };

  const handleCreateStartSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!flowStartsControl || !newStartArtId || creatingStart) return;
    setCreatingStart(true);
    try {
      const created = await flowStartsControl.onCreateFlowStart(
        newStartArtId,
        newStartName.trim() || undefined,
      );
      if (created) {
        setShowAddStartForm(false);
        setNewStartName('');
      }
    } finally {
      setCreatingStart(false);
    }
  };

  const handleCommitRenameStart = async (flowStartId: string) => {
    const trimmed = editStartName.trim();
    setEditingStartId(null);
    if (!trimmed || !flowStartsControl) return;
    await flowStartsControl.onRenameFlowStart(flowStartId, trimmed);
  };

  const handleOpenNewForm = () => {
    const first = artboards[0]?.id ?? '';
    const second = artboards[1]?.id ?? first;
    setFromId(first);
    setToId(second);
    setNewLabel('');
    setNewTransition('fade');
    setFormError(null);
    setShowNewForm((v) => !v);
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) {
      return;
    }
    if (!fromId || !toId) {
      setFormError('Select both source and destination screens.');
      return;
    }
    if (fromId === toId) {
      setFormError('Source and destination screens must be different.');
      return;
    }
    if (
      flows.some(
        (f) => f.fromArtboardId === fromId && f.toArtboardId === toId && f.triggerSelector === null,
      )
    ) {
      setFormError('A screen-level flow between these screens already exists.');
      return;
    }
    const targetTitle = artboardById.get(toId)?.title ?? 'Next';
    setCreating(true);
    setFormError(null);
    try {
      await onCreateFlow({
        fromArtboardId: fromId,
        toArtboardId: toId,
        label: newLabel.trim() || targetTitle,
        transition: newTransition,
      });
      setShowNewForm(false);
      setNewLabel('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create flow.');
    } finally {
      setCreating(false);
    }
  };

  const beginEdit = (flow: Flow) => {
    setEditingFlowId(flow.id);
    setEditLabel(flow.label);
    setEditToId(flow.toArtboardId);
    setEditTransition(flow.transition);
  };

  const saveEdit = async (flow: Flow) => {
    await onUpdateFlow(flow.id, {
      label: editLabel.trim(),
      toArtboardId: editToId,
      transition: editTransition,
    });
    setEditingFlowId(null);
  };

  return (
    <aside
      data-testid="flows-panel"
      className="sm:w-[316px] shrink-0 flex flex-col fixed inset-x-0 bottom-0 w-full h-auto max-h-[75dvh] rounded-t-[24px] border-t z-40 shadow-[var(--oc-depth)] sm:relative sm:inset-auto sm:h-full sm:my-0 sm:mr-0 sm:max-h-none sm:rounded-none sm:border-t-0 sm:z-20 sm:shadow-none px-4 pt-3 pb-4 overflow-hidden"
      style={{
        background: 'var(--oc-surface)',
        borderColor: 'var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      <div
        className="h-9 flex items-center justify-between shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <div className="flex items-center gap-2">
          <GitBranch className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
          <h3 className="text-[13px] font-semibold">Flows</h3>
          <span
            className="font-mono text-[10.5px] tabular-nums"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {flows.length}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close flows"
          onClick={onClose}
          className="w-6 h-6 rounded flex items-center justify-center cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Start Screen selector + New Flow CTA */}
      <div
        className="py-3 flex flex-col gap-2.5 shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <label className="flex flex-col gap-1">
          <span
            className="text-[10px] font-semibold uppercase tracking-[0.07em]"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            Start Screen
          </span>
          <select
            data-testid="flows-start-screen-select"
            aria-label="Start Screen"
            value={board.prototypeStartArtboardId ?? ''}
            onChange={(e) => {
              const nextId = e.target.value;
              if (!nextId) {
                if (board.prototypeStartArtboardId) {
                  void onTogglePrototypeStart(board.prototypeStartArtboardId, false);
                }
              } else {
                void onTogglePrototypeStart(nextId, true);
              }
            }}
            className="h-8 px-2 rounded-md text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <option value="">Auto (first entry)</option>
            {artboards.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </label>

        {flowStartsControl && (
          <div data-testid="flows-panel-flow-starts" className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span
                className="text-[10px] font-semibold uppercase tracking-[0.07em]"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Flow Starting Points ({flowStarts.length})
              </span>
              {!readOnly && unpinnedArtboards.length > 0 && (
                <button
                  type="button"
                  data-testid="flows-panel-add-start-btn"
                  onClick={handleOpenAddStartForm}
                  className="h-6 px-1.5 rounded text-[10.5px] font-medium border inline-flex items-center gap-1 cursor-pointer"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text-muted)',
                  }}
                >
                  <Plus className="w-3 h-3" />
                  <span>Add</span>
                </button>
              )}
            </div>

            {showAddStartForm && !readOnly && (
              <form
                data-testid="flows-panel-add-start-form"
                onSubmit={handleCreateStartSubmit}
                className="p-2 rounded-lg border flex flex-col gap-1.5"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border-strong)',
                }}
              >
                <select
                  aria-label="Flow start screen"
                  value={newStartArtId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setNewStartArtId(nextId);
                    const art = artboardById.get(nextId);
                    if (art) setNewStartName(art.title);
                  }}
                  className="h-7 px-2 rounded text-[11px] border outline-none"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  {unpinnedArtboards.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Flow start name"
                  value={newStartName}
                  placeholder="Flow name"
                  onChange={(e) => setNewStartName(e.target.value)}
                  className="h-7 px-2 rounded text-[11px] border outline-none"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setShowAddStartForm(false)}
                    className="h-6 px-2 rounded text-[10.5px] border cursor-pointer"
                    style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingStart || !newStartArtId}
                    className="h-6 px-2 rounded text-[10.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                    style={{ background: 'var(--oc-brand)' }}
                  >
                    Add
                  </button>
                </div>
              </form>
            )}

            {flowStarts.length > 0 && (
              <div className="flex flex-col gap-1">
                {flowStarts.map((fs) => {
                  const art = artboardById.get(fs.artboardId);
                  const isEditingThis = editingStartId === fs.id;
                  return (
                    <div
                      key={fs.id}
                      data-testid={`flows-panel-start-${fs.id}`}
                      className="px-2 py-1.5 rounded-md border flex items-center justify-between gap-1.5"
                      style={{
                        background: 'var(--oc-bg)',
                        borderColor: 'var(--oc-border)',
                      }}
                    >
                      {isEditingThis ? (
                        <div className="flex-1 flex items-center gap-1 min-w-0">
                          <input
                            type="text"
                            autoFocus
                            data-testid={`flows-panel-start-rename-input-${fs.id}`}
                            aria-label="Rename flow starting point"
                            value={editStartName}
                            onChange={(e) => setEditStartName(e.target.value)}
                            onBlur={() => void handleCommitRenameStart(fs.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCommitRenameStart(fs.id);
                              } else if (e.key === 'Escape') {
                                setEditingStartId(null);
                              }
                            }}
                            className="flex-1 min-w-0 h-6 px-1.5 rounded text-[11px] border outline-none"
                            style={{
                              background: 'var(--oc-surface)',
                              borderColor: 'var(--oc-brand)',
                              color: 'var(--oc-text)',
                            }}
                          />
                          <button
                            type="button"
                            aria-label="Save flow starting point"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => void handleCommitRenameStart(fs.id)}
                            className="w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer"
                            style={{ color: 'var(--oc-accent)' }}
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0 flex items-center gap-1.5">
                            <Flag
                              className="w-3 h-3 shrink-0"
                              style={{ color: 'var(--oc-accent)' }}
                            />
                            <div className="min-w-0 flex flex-col">
                              <span className="text-[11.5px] font-medium truncate">{fs.name}</span>
                              <span
                                className="text-[10px] truncate"
                                style={{ color: 'var(--oc-text-subtle)' }}
                              >
                                {art?.title ?? 'Screen'}
                              </span>
                            </div>
                          </div>
                          {!readOnly && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                data-testid={`flows-panel-start-rename-${fs.id}`}
                                aria-label={`Rename ${fs.name}`}
                                onClick={() => {
                                  setEditingStartId(fs.id);
                                  setEditStartName(fs.name);
                                }}
                                className="w-6 h-6 rounded inline-flex items-center justify-center cursor-pointer hover:bg-white/5"
                                style={{ color: 'var(--oc-text-muted)' }}
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                data-testid={`flows-panel-start-remove-${fs.id}`}
                                aria-label={`Remove ${fs.name}`}
                                onClick={() => void flowStartsControl.onDeleteFlowStart(fs.id)}
                                className="w-6 h-6 rounded inline-flex items-center justify-center cursor-pointer hover:bg-white/5"
                                style={{ color: 'var(--oc-danger)' }}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          data-testid="flows-new-btn"
          disabled={artboards.length < 2}
          title={
            artboards.length < 2
              ? 'Add at least two screens to create a flow'
              : 'Create a new flow connection'
          }
          onClick={handleOpenNewForm}
          className="h-8 px-2.5 rounded-md text-[11.5px] font-medium border inline-flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          style={{
            background: showNewForm ? 'var(--oc-surface-2)' : 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
            color: 'var(--oc-text)',
          }}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Flow</span>
        </button>

        {showNewForm && (
          <form
            data-testid="flows-new-form"
            onSubmit={handleCreateSubmit}
            className="p-2.5 rounded-lg border flex flex-col gap-2"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                From
              </span>
              <select
                aria-label="From screen"
                value={fromId}
                onChange={(e) => {
                  setFromId(e.target.value);
                  setFormError(null);
                }}
                className="h-7 px-2 rounded text-[11.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                {artboards.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                To
              </span>
              <select
                aria-label="To screen"
                value={toId}
                onChange={(e) => {
                  setToId(e.target.value);
                  setFormError(null);
                }}
                className="h-7 px-2 rounded text-[11.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                {artboards.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                Label
              </span>
              <input
                type="text"
                aria-label="New flow label"
                value={newLabel}
                placeholder="e.g. Continue"
                onChange={(e) => setNewLabel(e.target.value)}
                className="h-7 px-2 rounded text-[11.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                Transition
              </span>
              <select
                aria-label="New flow transition"
                value={newTransition}
                onChange={(e) => setNewTransition(e.target.value as FlowTransition)}
                className="h-7 px-2 rounded text-[11.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                <option value="instant">Instant</option>
                <option value="fade">Fade</option>
                <option value="slide-left">Slide</option>
              </select>
            </label>

            {formError && (
              <p
                data-testid="flows-new-error"
                role="alert"
                className="text-[11px] rounded px-2 py-1 border"
                style={{
                  background: 'var(--oc-danger-bg)',
                  borderColor: 'var(--oc-danger)',
                  color: 'var(--oc-danger)',
                }}
              >
                {formError}
              </p>
            )}

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setShowNewForm(false)}
                className="h-7 px-2.5 rounded text-[11px] border cursor-pointer"
                style={{
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="flows-create-submit-btn"
                disabled={creating}
                className="h-7 px-2.5 rounded text-[11px] font-medium text-white disabled:opacity-40 cursor-pointer"
                style={{ background: 'var(--oc-brand)' }}
              >
                {creating ? 'Creating...' : 'Create Flow'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Grouped flows list */}
      <div className="pt-2.5 flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
        {grouped.length === 0 ? (
          <p
            className="text-[11.5px] py-2 leading-relaxed"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            No flows wired yet. Press <span className="font-mono">F</span> to drag a{' '}
            <span className="font-mono">+</span> port or click a button inside a screen, or click{' '}
            <span className="font-medium" style={{ color: 'var(--oc-text-muted)' }}>
              New Flow
            </span>{' '}
            above.
          </p>
        ) : (
          grouped.map(({ sourceArtboard, flows: sourceFlows }) => (
            <div key={sourceArtboard.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.06em] truncate"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  {sourceArtboard.title}
                </span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                  {sourceFlows.length}
                </span>
              </div>

              {sourceFlows.map((flow) => {
                const toArt = artboardById.get(flow.toArtboardId);
                const isCrossPage = Boolean(
                  sourceArtboard.pageId && toArt?.pageId && sourceArtboard.pageId !== toArt.pageId,
                );
                const targetPageName =
                  isCrossPage && toArt?.pageId ? (pageNameById.get(toArt.pageId) ?? null) : null;
                const isStale =
                  flow.triggerSelector !== null && flowSelectorStatusById[flow.id] === false;
                const isEditing = editingFlowId === flow.id;
                const targetOptions = artboards.filter((a) => a.id !== flow.fromArtboardId);

                return (
                  <div
                    key={flow.id}
                    data-testid={`flows-drawer-item-${flow.id}`}
                    className="p-2.5 rounded-lg border flex flex-col gap-1.5"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: isStale ? 'var(--oc-warning)' : 'var(--oc-border)',
                    }}
                  >
                    {isEditing ? (
                      <div className="flex flex-col gap-2">
                        <input
                          type="text"
                          aria-label="Edit flow label"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          className="h-7 px-2 rounded text-[11.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text)',
                          }}
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            aria-label="Edit flow destination"
                            value={editToId}
                            onChange={(e) => setEditToId(e.target.value)}
                            className="h-7 px-1.5 rounded text-[11px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text)',
                            }}
                          >
                            {targetOptions.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.title}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Edit flow transition"
                            value={editTransition}
                            onChange={(e) => setEditTransition(e.target.value as FlowTransition)}
                            className="h-7 px-1.5 rounded text-[11px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text)',
                            }}
                          >
                            <option value="instant">Instant</option>
                            <option value="fade">Fade</option>
                            <option value="slide-left">Slide</option>
                          </select>
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingFlowId(null)}
                            className="h-6 px-2 rounded text-[10.5px] border cursor-pointer"
                            style={{
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void saveEdit(flow)}
                            className="h-6 px-2 rounded text-[10.5px] font-medium text-white cursor-pointer"
                            style={{ background: 'var(--oc-brand)' }}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0 text-[12px] font-medium">
                            <ArrowRight
                              className="w-3 h-3 shrink-0"
                              style={{ color: 'var(--oc-accent)' }}
                            />
                            <span className="truncate">{toArt?.title ?? 'Unknown screen'}</span>
                            {targetPageName && (
                              <span
                                data-testid={`flow-cross-page-badge-${flow.id}`}
                                className="px-1.5 py-0.5 rounded text-[9.5px] font-semibold uppercase tracking-[0.04em] shrink-0 border"
                                style={{
                                  background: 'var(--oc-soft)',
                                  borderColor:
                                    'color-mix(in srgb, var(--oc-sky-blue) 28%, transparent)',
                                  color: 'var(--oc-accent)',
                                }}
                                title={`Cross-page link to ${targetPageName}`}
                              >
                                {targetPageName}
                              </span>
                            )}
                          </div>
                          <span
                            className="font-mono text-[10px] px-1.5 py-0.5 rounded shrink-0"
                            style={{
                              background: 'var(--oc-surface-2)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            {TRANSITION_LABELS[flow.transition]}
                          </span>
                        </div>

                        {flow.label && (
                          <div
                            className="text-[11px] truncate"
                            style={{ color: 'var(--oc-text-muted)' }}
                          >
                            {flow.label}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className="text-[10px] font-mono truncate"
                            style={{ color: 'var(--oc-text-subtle)' }}
                          >
                            {flow.triggerSelector ? flow.triggerSelector : 'Screen-level link'}
                          </span>
                          {isStale && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-semibold uppercase shrink-0"
                              style={{
                                background: 'var(--oc-warning-bg)',
                                color: 'var(--oc-warning)',
                              }}
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                              MISSING TRIGGER
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-1 pt-0.5">
                          <button
                            type="button"
                            aria-label="Jump to flow"
                            title="Jump to flow"
                            onClick={() => onJumpToFlow(flow)}
                            className="h-6 px-1.5 rounded text-[10.5px] border inline-flex items-center gap-1 cursor-pointer hover:bg-white/5"
                            style={{
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            <Navigation className="w-2.5 h-2.5" />
                            <span>Jump</span>
                          </button>
                          <button
                            type="button"
                            aria-label="Edit flow"
                            title="Edit flow"
                            onClick={() => beginEdit(flow)}
                            className="h-6 px-1.5 rounded text-[10.5px] border inline-flex items-center gap-1 cursor-pointer hover:bg-white/5"
                            style={{
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            <Pencil className="w-2.5 h-2.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            aria-label="Re-pick trigger"
                            title="Re-pick trigger"
                            onClick={() => onStartRePick(flow)}
                            className="h-6 px-1.5 rounded text-[10.5px] border inline-flex items-center gap-1 cursor-pointer hover:bg-white/5"
                            style={{
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            <Crosshair className="w-2.5 h-2.5" />
                            <span>Re-pick</span>
                          </button>
                          <button
                            type="button"
                            aria-label="Delete flow"
                            title="Delete flow"
                            onClick={() => void onDeleteFlow(flow.id)}
                            className="h-6 px-1.5 rounded text-[10.5px] cursor-pointer hover:bg-white/5"
                            style={{ color: 'var(--oc-danger)' }}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
