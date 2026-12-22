import { Check, ChevronRight, ClipboardCopy, Trash2 } from 'lucide-react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import type { Artboard } from '../../shared/types.js';
import type { SidebarPagesControl } from '../hooks/useBoardPages.js';
import type { CanvasSection } from '../lib/board-meta.js';

export interface SidebarSectionMenuState {
  sectionId: string;
  x: number;
  y: number;
}

export interface SidebarScreenMenuState {
  artboardId: string;
  x: number;
  y: number;
  showMoveSubmenu: boolean;
}

export interface SidebarItemMenusProps {
  sections: CanvasSection[];
  artboards: Artboard[];
  pagesControl?: SidebarPagesControl;
  isViewer: boolean;
  sectionMenu: SidebarSectionMenuState | null;
  sectionMenuRef: RefObject<HTMLDivElement | null>;
  onCloseSectionMenu: () => void;
  onOpenSectionHandoff?: (section: CanvasSection) => void;
  onDeleteSection?: (section: CanvasSection) => void;
  screenMenu: SidebarScreenMenuState | null;
  setScreenMenu: Dispatch<SetStateAction<SidebarScreenMenuState | null>>;
  screenMenuRef: RefObject<HTMLDivElement | null>;
  onStartRenameArtboard: (artboardId: string) => void;
}

export function SidebarItemMenus({
  sections,
  artboards,
  pagesControl,
  isViewer,
  sectionMenu,
  sectionMenuRef,
  onCloseSectionMenu,
  onOpenSectionHandoff,
  onDeleteSection,
  screenMenu,
  setScreenMenu,
  screenMenuRef,
  onStartRenameArtboard,
}: SidebarItemMenusProps) {
  if (typeof document === 'undefined') {
    return null;
  }

  const targetSec = sectionMenu
    ? (sections.find((s) => s.id === sectionMenu.sectionId) ?? null)
    : null;
  const targetArt = screenMenu
    ? (artboards.find((a) => a.id === screenMenu.artboardId) ?? null)
    : null;
  const allPages = pagesControl?.pages ?? [];
  const canMoveToPage = allPages.length > 1 && pagesControl != null;
  const submenuLeft =
    screenMenu && screenMenu.x + 192 + 168 > window.innerWidth
      ? screenMenu.x - 168
      : (screenMenu?.x ?? 0) + 192;

  return (
    <>
      {sectionMenu &&
        targetSec &&
        createPortal(
          <div
            ref={sectionMenuRef}
            role="menu"
            data-testid={`sidebar-section-menu-${targetSec.id}`}
            className="fixed z-[65] w-[184px] rounded-[11px] border p-1 flex flex-col gap-0.5 shadow-xl"
            style={{
              left: `${sectionMenu.x}px`,
              top: `${sectionMenu.y}px`,
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            {onOpenSectionHandoff && (
              <button
                type="button"
                role="menuitem"
                data-testid={`sidebar-handoff-section-${targetSec.id}`}
                onClick={() => {
                  onCloseSectionMenu();
                  onOpenSectionHandoff(targetSec);
                }}
                className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
              >
                <ClipboardCopy
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                />
                <span>Handoff section</span>
              </button>
            )}
            {onDeleteSection && !isViewer && (
              <>
                {onOpenSectionHandoff && (
                  <div className="my-1 mx-1.5 h-px" style={{ background: 'var(--oc-border)' }} />
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-delete-section-${targetSec.id}`}
                  onClick={() => {
                    onCloseSectionMenu();
                    onDeleteSection(targetSec);
                  }}
                  className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-danger)' }}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Ungroup section</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}

      {screenMenu &&
        targetArt &&
        createPortal(
          <div ref={screenMenuRef}>
            <div
              role="menu"
              data-testid={`sidebar-screen-menu-${targetArt.id}`}
              className="fixed z-[65] w-[188px] rounded-[11px] border p-1 flex flex-col gap-0.5 shadow-xl"
              style={{
                left: `${screenMenu.x}px`,
                top: `${screenMenu.y}px`,
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              <button
                type="button"
                role="menuitem"
                data-testid={`sidebar-screen-menu-rename-${targetArt.id}`}
                onClick={() => {
                  setScreenMenu(null);
                  onStartRenameArtboard(targetArt.id);
                }}
                onMouseEnter={() =>
                  setScreenMenu((curr) => (curr ? { ...curr, showMoveSubmenu: false } : null))
                }
                className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
              >
                <span>Rename screen</span>
              </button>

              {canMoveToPage && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-screen-menu-move-${targetArt.id}`}
                  aria-expanded={screenMenu.showMoveSubmenu}
                  onMouseEnter={() =>
                    setScreenMenu((curr) => (curr ? { ...curr, showMoveSubmenu: true } : null))
                  }
                  onClick={() =>
                    setScreenMenu((curr) => (curr ? { ...curr, showMoveSubmenu: true } : null))
                  }
                  className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                  style={{
                    background: screenMenu.showMoveSubmenu ? 'var(--oc-accent-soft)' : undefined,
                    color: screenMenu.showMoveSubmenu ? 'var(--oc-accent)' : 'var(--oc-text)',
                  }}
                >
                  <span>Move to page</span>
                  <ChevronRight className="w-3.5 h-3.5 opacity-75" />
                </button>
              )}
            </div>

            {canMoveToPage && screenMenu.showMoveSubmenu && (
              <div
                role="menu"
                data-testid={`sidebar-screen-move-submenu-${targetArt.id}`}
                className="fixed z-[66] w-[164px] rounded-[11px] border p-1 flex flex-col gap-0.5 shadow-xl"
                style={{
                  left: `${submenuLeft}px`,
                  top: `${screenMenu.y + 28}px`,
                  background: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                }}
              >
                {allPages.map((p) => {
                  const isCurrent = p.id === (targetArt.pageId ?? pagesControl.activePageId);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      data-testid={`sidebar-screen-move-option-${targetArt.id}-${p.id}`}
                      disabled={isCurrent}
                      onClick={() => {
                        setScreenMenu(null);
                        if (!isCurrent) {
                          void pagesControl.onMoveArtboardsToPage([targetArt.id], p.id);
                        }
                      }}
                      className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)] disabled:opacity-60 disabled:cursor-default"
                    >
                      <span className="truncate">{p.name}</span>
                      {isCurrent && (
                        <Check
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: 'var(--oc-accent)' }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
