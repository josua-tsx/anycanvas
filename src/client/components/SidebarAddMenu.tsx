import { FolderPlus, ImagePlus, Monitor, Plus, Smartphone, StickyNote, Tablet } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ViewportPreset } from '../../shared/types.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';

export interface SidebarAddMenuProps {
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
  onCreatePresetArtboard: (preset: ViewportPreset) => void;
  onTriggerUploadImage: () => void;
  onAddNoteAtCenter?: () => void;
  onAddSectionAtCenter?: () => void;
}

export function SidebarAddMenu({
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'sidebar-add',
  onCreatePresetArtboard,
  onTriggerUploadImage,
  onAddNoteAtCenter,
  onAddSectionAtCenter,
}: SidebarAddMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (onOpenChange) {
      onOpenChange(resolved);
    } else {
      setInternalOpen(resolved);
    }
  };
  const isControlled = controlledOpen !== undefined;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const updatePos = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const width = 204;
    const left = Math.min(rect.right + 8, Math.max(12, window.innerWidth - width - 12));
    const top = Math.min(Math.max(12, rect.top - 4), Math.max(12, window.innerHeight - 280));
    setPos({ left: Math.round(left), top: Math.round(top) });
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    updatePos();
    window.addEventListener('resize', updatePos);
    if (isControlled) {
      return () => window.removeEventListener('resize', updatePos);
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setInternalOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, isControlled, updatePos]);

  const portal =
    open && pos
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid="sidebar-add-menu"
            data-floating-menu={floatingMenuId}
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-pop-in fixed w-[204px] rounded-2xl p-1.5 z-[90] flex flex-col gap-0.5 select-none border"
            style={{
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-desktop"
              onClick={() => {
                setOpen(false);
                onCreatePresetArtboard('desktop');
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <Monitor className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
              <span>Desktop screen</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-tablet"
              onClick={() => {
                setOpen(false);
                onCreatePresetArtboard('tablet');
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <Tablet className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
              <span>Tablet screen</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-mobile"
              onClick={() => {
                setOpen(false);
                onCreatePresetArtboard('mobile');
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <Smartphone className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
              <span>Mobile screen</span>
            </button>
            <div className="my-1 border-t" style={{ borderColor: 'var(--oc-border)' }} />
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-upload"
              onClick={() => {
                setOpen(false);
                onTriggerUploadImage();
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <ImagePlus className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
              <span>Upload image</span>
            </button>
            {onAddNoteAtCenter && (
              <button
                type="button"
                role="menuitem"
                data-testid="sidebar-add-note"
                onClick={() => {
                  setOpen(false);
                  onAddNoteAtCenter();
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
              >
                <StickyNote className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
                <span>Add note</span>
              </button>
            )}
            {onAddSectionAtCenter && (
              <button
                type="button"
                role="menuitem"
                data-testid="sidebar-add-section"
                onClick={() => {
                  setOpen(false);
                  onAddSectionAtCenter();
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
              >
                <FolderPlus className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
                <span>Add section</span>
              </button>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div data-floating-menu={floatingMenuId} className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="sidebar-add-btn"
        aria-label="Add screen"
        aria-expanded={open}
        title="Add screen"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className="w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
        style={{ color: 'var(--oc-text-muted)' }}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
      {portal}
    </div>
  );
}
