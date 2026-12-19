import {
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useState,
} from 'react';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import type {
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardFont,
  BoardNote,
  BoardPresenceUser,
  Comment,
  Flow,
  UpdateBoardNoteInput,
} from '../../shared/types.js';
import type { NoteResizeCorner } from '../hooks/useBoardNotes.js';
import type { BoardStage } from '../hooks/useBoardStage.js';
import type { CameraState } from '../hooks/useCamera.js';
import type { DragState } from '../hooks/useCanvasDrag.js';
import type { ArtboardContentHeight } from '../hooks/useIframeBridge.js';
import type { UseLiveAgentCursorsResult } from '../hooks/useLiveAgentCursors.js';
import type { CanvasSection } from '../lib/board-meta.js';
import type { ResolvedPinPosition, ToolMode } from '../lib/iframe-bridge.js';
import type { SectionResizeHandle } from '../lib/section-geometry.js';
import type { SnapGuide } from '../lib/snap-guides.js';
import { AgentBuildDraftLayer } from './AgentBuildDraftCard.js';
import { ArtboardFrame, type FlowWiringState } from './ArtboardFrame.js';
import { BoardNotesLayer } from './BoardNotesLayer.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CanvasDragOverlays } from './CanvasDragOverlays.js';
import { CanvasSectionsLayer } from './CanvasSectionsLayer.js';
import type { PendingCommentPick } from './CommentsPanel.js';
import { FlowArrowsLayer } from './FlowArrowsLayer.js';

const EMPTY_COMMENTS: Comment[] = [];
const EMPTY_PIN_POSITIONS: ResolvedPinPosition[] = [];

export interface CanvasStageProps {
  canvasViewportRef: RefObject<HTMLDivElement | null>;
  canvasSurfaceRef: RefObject<HTMLDivElement | null>;
  rubberBandPathRef: RefObject<SVGPathElement | null>;
  rubberBandEndRef: RefObject<SVGCircleElement | null>;
  activeBoard: Board | null;
  boardStage: BoardStage;
  effectiveDrawerWidth: number;
  hasRightDrawer: boolean;
  canvasPaused?: boolean;
  dragState: DragState | null;
  isSpacePressed: boolean;
  toolMode: ToolMode;
  liveCam: CameraState;
  cameraZoom: number;
  invZoom: number;
  displayedSections: CanvasSection[];
  displayedArtboards: Artboard[];
  artboards: Artboard[];
  selectedSectionId: string | null;
  editingSectionId: string | null;
  sectionDraftTitle: string;
  selectedArtboardIds: string[];
  selectedDisplayedArtboards: Artboard[];
  selectionGroupBox: { x: number; y: number; width: number; height: number } | null;
  snapGuides: SnapGuide[];
  hydratedArtboardIds: ReadonlySet<string>;
  pendingCssArtboardIds?: ReadonlySet<string>;
  precompiledCssByArtboardId: Record<string, string | undefined>;
  thumbnailUrlByArtboardId?: Record<string, string>;
  boardFonts: BoardFont[];
  auditByArtboardId: Record<string, ArtboardAuditReport>;
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  flowWiringState: FlowWiringState;
  lockedSet: Set<string>;
  readOnly: boolean;
  presenceUsers: BoardPresenceUser[];
  presenceSelfId: string | null;
  compareIds: string[];
  mcpHighlightedArtboardId: string | null;
  liveCursors: UseLiveAgentCursorsResult;
  renamingTarget: { artboardId: string; surface: 'canvas' | 'sidebar' } | null;
  openCommentsByArtboard: Record<string, Comment[]>;
  pinPositionsByArtboard: Record<string, ResolvedPinPosition[]>;
  pendingCommentPick: PendingCommentPick | null;
  activePinCommentId: string | null;
  highlightedCommentId: string | null;
  runtimeErrors: Record<string, string>;
  contentHeightByArtboard?: Record<string, ArtboardContentHeight>;
  notes: BoardNote[];
  selectedNoteId: string | null;
  editingNoteId: string | null;
  resizingNoteId: string | null;
  flows: Flow[];
  selectedFlowId: string | null;
  flowSelectorStatusById: Record<string, boolean>;
  showFlowArrows: boolean;
  onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onContextMenu: (e: MouseEvent<HTMLDivElement>) => void;
  onDropImage: (e: DragEvent<HTMLElement>) => void;
  onSelectSection: (sectionId: string) => void;
  onStartSectionDrag: (section: CanvasSection, e: PointerEvent<HTMLDivElement>) => void;
  onStartSectionResize: (
    section: CanvasSection,
    handle: SectionResizeHandle,
    e: PointerEvent<HTMLDivElement>,
  ) => void;
  onBeginSectionEdit: (section: CanvasSection) => void;
  onChangeSectionDraftTitle: (title: string) => void;
  onCommitSectionEdit: (section: CanvasSection) => void;
  onCancelSectionEdit: () => void;
  onDeleteSection: (section: CanvasSection) => void;
  onEndRenameTitle: (artboardId: string) => void;
  onPromoteArtboard: (artboardId: string) => void;
  registerIframe: (artboardId: string, el: HTMLIFrameElement | null) => void;
  onStartArtboardDrag: (artboard: Artboard, e: PointerEvent<HTMLDivElement>) => void;
  onStartArtboardResize: (
    artboard: Artboard,
    edge: 'e' | 's' | 'se',
    e: PointerEvent<HTMLDivElement>,
  ) => void;
  onRenameArtboardTitle: (artboardId: string, title: string) => Promise<void>;
  onFitArtboardHeight?: (artboardId: string, contentHeight: number) => Promise<void>;
  onOpenArtboardContextMenu: (artboard: Artboard, e: MouseEvent<HTMLDivElement>) => void;
  onOpenSingleView: (artboard: Artboard) => void;
  onOpenAudit: (artboard: Artboard) => void;
  onOpenHistory?: (artboardId: string) => void;
  onRevertPrevious: (artboard: Artboard) => void;
  onSelectPin: (comment: Comment) => void;
  onHoverPinStart?: (comment: Comment) => void;
  onHoverPinEnd?: () => void;
  onFlowHeaderClick: (artboard: Artboard) => void;
  onFlowTargetPick: (artboardId: string) => void;
  onFlowPortPointerDown: (
    artboard: Artboard,
    side: 'top' | 'right' | 'bottom' | 'left',
    e: PointerEvent<HTMLButtonElement>,
  ) => void;
  onSelectNote: (noteId: string) => void;
  onStartEditNote: (noteId: string) => void;
  onStopEditNote: () => void;
  onCommitNotePatch: (noteId: string, patch: UpdateBoardNoteInput, label?: string) => Promise<void>;
  onDuplicateNote: (note: BoardNote) => Promise<void>;
  onDeleteNote: (note: BoardNote) => Promise<void>;
  onStartMoveNote: (note: BoardNote, e: PointerEvent) => void;
  onStartResizeNote: (note: BoardNote, corner: NoteResizeCorner, e: PointerEvent) => void;
  onSelectFlow: (flowId: string) => void;
}

/** Full-bleed infinite canvas viewport, artboard grid, notes, and flow overlays. */
export function CanvasStage({
  canvasViewportRef,
  canvasSurfaceRef,
  rubberBandPathRef,
  rubberBandEndRef,
  activeBoard,
  boardStage,
  effectiveDrawerWidth,
  hasRightDrawer: _hasRightDrawer,
  canvasPaused = false,
  dragState,
  isSpacePressed,
  toolMode,
  liveCam,
  cameraZoom,
  invZoom,
  displayedSections,
  displayedArtboards,
  artboards,
  selectedSectionId,
  editingSectionId,
  sectionDraftTitle,
  selectedArtboardIds,
  selectedDisplayedArtboards,
  selectionGroupBox,
  snapGuides,
  hydratedArtboardIds,
  pendingCssArtboardIds,
  precompiledCssByArtboardId,
  thumbnailUrlByArtboardId,
  boardFonts,
  auditByArtboardId,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  flowWiringState,
  lockedSet,
  readOnly,
  presenceUsers,
  presenceSelfId,
  compareIds,
  mcpHighlightedArtboardId,
  liveCursors,
  renamingTarget,
  openCommentsByArtboard,
  pinPositionsByArtboard,
  pendingCommentPick,
  activePinCommentId,
  highlightedCommentId,
  runtimeErrors,
  contentHeightByArtboard,
  notes,
  selectedNoteId,
  editingNoteId,
  resizingNoteId,
  flows,
  selectedFlowId,
  flowSelectorStatusById,
  showFlowArrows,
  onPointerDown,
  onContextMenu,
  onDropImage,
  onSelectSection,
  onStartSectionDrag,
  onStartSectionResize,
  onBeginSectionEdit,
  onChangeSectionDraftTitle,
  onCommitSectionEdit,
  onCancelSectionEdit,
  onDeleteSection,
  onEndRenameTitle,
  onPromoteArtboard,
  registerIframe,
  onStartArtboardDrag,
  onStartArtboardResize,
  onRenameArtboardTitle,
  onFitArtboardHeight,
  onOpenArtboardContextMenu,
  onOpenSingleView,
  onOpenAudit,
  onOpenHistory,
  onRevertPrevious,
  onSelectPin,
  onHoverPinStart,
  onHoverPinEnd,
  onFlowHeaderClick,
  onFlowTargetPick,
  onFlowPortPointerDown,
  onSelectNote,
  onStartEditNote,
  onStopEditNote,
  onCommitNotePatch,
  onDuplicateNote,
  onDeleteNote,
  onStartMoveNote,
  onStartResizeNote,
  onSelectFlow,
}: CanvasStageProps) {
  const [hoveredFlowId, setHoveredFlowId] = useState<string | null>(null);
  useEffect(() => {
    if (!showFlowArrows) {
      setHoveredFlowId(null);
    }
  }, [showFlowArrows]);
  return (
    <main
      ref={canvasViewportRef}
      data-testid="canvas-viewport"
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={onDropImage}
      className={`absolute inset-0 z-0 overflow-hidden canvas-grid-bg select-none ${
        dragState?.type === 'pan'
          ? 'cursor-grabbing'
          : isSpacePressed || toolMode === 'hand'
            ? 'cursor-grab'
            : toolMode === 'artboard' || toolMode === 'edit'
              ? 'cursor-crosshair'
              : toolMode === 'comment'
                ? 'oc-comment-cursor'
                : ''
      }`}
    >
      <CanvasAtmosphere rightOffset={effectiveDrawerWidth} paused={canvasPaused} />

      {!activeBoard || boardStage === 'loading' || boardStage === 'load-error' ? (
        !activeBoard && boardStage !== 'loading' && boardStage !== 'load-error' ? (
          <div
            className="h-full w-full flex items-center justify-center text-sm"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Create or select a board in the top bar to begin.
          </div>
        ) : null
      ) : (
        <div
          ref={canvasSurfaceRef}
          data-testid="canvas-surface"
          style={
            {
              transform: `translate3d(${liveCam.panX}px, ${liveCam.panY}px, 0) scale(${liveCam.zoom})`,
              transformOrigin: '0 0',
            } as CSSProperties
          }
          className="oc-canvas-surface absolute top-0 left-0 w-px h-px"
        >
          <CanvasSectionsLayer
            sections={displayedSections}
            artboards={displayedArtboards}
            selectedSectionId={selectedSectionId}
            zoom={liveCam.zoom}
            invZoom={invZoom}
            editingSectionId={editingSectionId}
            sectionDraftTitle={sectionDraftTitle}
            onSelectSection={onSelectSection}
            onStartDrag={onStartSectionDrag}
            onStartResize={onStartSectionResize}
            onBeginEdit={onBeginSectionEdit}
            onChangeDraftTitle={onChangeSectionDraftTitle}
            onCommitEdit={onCommitSectionEdit}
            onCancelEdit={onCancelSectionEdit}
            onDeleteSection={onDeleteSection}
          />

          {displayedArtboards.map((artboard) => {
            const isVirtualized = !hydratedArtboardIds.has(artboard.id);

            return (
              <ArtboardFrame
                key={artboard.id}
                artboard={artboard}
                boardTokensCss={activeBoard.tokensCss}
                boardFonts={boardFonts}
                auditReport={
                  auditByArtboardId[artboard.id] ??
                  auditArtboardStatic(artboard, activeBoard.tokensCss, {
                    neutralSkill: activeBoard.designSkillId === 'neutral',
                  })
                }
                vendorBaseUrl={vendorBaseUrl}
                assetBaseUrl={assetBaseUrl}
                cloudCsp={cloudCsp}
                zoom={cameraZoom}
                toolMode={toolMode}
                flowWiringState={flowWiringState}
                isVirtualized={isVirtualized}
                precompiledTailwindCss={precompiledCssByArtboardId[artboard.id]}
                isCssPending={pendingCssArtboardIds?.has(artboard.id)}
                onPromoteArtboard={onPromoteArtboard}
                isInteracting={dragState !== null}
                isSelected={selectedArtboardIds.includes(artboard.id)}
                isSingleSelected={
                  selectedArtboardIds.length === 1 && selectedArtboardIds[0] === artboard.id
                }
                isLocked={lockedSet.has(artboard.id)}
                readOnly={readOnly}
                presenceUsers={presenceUsers}
                presenceSelfId={presenceSelfId}
                isDecided={artboard.status === 'decided'}
                isPrototypeStart={activeBoard.prototypeStartArtboardId === artboard.id}
                isSelectedForCompare={compareIds.includes(artboard.id)}
                isMcpHighlighted={mcpHighlightedArtboardId === artboard.id}
                isAgentWorking={liveCursors.activeWorkingArtboardIds.has(artboard.id)}
                editCursorTarget={liveCursors.editTargetByArtboardId.get(artboard.id) ?? null}
                cursorMotionMode={liveCursors.cursorMotionMode}
                forceEditingTitle={
                  renamingTarget?.surface === 'canvas' && renamingTarget.artboardId === artboard.id
                }
                onEndRenameTitle={onEndRenameTitle}
                openComments={openCommentsByArtboard[artboard.id] ?? EMPTY_COMMENTS}
                pinPositions={pinPositionsByArtboard[artboard.id] ?? EMPTY_PIN_POSITIONS}
                pendingCommentPick={pendingCommentPick}
                activePinCommentId={activePinCommentId}
                highlightedCommentId={highlightedCommentId}
                runtimeError={runtimeErrors[artboard.id]}
                contentHeight={contentHeightByArtboard?.[artboard.id]}
                onFitHeight={onFitArtboardHeight}
                thumbnailUrl={
                  thumbnailUrlByArtboardId?.[artboard.id] ?? artboard.thumbnailUrl ?? null
                }
                registerIframe={registerIframe}
                onStartDrag={onStartArtboardDrag}
                onStartResize={onStartArtboardResize}
                onRenameTitle={onRenameArtboardTitle}
                onContextMenu={onOpenArtboardContextMenu}
                onOpenSingleView={onOpenSingleView}
                onOpenAudit={onOpenAudit}
                onOpenHistory={onOpenHistory}
                onRevertPrevious={onRevertPrevious}
                onSelectPin={onSelectPin}
                onHoverPinStart={onHoverPinStart}
                onHoverPinEnd={onHoverPinEnd}
                onFlowHeaderClick={onFlowHeaderClick}
                onFlowTargetPick={onFlowTargetPick}
                onFlowPortPointerDown={onFlowPortPointerDown}
              />
            );
          })}
          <AgentBuildDraftLayer
            drafts={liveCursors.liveCursorTargets.buildDrafts}
            motionMode={liveCursors.cursorMotionMode}
          />
          <BoardNotesLayer
            notes={notes}
            selectedNoteId={selectedNoteId}
            editingNoteId={editingNoteId}
            resizingNoteId={resizingNoteId}
            onSelectNote={onSelectNote}
            onStartEditNote={onStartEditNote}
            onStopEditNote={onStopEditNote}
            onCommitPatch={onCommitNotePatch}
            onDuplicateNote={onDuplicateNote}
            onDeleteNote={onDeleteNote}
            onStartMoveNote={onStartMoveNote}
            onStartResizeNote={onStartResizeNote}
          />

          <CanvasDragOverlays
            selectedCount={selectedDisplayedArtboards.length}
            selectionGroupBox={selectionGroupBox}
            snapGuides={snapGuides}
            dragState={dragState}
            artboards={artboards}
            invZoom={invZoom}
          />

          <FlowArrowsLayer
            layer="back"
            artboards={displayedArtboards}
            flows={flows}
            selectedArtboardIds={selectedArtboardIds}
            selectedFlowId={selectedFlowId}
            flowSelectorStatusById={flowSelectorStatusById}
            toolMode={toolMode}
            visible={showFlowArrows}
            hoveredFlowId={hoveredFlowId}
            onHoverFlowChange={setHoveredFlowId}
            onSelectFlow={onSelectFlow}
          />

          <FlowArrowsLayer
            layer="front"
            artboards={displayedArtboards}
            flows={flows}
            selectedArtboardIds={selectedArtboardIds}
            selectedFlowId={selectedFlowId}
            flowSelectorStatusById={flowSelectorStatusById}
            toolMode={toolMode}
            visible={showFlowArrows}
            hoveredFlowId={hoveredFlowId}
            onHoverFlowChange={setHoveredFlowId}
            onSelectFlow={onSelectFlow}
          />

          {(flowWiringState.kind === 'dragging-port' ||
            flowWiringState.kind === 'picking-target') && (
            <svg
              data-testid="flow-rubber-band-layer"
              className="absolute top-0 left-0 overflow-visible pointer-events-none"
              style={{ width: 1, height: 1, zIndex: 35 }}
              aria-hidden="true"
            >
              <path
                ref={rubberBandPathRef}
                data-testid="flow-rubber-band-path"
                d=""
                fill="none"
                stroke="var(--oc-accent)"
                strokeWidth={2.5 * invZoom}
                strokeDasharray={`${6 * invZoom} ${4 * invZoom}`}
              />
              <circle
                ref={rubberBandEndRef}
                cx={0}
                cy={0}
                r={5 * invZoom}
                fill="var(--oc-accent)"
              />
            </svg>
          )}
        </div>
      )}
    </main>
  );
}
