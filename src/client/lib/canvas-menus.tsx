import {
  ArrowRightLeft,
  Clipboard,
  ClipboardCopy,
  Copy,
  CopyPlus,
  Download,
  FolderPlus,
  History,
  Image as ImageIcon,
  Keyboard,
  Link2,
  Lock,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Scan,
  Scissors,
  SquarePlus,
  Trash2,
  Type,
  Ungroup,
  Unlock,
} from 'lucide-react';
import type { Artboard, Board, BoardPage, ViewportPreset } from '../../shared/types.js';
import type { CommandPaletteAction } from '../components/CommandPalette.js';
import type { ContextMenuEntry } from '../components/ContextMenu.js';
import type { CanvasSection } from './board-meta.js';

export type RightDrawerKind = 'comments' | 'flows' | 'artboard-inspect' | 'connect-agent' | null;

export type ActiveFloatingMenu =
  | 'none'
  | 'radial-add'
  | 'dock-zoom'
  | 'utility-help'
  | 'screen-actions'
  | 'topbar-share'
  | 'topbar-handoff'
  | 'topbar-more'
  | 'topbar-account'
  | 'topbar-signin'
  | 'sidebar-guest'
  | 'sidebar-workspace'
  | 'sidebar-board'
  | 'sidebar-add';

export function slugFileBase(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'artboard'
  );
}

export interface ArtboardContextMenuParams {
  artboard: Artboard;
  targets: Artboard[];
  targetIds: string[];
  allLocked: boolean;
  isAnimating: boolean;
  isPrototypeStart?: boolean;
  canPaste: boolean;
  onOpenSingleView: (artboardId: string) => void;
  onTogglePrototypeStart?: (artboardId: string, nextStart: boolean) => void;
  onToggleAnimations: (targetIds: string[]) => void;
  onCut: (targets: Artboard[]) => void;
  onCopy: (targets: Artboard[]) => void;
  onPaste: () => void;
  onDuplicate: (targets: Artboard[]) => void;
  onToggleLock: (targetIds: string[]) => void;
  onDownloadPng: (artboard: Artboard) => void;
  onCopyPng: (artboard: Artboard) => void;
  onCopyAgentPrompt: (targetIds: string[]) => void;
  onOpenHistory: (artboardId: string) => void;
  onDelete: (targets: Artboard[]) => void;
  otherPages?: BoardPage[];
  onMoveToPage?: (targetIds: string[], targetPageId: string) => void;
  sharedSection?: CanvasSection | null;
  onGroupSection?: (targets: Artboard[]) => void;
  onUngroupSection?: (section: CanvasSection) => void;
}

export function buildArtboardContextMenuEntries(
  params: ArtboardContextMenuParams,
): ContextMenuEntry[] {
  const {
    artboard,
    targets,
    targetIds,
    allLocked,
    isAnimating,
    isPrototypeStart = false,
    canPaste,
    onOpenSingleView,
    onTogglePrototypeStart,
    onToggleAnimations,
    onCut,
    onCopy,
    onPaste,
    onDuplicate,
    onToggleLock,
    onDownloadPng,
    onCopyPng,
    onCopyAgentPrompt,
    onOpenHistory,
    onDelete,
    otherPages = [],
    onMoveToPage,
    sharedSection = null,
    onGroupSection,
    onUngroupSection,
  } = params;

  return [
    {
      id: 'ctx-single',
      label: 'Open Single View',
      icon: <Maximize2 className="w-3.5 h-3.5" />,
      onSelect: () => onOpenSingleView(artboard.id),
    },
    ...(onTogglePrototypeStart
      ? [
          {
            id: 'ctx-proto-start',
            label: isPrototypeStart ? 'Clear Start Screen' : 'Set as Start Screen',
            icon: <Play className="w-3.5 h-3.5" />,
            onSelect: () => onTogglePrototypeStart(artboard.id, !isPrototypeStart),
          } satisfies ContextMenuEntry,
        ]
      : []),
    {
      id: 'ctx-anim',
      label: isAnimating ? 'Pause animations' : 'Play animations',
      icon: isAnimating ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />,
      onSelect: () => onToggleAnimations(targetIds),
    },
    { type: 'separator', id: 'ctx-sep-1' },
    {
      id: 'ctx-cut',
      label: 'Cut',
      shortcut: '⌘X',
      icon: <Scissors className="w-3.5 h-3.5" />,
      disabled: allLocked,
      onSelect: () => onCut(targets),
    },
    {
      id: 'ctx-copy',
      label: 'Copy',
      shortcut: '⌘C',
      icon: <Copy className="w-3.5 h-3.5" />,
      onSelect: () => onCopy(targets),
    },
    {
      id: 'ctx-paste',
      label: 'Paste',
      shortcut: '⌘V',
      icon: <Clipboard className="w-3.5 h-3.5" />,
      disabled: !canPaste,
      onSelect: onPaste,
    },
    {
      id: 'ctx-dup',
      label: 'Duplicate',
      shortcut: '⌘D',
      icon: <CopyPlus className="w-3.5 h-3.5" />,
      onSelect: () => onDuplicate(targets),
    },
    {
      id: 'ctx-lock',
      label: allLocked ? 'Unlock' : 'Lock',
      shortcut: '⌘L',
      icon: allLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />,
      onSelect: () => onToggleLock(targetIds),
    },
    ...(targets.length >= 2 && (onGroupSection || (sharedSection && onUngroupSection))
      ? [
          {
            id: 'ctx-group-section',
            label: sharedSection ? 'Ungroup' : 'Group in Section',
            icon: sharedSection ? (
              <Ungroup className="w-3.5 h-3.5" />
            ) : (
              <FolderPlus className="w-3.5 h-3.5" />
            ),
            onSelect: () => {
              if (sharedSection && onUngroupSection) {
                onUngroupSection(sharedSection);
              } else {
                onGroupSection?.(targets);
              }
            },
          } satisfies ContextMenuEntry,
        ]
      : []),
    ...(onMoveToPage && otherPages.length > 0
      ? [
          { type: 'separator', id: 'ctx-sep-move-page' } satisfies ContextMenuEntry,
          ...otherPages.map(
            (page) =>
              ({
                id: `ctx-move-page-${page.id}`,
                label: `Move to page: ${page.name}`,
                icon: <ArrowRightLeft className="w-3.5 h-3.5" />,
                onSelect: () => onMoveToPage(targetIds, page.id),
              }) satisfies ContextMenuEntry,
          ),
        ]
      : []),
    { type: 'separator', id: 'ctx-sep-2' },
    {
      id: 'ctx-html',
      label: 'Download HTML',
      icon: <Download className="w-3.5 h-3.5" />,
      onSelect: () => {
        const a = document.createElement('a');
        a.href = `/api/artboards/${encodeURIComponent(artboard.id)}/export.html`;
        a.download = `${slugFileBase(artboard.title)}.html`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      },
    },
    {
      id: 'ctx-png',
      label: 'Download PNG',
      icon: <ImageIcon className="w-3.5 h-3.5" />,
      onSelect: () => onDownloadPng(artboard),
    },
    {
      id: 'ctx-copy-png',
      label: 'Copy PNG',
      icon: <ClipboardCopy className="w-3.5 h-3.5" />,
      onSelect: () => onCopyPng(artboard),
    },
    {
      id: 'ctx-prompt',
      label: 'Copy agent prompt',
      icon: <ClipboardCopy className="w-3.5 h-3.5" />,
      onSelect: () => onCopyAgentPrompt(targetIds),
    },
    {
      id: 'ctx-history',
      label: 'Version history',
      icon: <History className="w-3.5 h-3.5" />,
      onSelect: () => onOpenHistory(artboard.id),
    },
    { type: 'separator', id: 'ctx-sep-3' },
    {
      id: 'ctx-delete',
      label: 'Delete',
      shortcut: '⌫',
      icon: <Trash2 className="w-3.5 h-3.5" />,
      danger: true,
      disabled: allLocked,
      onSelect: () => onDelete(targets),
    },
  ];
}

export interface CanvasContextMenuParams {
  worldX: number;
  worldY: number;
  canPaste: boolean;
  hasArtboards: boolean;
  onCreateBlankArtboardAt: (x: number, y: number) => void;
  onAddTextNoteAt: (x: number, y: number) => void;
  onPaste: () => void;
  onCopyBoardLink: () => void;
  onFitArtboards: () => void;
  onResetZoom: () => void;
  onOpenShortcuts: () => void;
  selectedCount?: number;
  sharedSection?: CanvasSection | null;
  onGroupSelectedInSection?: () => void;
  onUngroupSection?: (section: CanvasSection) => void;
}

export function buildCanvasContextMenuEntries(params: CanvasContextMenuParams): ContextMenuEntry[] {
  const {
    worldX,
    worldY,
    canPaste,
    hasArtboards,
    onCreateBlankArtboardAt,
    onAddTextNoteAt,
    onPaste,
    onCopyBoardLink,
    onFitArtboards,
    onResetZoom,
    onOpenShortcuts,
    selectedCount = 0,
    sharedSection = null,
    onGroupSelectedInSection,
    onUngroupSection,
  } = params;

  return [
    ...(selectedCount >= 2 && (onGroupSelectedInSection || (sharedSection && onUngroupSection))
      ? [
          {
            id: 'canvas-group-section',
            label: sharedSection ? 'Ungroup' : 'Group in Section',
            icon: sharedSection ? (
              <Ungroup className="w-3.5 h-3.5" />
            ) : (
              <FolderPlus className="w-3.5 h-3.5" />
            ),
            onSelect: () => {
              if (sharedSection && onUngroupSection) {
                onUngroupSection(sharedSection);
              } else {
                onGroupSelectedInSection?.();
              }
            },
          } satisfies ContextMenuEntry,
          { type: 'separator', id: 'canvas-sep-group' } satisfies ContextMenuEntry,
        ]
      : []),
    {
      id: 'canvas-new-artboard',
      label: 'New blank artboard here',
      shortcut: 'A',
      icon: <SquarePlus className="w-3.5 h-3.5" />,
      onSelect: () => onCreateBlankArtboardAt(worldX, worldY),
    },
    {
      id: 'canvas-new-text',
      label: 'Add text label here',
      shortcut: 'T',
      icon: <Type className="w-3.5 h-3.5" />,
      onSelect: () => onAddTextNoteAt(worldX, worldY),
    },
    {
      id: 'canvas-paste',
      label: 'Paste',
      shortcut: '⌘V',
      icon: <Clipboard className="w-3.5 h-3.5" />,
      disabled: !canPaste,
      onSelect: onPaste,
    },
    { type: 'separator', id: 'canvas-sep-1' },
    {
      id: 'canvas-link',
      label: 'Copy link to board',
      shortcut: '⌥⌘L',
      icon: <Link2 className="w-3.5 h-3.5" />,
      onSelect: onCopyBoardLink,
    },
    {
      id: 'canvas-fit',
      label: 'Fit artboards',
      shortcut: '⇧1',
      icon: <Scan className="w-3.5 h-3.5" />,
      disabled: !hasArtboards,
      onSelect: onFitArtboards,
    },
    {
      id: 'canvas-reset-zoom',
      label: 'Reset zoom (100%)',
      shortcut: '⌘0',
      icon: <RotateCcw className="w-3.5 h-3.5" />,
      onSelect: onResetZoom,
    },
    { type: 'separator', id: 'canvas-sep-2' },
    {
      id: 'canvas-shortcuts',
      label: 'Keyboard shortcuts',
      shortcut: '?',
      icon: <Keyboard className="w-3.5 h-3.5" />,
      onSelect: onOpenShortcuts,
    },
  ];
}

export interface CommandPaletteActionsParams {
  artboards: Artboard[];
  boards: Board[];
  onSelectAndFitArtboard: (artboard: Artboard) => void;
  onSelectBoard: (boardId: string) => void;
  onFitAll: () => void;
  onResetZoom: () => void;
  onCreatePreset: (preset: ViewportPreset) => void;
  onOpenDrawer: (drawer: Exclude<RightDrawerKind, null>) => void;
  onOpenDesignSystem?: () => void;
  onToggleFlowArrows?: () => void;
  onOpenShortcuts: () => void;
}

export function buildCommandPaletteActions(
  params: CommandPaletteActionsParams,
): CommandPaletteAction[] {
  const {
    artboards,
    boards,
    onSelectAndFitArtboard,
    onSelectBoard,
    onFitAll,
    onResetZoom,
    onCreatePreset,
    onOpenDrawer,
    onOpenDesignSystem,
    onToggleFlowArrows,
    onOpenShortcuts,
  } = params;

  const list: CommandPaletteAction[] = [];

  for (const a of artboards) {
    list.push({
      id: `art-${a.id}`,
      group: 'Jump to screen',
      label: a.title,
      hint: `${a.width}×${a.height}`,
      onRun: () => onSelectAndFitArtboard(a),
    });
  }

  for (const b of boards) {
    list.push({
      id: `board-${b.id}`,
      group: 'Switch board',
      label: b.name,
      onRun: () => onSelectBoard(b.id),
    });
  }

  list.push(
    {
      id: 'act-fit',
      group: 'View',
      label: 'Fit all artboards',
      shortcut: '⇧1',
      onRun: onFitAll,
    },
    {
      id: 'act-reset',
      group: 'View',
      label: 'Reset zoom (100%)',
      shortcut: '⌘0',
      onRun: onResetZoom,
    },
    ...(onToggleFlowArrows
      ? [
          {
            id: 'act-toggle-flows',
            group: 'View',
            label: 'Toggle Flow Arrows',
            onRun: onToggleFlowArrows,
          } satisfies CommandPaletteAction,
        ]
      : []),
    {
      id: 'act-new-desktop',
      group: 'Create',
      label: 'New blank Desktop artboard',
      shortcut: 'A',
      onRun: () => onCreatePreset('desktop'),
    },
    {
      id: 'act-new-mobile',
      group: 'Create',
      label: 'New blank Mobile artboard',
      onRun: () => onCreatePreset('mobile'),
    },
    {
      id: 'act-comments',
      group: 'Panels',
      label: 'Open All Comments',
      onRun: () => onOpenDrawer('comments'),
    },
    {
      id: 'act-flows',
      group: 'Panels',
      label: 'Open Flows',
      onRun: () => onOpenDrawer('flows'),
    },
    {
      id: 'act-tweaks',
      group: 'Panels',
      label: 'Open Tweaks Panel',
      onRun: () => onOpenDrawer('artboard-inspect'),
    },
    ...(onOpenDesignSystem
      ? [
          {
            id: 'act-design-system',
            group: 'Panels',
            label: 'Open Design System',
            onRun: onOpenDesignSystem,
          } satisfies CommandPaletteAction,
        ]
      : []),
    {
      id: 'act-connect',
      group: 'Panels',
      label: 'Connect Agent (MCP)',
      onRun: () => onOpenDrawer('connect-agent'),
    },
    {
      id: 'act-shortcuts',
      group: 'Help',
      label: 'Keyboard shortcuts',
      shortcut: '?',
      onRun: onOpenShortcuts,
    },
  );

  return list;
}
