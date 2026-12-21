import type {
  Artboard,
  Board,
  BoardFont,
  BoardPage,
  PromotedSystemPreview,
} from '../../shared/types.js';
import { useAnimatedPresence, useRetainedValue } from '../hooks/useAnimatedPresence.js';
import { buildPageDeleteConfirmTitle } from '../hooks/useBoardPages.js';
import { CommandPalette, type CommandPaletteAction } from './CommandPalette.js';
import { CompareModal } from './CompareModal.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu.js';
import { DecidedPromoteModal } from './DecidedPromoteModal.js';
import { ShortcutsModal } from './ShortcutsModal.js';
import { SingleViewModal } from './SingleViewModal.js';

export type ConfirmDeleteTarget =
  | { type: 'board'; board: Board }
  | { type: 'artboards'; artboards: Artboard[] }
  | { type: 'page'; page: BoardPage; screenCount: number };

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
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  showCompareModal: boolean;
  compareArtboardIds: string[];
  singleViewArtboardId: string | null;
  contextMenu: { x: number; y: number; entries: ContextMenuEntry[] } | null;
  confirmDelete: ConfirmDeleteTarget | null;
  showCommandPalette: boolean;
  commandPaletteActions: CommandPaletteAction[];
  showShortcutsModal: boolean;
  decidedPromotePreview: DecidedPromotePreviewState | null;
  onToggleCompareDecided: (artboard: Artboard) => Promise<void>;
  onCloseCompare: () => void;
  onSelectSingleView: (artboardId: string) => void;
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
  showCompareModal,
  compareArtboardIds,
  singleViewArtboardId,
  contextMenu,
  confirmDelete,
  showCommandPalette,
  commandPaletteActions,
  showShortcutsModal,
  decidedPromotePreview,
  onToggleCompareDecided,
  onCloseCompare,
  onSelectSingleView,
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
  const compareOpen = Boolean(showCompareModal && compareArtboardIds.length >= 2 && activeBoard);
  const comparePresence = useAnimatedPresence(compareOpen, 170);
  const retainedCompareIds = useRetainedValue(compareOpen ? compareArtboardIds : null);

  const confirmPresence = useAnimatedPresence(Boolean(confirmDelete), 165);
  const retainedConfirm = useRetainedValue(confirmDelete);

  const palettePresence = useAnimatedPresence(showCommandPalette, 165);
  const shortcutsPresence = useAnimatedPresence(showShortcutsModal, 165);

  const promotePresence = useAnimatedPresence(Boolean(decidedPromotePreview), 165);
  const retainedPromote = useRetainedValue(decidedPromotePreview);

  const contextMenuPresence = useAnimatedPresence(Boolean(contextMenu), 135);
  const retainedContextMenu = useRetainedValue(contextMenu);

  return (
    <>
      {comparePresence.mounted && retainedCompareIds && activeBoard && (
        <CompareModal
          artboards={artboards}
          initialArtboardIds={retainedCompareIds}
          boardTokensCss={activeBoard.tokensCss}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          presenceState={comparePresence.state}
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
          onSelectArtboard={onSelectSingleView}
          onExportPng={onExportPng}
          onClose={onCloseSingleView}
        />
      )}

      {contextMenuPresence.mounted && retainedContextMenu && (
        <ContextMenu
          x={retainedContextMenu.x}
          y={retainedContextMenu.y}
          entries={retainedContextMenu.entries}
          presenceState={contextMenuPresence.state}
          onClose={onCloseContextMenu}
        />
      )}

      {confirmPresence.mounted && retainedConfirm && (
        <ConfirmDialog
          title={
            retainedConfirm.type === 'board'
              ? `Delete board "${retainedConfirm.board.name}"?`
              : retainedConfirm.type === 'page'
                ? buildPageDeleteConfirmTitle(
                    retainedConfirm.page.name,
                    retainedConfirm.screenCount,
                  )
                : retainedConfirm.artboards.length === 1
                  ? `Delete "${retainedConfirm.artboards[0]!.title}"?`
                  : `Delete ${retainedConfirm.artboards.length} screens?`
          }
          description={
            retainedConfirm.type === 'board'
              ? 'This permanently removes the board, its screens, version history, and comments.'
              : retainedConfirm.type === 'page'
                ? 'This permanently removes the page along with its screens, sections, notes, and attached flows.'
                : 'You can restore deleted screens afterward with Undo (⌘Z).'
          }
          confirmLabel={
            retainedConfirm.type === 'board'
              ? 'Delete Board'
              : retainedConfirm.type === 'page'
                ? 'Delete Page'
                : retainedConfirm.artboards.length === 1
                  ? 'Delete Screen'
                  : `Delete ${retainedConfirm.artboards.length} Screens`
          }
          presenceState={confirmPresence.state}
          onCancel={onCancelDelete}
          onConfirm={() => onConfirmDelete(retainedConfirm)}
        />
      )}

      {palettePresence.mounted && (
        <CommandPalette
          actions={commandPaletteActions}
          presenceState={palettePresence.state}
          onClose={onCloseCommandPalette}
        />
      )}

      {shortcutsPresence.mounted && (
        <ShortcutsModal presenceState={shortcutsPresence.state} onClose={onCloseShortcuts} />
      )}

      {promotePresence.mounted && retainedPromote && (
        <DecidedPromoteModal
          artboard={retainedPromote.artboard}
          preview={retainedPromote.preview}
          presenceState={promotePresence.state}
          onCancel={onCancelDecidedPromote}
          onConfirm={(mode) => onConfirmDecidedPromote(retainedPromote, mode)}
        />
      )}
    </>
  );
}
