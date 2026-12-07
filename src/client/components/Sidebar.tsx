import {
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Layers,
  Lock,
  MessageSquare,
  Monitor,
  Plus,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AgentActivitySnapshot, Artboard, Board, ViewportPreset } from '../../shared/types.js';
import type { CanvasSection } from '../lib/board-meta.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';

export interface SidebarProps {
  collapsed: boolean;
  activeBoard: Board | null;
  artboards: Artboard[];
  sections: CanvasSection[];
  selectedArtboardIds: string[];
  lockedIds: string[];
  openCommentCount: number;
  pendingBriefCount: number;
  designTokenCount: number;
  flowCount: number;
  rightDrawer: RightDrawerKind;
  agentActivity: AgentActivitySnapshot;
  onFocusArtboard: (artboard: Artboard) => void;
  onCreatePresetArtboard: (preset: ViewportPreset) => void;
  onToggleRightDrawer: (kind: Exclude<RightDrawerKind, null>) => void;
  onDeleteSection?: (section: CanvasSection) => void;
}

const NEW_ARTBOARD_PRESETS: ReadonlyArray<readonly [ViewportPreset, string]> = [
  ['desktop', 'Desktop (1280×800)'],
  ['tablet', 'Tablet (768×800)'],
  ['mobile', 'Mobile (390×800)'],
];

function PresetIcon({ preset }: { preset: ViewportPreset }) {
  if (preset === 'mobile') {
    return <Smartphone className="w-3 h-3 shrink-0" />;
  }
  if (preset === 'tablet') {
    return <Tablet className="w-3 h-3 shrink-0" />;
  }
  return <Monitor className="w-3 h-3 shrink-0" />;
}

function isInsideSection(artboard: Artboard, section: CanvasSection): boolean {
  const cx = artboard.x + artboard.width / 2;
  const cy = artboard.y + artboard.height / 2;
  return (
    cx >= section.x &&
    cx <= section.x + section.width &&
    cy >= section.y &&
    cy <= section.y + section.height
  );
}

export function Sidebar({
  collapsed,
  activeBoard,
  artboards,
  sections,
  selectedArtboardIds,
  lockedIds,
  openCommentCount,
  pendingBriefCount,
  designTokenCount,
  flowCount,
  rightDrawer,
  agentActivity,
  onFocusArtboard,
  onCreatePresetArtboard,
  onToggleRightDrawer,
  onDeleteSection,
}: SidebarProps) {
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!presetMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [presetMenuOpen]);

  if (collapsed) {
    return null;
  }

  const assignedIds = new Set<string>();
  const sectionGroups = sections.map((section) => {
    const items = artboards.filter((a) => {
      if (assignedIds.has(a.id)) {
        return false;
      }
      if (isInsideSection(a, section)) {
        assignedIds.add(a.id);
        return true;
      }
      return false;
    });
    return { section, items };
  });
  const ungrouped = artboards.filter((a) => !assignedIds.has(a.id));

  const renderArtboardRow = (artboard: Artboard) => {
    const isSelected = selectedArtboardIds.includes(artboard.id);
    const isDecided = activeBoard?.decidedArtboardId === artboard.id;
    const isLocked = lockedIds.includes(artboard.id);
    const isWorking =
      agentActivity.status === 'running' && agentActivity.artboardId === artboard.id;

    return (
      <button
        key={artboard.id}
        type="button"
        data-testid={`outline-artboard-${artboard.id}`}
        onClick={() => onFocusArtboard(artboard)}
        className="w-full h-[30px] px-2.5 rounded-md flex items-center justify-between gap-2 text-left text-[12px] cursor-pointer transition-colors"
        style={{
          background: isSelected ? 'var(--oc-surface-2)' : 'transparent',
          color: isSelected || isWorking ? 'var(--oc-text)' : 'var(--oc-text-muted)',
          fontWeight: isSelected ? 500 : 400,
        }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <PresetIcon preset={artboard.viewportPreset} />
          <span className="truncate">{artboard.title}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {isWorking ? (
            <span
              data-testid={`outline-working-${artboard.id}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-medium"
              style={{ background: 'rgba(232, 93, 4, 0.14)', color: 'var(--oc-brand)' }}
            >
              <span className="oc-eq-bars" data-live="true" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>working</span>
            </span>
          ) : (
            <>
              {isLocked && <Lock className="w-3 h-3" style={{ color: 'var(--oc-text-subtle)' }} />}
              {isDecided && (
                <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
              )}
            </>
          )}
        </span>
      </button>
    );
  };

  return (
    <aside
      data-testid="boards-sidebar"
      className="w-[240px] shrink-0 flex flex-col px-2.5 pt-2 pb-3 absolute top-11 bottom-0 left-0 z-20 select-none"
      style={{
        background: 'var(--oc-bg)',
        borderRight: '1px solid var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      {/* Screens & Sections Outline */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex items-center justify-between px-1.5 mb-2">
          <span
            className="text-[10px] font-semibold uppercase tracking-[0.07em]"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            Screens &amp; Sections
          </span>
          <div ref={menuRef} className="relative">
            <button
              type="button"
              aria-label="New Artboard"
              title="New Artboard"
              disabled={!activeBoard}
              onClick={() => setPresetMenuOpen((v) => !v)}
              className="w-6 h-6 rounded-md flex items-center justify-center disabled:opacity-40 cursor-pointer hover:bg-white/5"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {presetMenuOpen && (
              <div className="oc-glass-panel absolute left-0 top-7 w-48 rounded-xl p-1.5 z-50 flex flex-col gap-0.5">
                {NEW_ARTBOARD_PRESETS.map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      onCreatePresetArtboard(preset);
                      setPresetMenuOpen(false);
                    }}
                    className="h-7 px-2 rounded-md text-left text-[11.5px] flex items-center gap-2 cursor-pointer hover:bg-white/5"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <PresetIcon preset={preset} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div
          className="flex-1 overflow-y-auto flex flex-col gap-2 pr-0.5"
          style={{
            maskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
            WebkitMaskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
          }}
        >
          {artboards.length === 0 ? (
            <p
              className="px-2 py-3 text-[11.5px] leading-relaxed"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              No artboards yet. Complete setup or press{' '}
              <span className="font-mono" style={{ color: 'var(--oc-text-muted)' }}>
                A
              </span>{' '}
              to draw a frame.
            </p>
          ) : (
            <>
              {sectionGroups.map(({ section, items }) => {
                const isClosed = collapsedSections[section.id] === true;
                return (
                  <div key={section.id} className="flex flex-col gap-0.5">
                    <div className="group flex items-center justify-between gap-1 px-1.5 py-1">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedSections((prev) => ({ ...prev, [section.id]: !isClosed }))
                        }
                        className="flex-1 min-w-0 flex items-center justify-between text-[10.5px] font-semibold cursor-pointer"
                        style={{ color: 'var(--oc-text-subtle)' }}
                      >
                        <span className="flex items-center gap-1 truncate">
                          {isClosed ? (
                            <ChevronRight className="w-3 h-3 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate">{section.title}</span>
                        </span>
                        <span className="font-mono shrink-0">{items.length}</span>
                      </button>
                      {onDeleteSection && (
                        <button
                          type="button"
                          data-testid={`sidebar-delete-section-${section.id}`}
                          aria-label={`Delete section ${section.title}`}
                          title={`Delete section ${section.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSection(section);
                          }}
                          className="w-5 h-5 rounded flex items-center justify-center opacity-60 hover:opacity-100 cursor-pointer shrink-0 transition-opacity"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {!isClosed && items.map(renderArtboardRow)}
                  </div>
                );
              })}

              {ungrouped.length > 0 && (
                <div className="flex flex-col gap-0.5">
                  {sectionGroups.length > 0 && (
                    <div
                      className="px-1.5 py-1 text-[10.5px] font-semibold"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      Screens
                    </div>
                  )}
                  {ungrouped.map(renderArtboardRow)}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Footer Triggers (Single Home for Board Panels) */}
      <nav
        className="pt-2.5 mt-2 flex flex-col gap-0.5"
        style={{ borderTop: '1px solid var(--oc-border)' }}
      >
        <button
          type="button"
          data-testid="sidebar-design-system-btn"
          onClick={() => onToggleRightDrawer('design-system')}
          className="h-8 px-2 rounded-md flex items-center justify-between text-[12px] cursor-pointer transition-colors"
          style={{
            background: rightDrawer === 'design-system' ? 'var(--oc-surface-2)' : 'transparent',
            color: rightDrawer === 'design-system' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            fontWeight: rightDrawer === 'design-system' ? 500 : 400,
          }}
        >
          <span className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5" />
            <span>Design System</span>
          </span>
          <span className="font-mono text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
            {designTokenCount}
          </span>
        </button>

        <button
          type="button"
          data-testid="sidebar-briefs-btn"
          onClick={() => onToggleRightDrawer('briefs')}
          className="h-8 px-2 rounded-md flex items-center justify-between text-[12px] cursor-pointer transition-colors"
          style={{
            background: rightDrawer === 'briefs' ? 'var(--oc-surface-2)' : 'transparent',
            color: rightDrawer === 'briefs' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            fontWeight: rightDrawer === 'briefs' ? 500 : 400,
          }}
        >
          <span className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Briefs</span>
          </span>
          <span className="font-mono text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
            {pendingBriefCount}
          </span>
        </button>

        <button
          type="button"
          data-testid="sidebar-comments-btn"
          onClick={() => onToggleRightDrawer('comments')}
          className="h-8 px-2 rounded-md flex items-center justify-between text-[12px] cursor-pointer transition-colors"
          style={{
            background: rightDrawer === 'comments' ? 'var(--oc-surface-2)' : 'transparent',
            color: rightDrawer === 'comments' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            fontWeight: rightDrawer === 'comments' ? 500 : 400,
          }}
        >
          <span className="flex items-center gap-2">
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Comments</span>
          </span>
          <span
            className="font-mono text-[11px]"
            style={{
              color: rightDrawer === 'comments' ? 'var(--oc-text)' : 'var(--oc-text-subtle)',
            }}
          >
            {openCommentCount}
          </span>
        </button>

        <button
          type="button"
          data-testid="sidebar-flows-btn"
          onClick={() => onToggleRightDrawer('flows')}
          className="h-8 px-2 rounded-md flex items-center justify-between text-[12px] cursor-pointer transition-colors"
          style={{
            background: rightDrawer === 'flows' ? 'var(--oc-surface-2)' : 'transparent',
            color: rightDrawer === 'flows' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            fontWeight: rightDrawer === 'flows' ? 500 : 400,
          }}
        >
          <span className="flex items-center gap-2">
            <GitBranch className="w-3.5 h-3.5" />
            <span>Flows</span>
          </span>
          <span
            className="font-mono text-[11px]"
            style={{
              color: rightDrawer === 'flows' ? 'var(--oc-text)' : 'var(--oc-text-subtle)',
            }}
          >
            {flowCount}
          </span>
        </button>
      </nav>
    </aside>
  );
}
