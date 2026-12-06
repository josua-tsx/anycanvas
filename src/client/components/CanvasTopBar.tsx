import { Check, ClipboardCopy, Keyboard, Plug, Redo2, Search, Undo2 } from 'lucide-react';
import type { Board } from '../../shared/types.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';

export interface CanvasTopBarProps {
  activeBoard: Board | null;
  artboardCount: number;
  hostLabel: string;
  canUndo: boolean;
  canRedo: boolean;
  rightDrawer: RightDrawerKind;
  copiedPrompt: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenCommandPalette: () => void;
  onOpenShortcuts: () => void;
  onToggleConnectAgent: () => void;
  onCopyFeedbackPrompt: () => void;
}

export function CanvasTopBar({
  activeBoard,
  artboardCount,
  hostLabel,
  canUndo,
  canRedo,
  rightDrawer,
  copiedPrompt,
  onUndo,
  onRedo,
  onOpenCommandPalette,
  onOpenShortcuts,
  onToggleConnectAgent,
  onCopyFeedbackPrompt,
}: CanvasTopBarProps) {
  return (
    <header
      className="h-10 px-3 flex items-center justify-between shrink-0 gap-2"
      style={{ borderBottom: '1px solid var(--oc-hair)' }}
    >
      <div className="flex items-center gap-2 min-w-0 text-[13px]">
        <h2 data-testid="active-board-title" className="font-medium truncate">
          {activeBoard ? activeBoard.name : 'No board selected'}
        </h2>
        {activeBoard && (
          <span className="text-[12px] shrink-0" style={{ color: 'var(--oc-mute)' }}>
            {artboardCount} {artboardCount === 1 ? 'artboard' : 'artboards'}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="text-[11px] font-mono mr-1" style={{ color: 'var(--oc-mute)' }}>
          {hostLabel}
        </span>
        <button
          type="button"
          aria-label="Undo"
          title="Undo (⌘Z)"
          disabled={!canUndo}
          onClick={onUndo}
          className="w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-dock-mute)' }}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Redo"
          title="Redo (⇧⌘Z)"
          disabled={!canRedo}
          onClick={onRedo}
          className="w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-dock-mute)' }}
        >
          <Redo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Command Palette"
          title="Command Palette (⌘K)"
          onClick={onOpenCommandPalette}
          className="h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] border cursor-pointer hover:bg-white/5"
          style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
        >
          <Search className="w-3 h-3" />
          <span className="font-mono text-[10px]">⌘K</span>
        </button>
        <button
          type="button"
          aria-label="Keyboard Shortcuts"
          title="Keyboard Shortcuts (?)"
          onClick={onOpenShortcuts}
          className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-mute)' }}
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Connect Agent"
          onClick={onToggleConnectAgent}
          className="w-8 h-8 rounded-md flex items-center justify-center cursor-pointer"
          style={{
            color: rightDrawer === 'connect-agent' ? 'var(--oc-brand)' : 'var(--oc-mute)',
          }}
        >
          <Plug className="w-4 h-4" />
        </button>
        {activeBoard && (
          <button
            type="button"
            aria-label={copiedPrompt ? 'Copied!' : 'Copy Feedback Prompt'}
            onClick={onCopyFeedbackPrompt}
            className="inline-flex items-center gap-1.5 h-8 rounded-md px-2.5 text-[12px] font-medium text-white cursor-pointer"
            style={{ background: 'var(--oc-brand)' }}
          >
            {copiedPrompt ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <ClipboardCopy className="w-3.5 h-3.5" />
            )}
            {copiedPrompt ? 'Copied!' : 'Copy feedback'}
          </button>
        )}
      </div>
    </header>
  );
}
