import { FolderPlus, ImagePlus, Monitor, Plus, Smartphone, StickyNote, Tablet } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ViewportPreset } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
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
  onDrawSection?: () => void;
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
  onDrawSection,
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
  const presence = useAnimatedPresence(open, 140);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const updatePos = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const sidebarEl = btn.closest('aside');
    const anchorRight = sidebarEl ? sidebarEl.getBoundingClientRect().right : rect.right;
    const width = 228;
    const left = Math.min(anchorRight + 12, Math.max(12, window.innerWidth - width - 12));
    const top = Math.min(Math.max(12, rect.top - 10), Math.max(12, window.innerHeight - 310));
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
    presence.mounted && pos
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid="sidebar-add-menu"
            data-state={presence.state}
            data-origin="left"
            data-floating-menu={floatingMenuId}
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade fixed w-[228px] rounded-2xl p-1.5 z-[90] flex flex-col gap-0.5 select-none border"
            style={{
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <div
              className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              Add screen
            </div>
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-desktop"
              onClick={() => {
                setOpen(false);
                onCreatePresetArtboard('desktop');
              }}
              className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Monitor className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
                <span>Desktop</span>
              </span>
              <span
                className="oc-font-mono text-[10.5px] tabular-nums shrink-0"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                1280×800
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-tablet"
              onClick={() => {
                setOpen(false);
                onCreatePresetArtboard('tablet');
              }}
              className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Tablet className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
                <span>Tablet</span>
              </span>
              <span
                className="oc-font-mono text-[10.5px] tabular-nums shrink-0"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                768×1024
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="sidebar-add-mobile"
              onClick={() => {
                setOpen(false);
                onCreatePresetArtboard('mobile');
              }}
              className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Smartphone
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                />
                <span>Mobile</span>
              </span>
              <span
                className="oc-font-mono text-[10.5px] tabular-nums shrink-0"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                390×844
              </span>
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
              className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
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
                className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
              >
                <StickyNote className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
                <span>Add note</span>
              </button>
            )}
            {(onDrawSection || onAddSectionAtCenter) && (
              <button
                type="button"
                role="menuitem"
                data-testid={onDrawSection ? 'sidebar-draw-section' : 'sidebar-add-section'}
                onClick={() => {
                  setOpen(false);
                  if (onDrawSection) {
                    onDrawSection();
                  } else {
                    onAddSectionAtCenter?.();
                  }
                }}
                className="oc-tactile h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <FolderPlus className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
                  <span>{onDrawSection ? 'Draw section' : 'Add section'}</span>
                </span>
                {onDrawSection && (
                  <span
                    className="oc-font-mono text-[10.5px] tabular-nums shrink-0"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    S
                  </span>
                )}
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
        className="oc-tactile w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        style={
          open
            ? {
                background: 'var(--oc-brand)',
                color: '#ffffff',
                boxShadow: '0 2px 8px rgba(3, 105, 161, 0.32)',
              }
            : { color: 'var(--oc-text-muted)' }
        }
      >
        <Plus
          className="w-3.5 h-3.5 transition-transform duration-200"
          style={{ transform: open ? 'rotate(45deg)' : 'rotate(0deg)' }}
        />
      </button>
      {portal}
    </div>
  );
}
