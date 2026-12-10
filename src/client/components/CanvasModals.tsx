import type {
  Artboard,
  Board,
  BoardFont,
  PromotedSystemPreview,
  ViewportPreset,
} from '../../shared/types.js';
import type { BoardLiveCompareMeta } from '../lib/board-meta.js';
import { CommandPalette, type CommandPaletteAction } from './CommandPalette.js';
import { CompareModal } from './CompareModal.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu.js';
import { DecidedPromoteModal } from './DecidedPromoteModal.js';
import { ShortcutsModal } from './ShortcutsModal.js';
import { SingleViewModal } from './SingleViewModal.js';

export type ConfirmDeleteTarget =
  | { type: 'board'; board: Board }
  | { type: 'artboards'; artboards: Artboard[] };

export interface DecidedPromotePreviewState {
  boardId: string;
  artboard: Artboard;
  preview: PromotedSystemPreview | null;
}

export interface CanvasModalsProps {
  activeBoard: Board | null;
  artboards: Artboard[];
  boardFonts: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl?: string | null;
  cloudCsp?: boolean;
  liveLocalhostSnapshotEnabled?: boolean;
  showCompareModal: boolean;
  compareArtboardIds: string[];
  singleViewArtboardId: string | null;
  singleViewInitialMode?: 'single' | 'three-up' | 'live';
  liveCompare?: BoardLiveCompareMeta;
  onChangeLiveCompare?: (next: BoardLiveCompareMeta) => void;
  contextMenu: { x: number; y: number; entries: ContextMenuEntry[] } | null;
  confirmDelete: ConfirmDeleteTarget | null;
  showCommandPalette: boolean;
  commandPaletteActions: CommandPaletteAction[];
  showShortcutsModal: boolean;
  decidedPromotePreview: DecidedPromotePreviewState | null;
  onToggleCompareDecided: (artboard: Artboard) => Promise<void>;
  onCloseCompare: () => void;
  onSelectSingleView: (artboardId: string) => void;
  onChangeViewport: (artboardId: string, preset: ViewportPreset) => Promise<void>;
  onExportPng: (artboard: Artboard) => void;
  onCloseSingleView: () => void;
  onCloseContextMenu: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: (target: ConfirmDeleteTarget) => Promise<void>;
  onCloseCommandPalette: () => void;
  onCloseShortcuts: () => void;
  onCancelDecidedPromote: () => void;
  onConfirmDecidedPromote: (
    target: DecidedPromotePreviewState,
    mode: 'decided-only' | 'merge' | 'replace',
  ) => void;
}

export function CanvasModals({
  activeBoard,
  artboards,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  liveLocalhostSnapshotEnabled = true,
  showCompareModal,
  compareArtboardIds,
  singleViewArtboardId,
  singleViewInitialMode,
  liveCompare,
  onChangeLiveCompare,
  contextMenu,
  confirmDelete,
  showCommandPalette,
  commandPaletteActions,
  showShortcutsModal,
  decidedPromotePreview,
  onToggleCompareDecided,
  onCloseCompare,
  onSelectSingleView,
  onChangeViewport,
  onExportPng,
  onCloseSingleView,
  onCloseContextMenu,
  onCancelDelete,
  onConfirmDelete,
  onCloseCommandPalette,
  onCloseShortcuts,
  onCancelDecidedPromote,
  onConfirmDecidedPromote,
}: CanvasModalsProps) {
  return (
    <>
      {showCompareModal && compareArtboardIds.length >= 2 && activeBoard && (
        <CompareModal
          artboards={artboards}
          initialArtboardIds={compareArtboardIds}
          boardTokensCss={activeBoard.tokensCss}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          onToggleDecided={onToggleCompareDecided}
          onClose={onCloseCompare}
        />
      )}

      {singleViewArtboardId && activeBoard && artboards.length > 0 && (
        <SingleViewModal
          artboards={artboards}
          activeArtboardId={singleViewArtboardId}
          boardTokensCss={activeBoard.tokensCss}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          liveLocalhostSnapshotEnabled={liveLocalhostSnapshotEnabled}
          initialViewMode={singleViewInitialMode}
          liveCompare={liveCompare}
          onChangeLiveCompare={onChangeLiveCompare}
          onSelectArtboard={onSelectSingleView}
          onChangeViewport={onChangeViewport}
          onExportPng={onExportPng}
          onClose={onCloseSingleView}
        />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entries={contextMenu.entries}
          onClose={onCloseContextMenu}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={
            confirmDelete.type === 'board'
              ? `Delete board "${confirmDelete.board.name}"?`
              : confirmDelete.artboards.length === 1
                ? `Delete "${confirmDelete.artboards[0]!.title}"?`
                : `Delete ${confirmDelete.artboards.length} screens?`
          }
          description={
            confirmDelete.type === 'board'
              ? 'This permanently removes the board, its screens, version history, and comments.'
              : 'You can restore deleted screens afterward with Undo (⌘Z).'
          }
          confirmLabel={
            confirmDelete.type === 'board'
              ? 'Delete Board'
              : confirmDelete.artboards.length === 1
                ? 'Delete Screen'
                : `Delete ${confirmDelete.artboards.length} Screens`
          }
          onCancel={onCancelDelete}
          onConfirm={() => onConfirmDelete(confirmDelete)}
        />
      )}

      {showCommandPalette && (
        <CommandPalette actions={commandPaletteActions} onClose={onCloseCommandPalette} />
      )}

      {showShortcutsModal && <ShortcutsModal onClose={onCloseShortcuts} />}

      {decidedPromotePreview && (
        <DecidedPromoteModal
          artboard={decidedPromotePreview.artboard}
          preview={decidedPromotePreview.preview}
          onCancel={onCancelDecidedPromote}
          onConfirm={(mode) => onConfirmDecidedPromote(decidedPromotePreview, mode)}
        />
      )}
    </>
  );
}
