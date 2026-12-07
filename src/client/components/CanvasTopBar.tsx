import {
  Check,
  ChevronDown,
  ClipboardCopy,
  Download,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Redo2,
  Search,
  Sun,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { AgentActivitySnapshot, Board } from '../../shared/types.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import type { UiTheme } from '../lib/ui-prefs.js';

export interface CanvasTopBarProps {
  boards: Board[];
  activeBoard: Board | null;
  artboardCount: number;
  theme: UiTheme;
  sidebarCollapsed: boolean;
  canUndo: boolean;
  canRedo: boolean;
  rightDrawer: RightDrawerKind;
  workspaceMode: 'design' | 'prototype';
  copiedPrompt: boolean;
  agentActivity: AgentActivitySnapshot;
  onToggleSidebar: () => void;
  onToggleTheme: () => void;
  onChangeWorkspaceMode: (mode: 'design' | 'prototype') => void;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onUndo: () => void;
  onRedo: () => void;
  onOpenCommandPalette: () => void;
  onToggleConnectAgent: () => void;
  onCopyFeedbackPrompt: () => void;
  onExportHandoffZip: () => void;
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;

function formatRelativeAge(iso: string | null, nowMs: number): string | null {
  if (!iso) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - new Date(iso).getTime());
  if (diffMs > FIVE_MINUTES_MS) {
    return null;
  }
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) {
    return `${sec}s`;
  }
  return `${Math.floor(sec / 60)}m`;
}

export function CanvasTopBar({
  boards,
  activeBoard,
  artboardCount,
  theme,
  sidebarCollapsed,
  canUndo,
  canRedo,
  rightDrawer,
  workspaceMode,
  copiedPrompt,
  agentActivity,
  onToggleSidebar,
  onToggleTheme,
  onChangeWorkspaceMode,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onUndo,
  onRedo,
  onOpenCommandPalette,
  onToggleConnectAgent,
  onCopyFeedbackPrompt,
  onExportHandoffZip,
}: CanvasTopBarProps) {
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const [handoffMenuOpen, setHandoffMenuOpen] = useState(false);
  const [newBoardName, setNewBoardName] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const boardMenuRef = useRef<HTMLDivElement | null>(null);
  const handoffMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!boardMenuOpen && !handoffMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (
        boardMenuOpen &&
        boardMenuRef.current &&
        !boardMenuRef.current.contains(e.target as Node)
      ) {
        setBoardMenuOpen(false);
        setEditingBoardId(null);
      }
      if (
        handoffMenuOpen &&
        handoffMenuRef.current &&
        !handoffMenuRef.current.contains(e.target as Node)
      ) {
        setHandoffMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [boardMenuOpen, handoffMenuOpen]);

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newBoardName.trim();
    if (!trimmed || creatingBoard) {
      return;
    }
    setCreatingBoard(true);
    try {
      await onCreateBoard(trimmed);
      setNewBoardName('');
      setBoardMenuOpen(false);
    } finally {
      setCreatingBoard(false);
    }
  };

  const submitRename = async (boardId: string) => {
    const trimmed = editValue.trim();
    if (!trimmed) {
      setEditingBoardId(null);
      return;
    }
    await onRenameBoard(boardId, trimmed);
    setEditingBoardId(null);
  };

  const isRunning = agentActivity.status === 'running';
  const idleAge = !isRunning ? formatRelativeAge(agentActivity.lastActiveAt, nowMs) : null;
  const isRecentlyActive = isRunning || idleAge !== null;
  const agentLabel = isRecentlyActive
    ? (agentActivity.agentName ?? 'MCP Agent')
    : 'No agent active';
  const agentDetail = isRunning
    ? (agentActivity.toolName?.replace(/_/g, ' ') ?? 'working')
    : idleAge;

  return (
    <header
      data-testid="canvas-top-bar"
      className="h-11 px-3.5 grid grid-cols-[1fr_auto_1fr] items-center shrink-0 absolute top-0 left-0 right-0 z-30 select-none"
      style={{
        background: 'var(--oc-bg)',
        borderBottom: '1px solid var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      {/* Left: Sidebar toggle + Board Switcher + count */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={onToggleSidebar}
          className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>

        <div ref={boardMenuRef} className="relative min-w-0">
          <button
            type="button"
            data-testid="board-switcher-button"
            onClick={() => setBoardMenuOpen((v) => !v)}
            className="h-7 px-2 rounded-md inline-flex items-center gap-2 border cursor-pointer max-w-[260px] transition-colors"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            {/* Monochrome Open Frame (C-Aperture) glyph (zero orange dot) */}
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
              style={{ color: 'var(--oc-text)' }}
            >
              <path
                d="M11 4.25V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V9.75"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <h2
              data-testid="active-board-title"
              className="text-[12.5px] font-medium truncate tracking-[-0.01em]"
            >
              {activeBoard ? activeBoard.name : 'No board selected'}
            </h2>
            <ChevronDown className="w-3 h-3 shrink-0" style={{ color: 'var(--oc-text-muted)' }} />
          </button>

          {boardMenuOpen && (
            <div
              data-testid="board-switcher-menu"
              className="oc-glass-panel absolute left-0 top-9 w-72 rounded-xl p-2 z-50"
            >
              <form onSubmit={handleCreateBoard} className="flex items-center gap-1.5 mb-2">
                <input
                  type="text"
                  value={newBoardName}
                  onChange={(e) => setNewBoardName(e.target.value)}
                  placeholder="New board name..."
                  aria-label="New board name"
                  className="flex-1 h-7 rounded-md px-2 text-[12px] border focus:outline-none"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
                <button
                  type="submit"
                  disabled={creatingBoard || !newBoardName.trim()}
                  aria-label="Create board"
                  className="h-7 px-2 rounded-md inline-flex items-center justify-center text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                  style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="max-h-60 overflow-y-auto flex flex-col gap-0.5">
                {boards.map((board) => {
                  const isActive = activeBoard?.id === board.id;
                  const isEditing = editingBoardId === board.id;
                  return (
                    <div
                      key={board.id}
                      data-testid={`board-item-${board.id}`}
                      className="group flex items-center justify-between gap-1 rounded-md px-2 h-8"
                      style={{
                        background: isActive ? 'var(--oc-surface-2)' : 'transparent',
                      }}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-1 flex-1">
                          <input
                            type="text"
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                void submitRename(board.id);
                              } else if (e.key === 'Escape') {
                                setEditingBoardId(null);
                              }
                            }}
                            aria-label="Rename board input"
                            autoFocus
                            className="flex-1 h-6 rounded px-1.5 text-[12px] border focus:outline-none"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border-strong)',
                              color: 'var(--oc-text)',
                            }}
                          />
                          <button
                            type="button"
                            aria-label="Confirm rename board"
                            onClick={() => void submitRename(board.id)}
                            className="p-1 cursor-pointer"
                            style={{ color: 'var(--oc-success)' }}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel rename board"
                            onClick={() => setEditingBoardId(null)}
                            className="p-1 cursor-pointer"
                            style={{ color: 'var(--oc-text-muted)' }}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectBoard(board.id);
                              setBoardMenuOpen(false);
                            }}
                            className="flex-1 text-left text-[12px] truncate cursor-pointer"
                            style={{
                              color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                              fontWeight: isActive ? 500 : 400,
                            }}
                          >
                            {board.name}
                          </button>
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              aria-label={`Rename ${board.name}`}
                              onClick={() => {
                                setEditingBoardId(board.id);
                                setEditValue(board.name);
                              }}
                              className="p-1 rounded cursor-pointer"
                              style={{ color: 'var(--oc-text-muted)' }}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${board.name}`}
                              onClick={() => void onDeleteBoard(board.id)}
                              className="p-1 rounded cursor-pointer"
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
            </div>
          )}
        </div>

        {activeBoard && (
          <span
            className="text-[11px] shrink-0 hidden sm:inline"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            {artboardCount} {artboardCount === 1 ? 'artboard' : 'artboards'}
          </span>
        )}
      </div>

      {/* Center: Design | Prototype segmented switcher */}
      <div
        role="group"
        aria-label="Workspace mode"
        data-testid="workspace-mode-switcher"
        className="inline-flex items-center p-0.5 rounded-lg border shrink-0"
        style={{
          background: 'var(--oc-surface-2)',
          borderColor: 'var(--oc-border)',
        }}
      >
        <button
          type="button"
          data-testid="mode-design-btn"
          aria-pressed={workspaceMode === 'design'}
          onClick={() => onChangeWorkspaceMode('design')}
          className="h-6 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
          style={{
            background: workspaceMode === 'design' ? 'var(--oc-surface)' : 'transparent',
            color: workspaceMode === 'design' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
          }}
        >
          Design
        </button>
        <button
          type="button"
          data-testid="mode-prototype-btn"
          aria-pressed={workspaceMode === 'prototype'}
          disabled={artboardCount === 0}
          title={
            artboardCount === 0
              ? 'Add at least one screen to preview prototype'
              : 'Preview clickable prototype'
          }
          onClick={() => onChangeWorkspaceMode('prototype')}
          className="h-6 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          style={{
            background: workspaceMode === 'prototype' ? 'var(--oc-brand)' : 'transparent',
            color: workspaceMode === 'prototype' ? '#ffffff' : 'var(--oc-text-muted)',
          }}
        >
          Prototype
        </button>
      </div>

      {/* Right: Undo/Redo, Command Palette, Theme Toggle, Agent Status Readout, Primary Handoff CTA */}
      <div className="flex items-center justify-end gap-1.5 shrink-0">
        <button
          type="button"
          aria-label="Undo"
          title="Undo (⌘Z)"
          disabled={!canUndo}
          onClick={onUndo}
          className="w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer transition-colors hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Redo"
          title="Redo (⇧⌘Z)"
          disabled={!canRedo}
          onClick={onRedo}
          className="w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer transition-colors hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <Redo2 className="w-3.5 h-3.5" />
        </button>

        <span className="w-px h-3.5 mx-0.5" style={{ background: 'var(--oc-border)' }} />

        <button
          type="button"
          aria-label="Command Palette"
          title="Command Palette (⌘K)"
          onClick={onOpenCommandPalette}
          className="h-[26px] px-2 rounded-md inline-flex items-center gap-1 text-[10.5px] border cursor-pointer"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <Search className="w-3 h-3" />
          <span className="font-mono text-[10px]">⌘K</span>
        </button>

        <button
          type="button"
          data-testid="theme-toggle"
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          onClick={onToggleTheme}
          className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {theme === 'dark' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>

        {/* Hardware-inspired Live Agent Status Readout (zero glowing dots) */}
        <button
          type="button"
          data-testid="agent-status-pill"
          aria-label="Connect Agent"
          title={
            agentActivity.lastError
              ? `Agent error: ${agentActivity.lastError}`
              : 'Live MCP Agent Status — click to connect or inspect'
          }
          onClick={onToggleConnectAgent}
          className="h-[26px] px-2.5 rounded-md border inline-flex items-center gap-1.5 text-[11px] cursor-pointer"
          style={{
            background:
              rightDrawer === 'connect-agent' ? 'var(--oc-accent-soft)' : 'var(--oc-surface-2)',
            borderColor: agentActivity.lastError
              ? 'var(--oc-danger)'
              : rightDrawer === 'connect-agent'
                ? 'var(--oc-accent)'
                : 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <span className="oc-eq-bars" data-live={isRunning ? 'true' : 'false'} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span
            className="font-medium truncate max-w-[110px]"
            style={{ color: isRecentlyActive ? 'var(--oc-text)' : 'var(--oc-text-muted)' }}
          >
            {agentLabel}
          </span>
          {agentDetail && (
            <span
              className="text-[10px] truncate max-w-[90px]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              {agentDetail}
            </span>
          )}
          <span
            className="font-mono text-[9.5px] pl-1.5 tracking-[0.04em]"
            style={{
              color: 'var(--oc-text-subtle)',
              borderLeft: '1px solid var(--oc-border)',
            }}
          >
            MCP
          </span>
        </button>

        {/* Single Primary Handoff CTA */}
        {activeBoard && (
          <div ref={handoffMenuRef} className="relative">
            <div className="inline-flex items-center">
              <button
                type="button"
                data-testid="handoff-primary-cta"
                aria-label={copiedPrompt ? 'Copied!' : 'Copy Feedback Prompt'}
                onClick={onCopyFeedbackPrompt}
                className="h-7 rounded-l-md pl-2.5 pr-2 text-[12px] font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ background: 'var(--oc-brand)' }}
              >
                {copiedPrompt ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <ClipboardCopy className="w-3.5 h-3.5" />
                )}
                <span>{copiedPrompt ? 'Copied!' : 'Handoff'}</span>
              </button>
              <button
                type="button"
                aria-label="Handoff options"
                onClick={() => setHandoffMenuOpen((v) => !v)}
                className="h-7 rounded-r-md px-1.5 text-white inline-flex items-center justify-center cursor-pointer"
                style={{
                  background: 'var(--oc-brand)',
                  borderLeft: '1px solid rgba(255,255,255,0.2)',
                }}
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>

            {handoffMenuOpen && (
              <div
                data-testid="handoff-menu"
                className="oc-glass-panel absolute right-0 top-9 w-52 rounded-xl p-1.5 z-50 flex flex-col gap-0.5"
              >
                <button
                  type="button"
                  onClick={() => {
                    onCopyFeedbackPrompt();
                    setHandoffMenuOpen(false);
                  }}
                  className="h-8 px-2.5 rounded-md text-left text-[12px] inline-flex items-center gap-2 cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  <span>Copy Feedback Prompt</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onExportHandoffZip();
                    setHandoffMenuOpen(false);
                  }}
                  className="h-8 px-2.5 rounded-md text-left text-[12px] inline-flex items-center gap-2 cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Handoff (.zip)</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
