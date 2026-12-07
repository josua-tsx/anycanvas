import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { extractRootCssVariables } from '../../shared/css-tokens.js';
import type {
  Artboard,
  Board,
  BoardBrief,
  BriefFidelity,
  BriefIntent,
  Comment,
  CommentTag,
} from '../../shared/types.js';
import type { ArtboardInspectTab } from '../components/CanvasRightDrawers.js';
import type { PendingCommentPick } from '../components/CommentsPanel.js';
import * as api from '../lib/api.js';
import type { BoardMeta, CanvasSection, CanvasTextNote } from '../lib/board-meta.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import type { HistoryCommand } from '../lib/history.js';
import type { ResolvedPinPosition } from '../lib/iframe-bridge.js';
import { type CameraState, clampZoom } from './useCamera.js';

export interface UseBoardWorkflowOptions {
  activeBoard: Board | null;
  activeBoardIdRef: MutableRefObject<string | null>;
  artboards: Artboard[];
  displayedArtboards: Artboard[];
  artboardsRef: MutableRefObject<Artboard[]>;
  comments: Comment[];
  briefs: BoardBrief[];
  boardMetaRef: MutableRefObject<BoardMeta>;
  camera: CameraState;
  cameraRef: MutableRefObject<CameraState>;
  canvasViewportRef: RefObject<HTMLElement | null>;
  viewportSizeRef: MutableRefObject<{ width: number; height: number }>;
  pinPositionsByArtboard: Record<string, ResolvedPinPosition[]>;
  pinPositionsRef: MutableRefObject<Record<string, ResolvedPinPosition[]>>;
  pendingCommentPick: PendingCommentPick | null;
  activePinCommentId: string | null;
  animateCameraTo: (target: CameraState, durationMs?: number) => void;
  loadVersions: (artboardId: string) => Promise<void>;
  recordHistory: (cmd: HistoryCommand) => void;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setComments: Dispatch<SetStateAction<Comment[]>>;
  setBriefs: Dispatch<SetStateAction<BoardBrief[]>>;
  setPendingCommentPick: Dispatch<SetStateAction<PendingCommentPick | null>>;
  setActivePinCommentId: Dispatch<SetStateAction<string | null>>;
  setHighlightedCommentId: Dispatch<SetStateAction<string | null>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setTweakArtboardId: Dispatch<SetStateAction<string | null>>;
  setHistoryArtboardId: Dispatch<SetStateAction<string | null>>;
  setInspectTab: Dispatch<SetStateAction<ArtboardInspectTab>>;
  setRightDrawer: Dispatch<SetStateAction<RightDrawerKind>>;
  setEditingSectionId: Dispatch<SetStateAction<string | null>>;
  setSelectedTextNoteId: Dispatch<SetStateAction<string | null>>;
  setEditingTextNoteId: Dispatch<SetStateAction<string | null>>;
}

export function useBoardWorkflow({
  activeBoard,
  activeBoardIdRef,
  artboards,
  displayedArtboards,
  artboardsRef,
  comments,
  briefs,
  boardMetaRef,
  camera,
  cameraRef,
  canvasViewportRef,
  viewportSizeRef,
  pinPositionsByArtboard,
  pinPositionsRef,
  pendingCommentPick,
  activePinCommentId,
  animateCameraTo,
  loadVersions,
  recordHistory,
  updateBoardMeta,
  setBoards,
  setComments,
  setBriefs,
  setPendingCommentPick,
  setActivePinCommentId,
  setHighlightedCommentId,
  setSelectedArtboardIds,
  setTweakArtboardId,
  setHistoryArtboardId,
  setInspectTab,
  setRightDrawer,
  setEditingSectionId,
  setSelectedTextNoteId,
  setEditingTextNoteId,
}: UseBoardWorkflowOptions) {
  const [dismissedOnboardingIds, setDismissedOnboardingIds] = useState<Record<string, boolean>>({});
  const [latchedWizardIds, setLatchedWizardIds] = useState<Record<string, boolean>>({});

  // Latch the 3-step Guided New-Board Wizard open through Step 3 until completed or dismissed.
  useEffect(() => {
    if (!activeBoard) {
      return;
    }
    if (dismissedOnboardingIds[activeBoard.id]) {
      return;
    }
    if (
      artboards.length === 0 &&
      activeBoard.designMd.trim().length === 0 &&
      activeBoard.tokensCss.trim().length === 0
    ) {
      setLatchedWizardIds((prev) =>
        prev[activeBoard.id] ? prev : { ...prev, [activeBoard.id]: true },
      );
    }
  }, [activeBoard, artboards.length, dismissedOnboardingIds]);

  const showWizard = Boolean(
    activeBoard &&
      artboards.length === 0 &&
      !dismissedOnboardingIds[activeBoard.id] &&
      (latchedWizardIds[activeBoard.id] ||
        (activeBoard.designMd.trim().length === 0 && activeBoard.tokensCss.trim().length === 0)),
  );

  const dismissOnboarding = useCallback((boardId: string) => {
    setDismissedOnboardingIds((prev) => ({ ...prev, [boardId]: true }));
    setLatchedWizardIds((prev) => ({ ...prev, [boardId]: false }));
  }, []);

  const applyOnboardingPreset = useCallback(
    async (presetId: string) => {
      if (!activeBoard) {
        return;
      }
      const updated = await api.applyDesignPreset(activeBoard.id, presetId, 'replace');
      setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    },
    [activeBoard, setBoards],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React refs
  const navigateToComment = useCallback(
    (comment: Comment) => {
      const art = artboardsRef.current.find((a) => a.id === comment.artboardId);
      if (!art) {
        return;
      }
      setActivePinCommentId(comment.id);
      setHighlightedCommentId(comment.id);
      setSelectedArtboardIds([art.id]);

      const resolvedList = pinPositionsRef.current[art.id] ?? [];
      const resolved = resolvedList.find((p) => p.id === comment.id);
      const localX = resolved ? resolved.left : (comment.xPct / 100) * art.width;
      const localY = resolved ? resolved.top : (comment.yPct / 100) * art.height;

      const worldX = art.x + localX;
      const worldY = art.y + localY;
      const vw = canvasViewportRef.current?.clientWidth || viewportSizeRef.current.width || 1280;
      const vh = canvasViewportRef.current?.clientHeight || viewportSizeRef.current.height || 800;
      const targetZoom = clampZoom(Math.max(cameraRef.current.zoom, 0.85));

      animateCameraTo(
        {
          panX: vw / 2 - worldX * targetZoom,
          panY: vh / 2 - worldY * targetZoom,
          zoom: targetZoom,
        },
        260,
      );
    },
    [animateCameraTo, setActivePinCommentId, setHighlightedCommentId, setSelectedArtboardIds],
  );

  const handleSelectPin = useCallback(
    (comment: Comment) => {
      setActivePinCommentId(comment.id);
      setHighlightedCommentId(comment.id);
    },
    [setActivePinCommentId, setHighlightedCommentId],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable React ref
  const pendingPinPopoverData = useMemo(() => {
    if (!pendingCommentPick) {
      return null;
    }
    const art = displayedArtboards.find((a) => a.id === pendingCommentPick.artboardId);
    if (!art) {
      return null;
    }
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    const anchorX =
      typeof pendingCommentPick.wPct === 'number'
        ? ((pendingCommentPick.xPct + pendingCommentPick.wPct) / 100) * art.width
        : (pendingCommentPick.xPct / 100) * art.width;
    const anchorY = (pendingCommentPick.yPct / 100) * art.height;
    return {
      pendingPick: pendingCommentPick,
      artboardTitle: art.title,
      screenX: rect.left + camera.panX + (art.x + anchorX) * camera.zoom,
      screenY: rect.top + camera.panY + (art.y + anchorY) * camera.zoom,
    };
  }, [camera, displayedArtboards, pendingCommentPick]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable React ref
  const activePinPopoverData = useMemo(() => {
    if (!activePinCommentId) {
      return null;
    }
    const comment = comments.find((c) => c.id === activePinCommentId);
    if (!comment) {
      return null;
    }
    const art = displayedArtboards.find((a) => a.id === comment.artboardId);
    if (!art) {
      return null;
    }
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    const resolved = (pinPositionsByArtboard[art.id] ?? []).find((p) => p.id === comment.id);
    const localX = resolved ? resolved.left : (comment.xPct / 100) * art.width;
    const localY = resolved ? resolved.top : (comment.yPct / 100) * art.height;
    return {
      comment,
      artboardTitle: art.title,
      screenX: rect.left + camera.panX + (art.x + localX) * camera.zoom,
      screenY: rect.top + camera.panY + (art.y + localY) * camera.zoom,
    };
  }, [activePinCommentId, camera, comments, displayedArtboards, pinPositionsByArtboard]);

  const openCommentsByArtboard = useMemo(() => {
    const map: Record<string, Comment[]> = {};
    for (const c of comments) {
      if (c.status === 'open') {
        const list = map[c.artboardId];
        if (list) {
          list.push(c);
        } else {
          map[c.artboardId] = [c];
        }
      }
    }
    return map;
  }, [comments]);

  const artboardTitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of artboards) {
      map[a.id] = a.title;
    }
    return map;
  }, [artboards]);

  const openCommentCount = useMemo(
    () => comments.filter((c) => c.status === 'open').length,
    [comments],
  );
  const pendingBriefCount = useMemo(
    () => briefs.filter((b) => b.status === 'pending').length,
    [briefs],
  );
  const designTokenCount = useMemo(
    () => (activeBoard ? extractRootCssVariables(activeBoard.tokensCss, 'board-tokens').length : 0),
    [activeBoard],
  );
  const auditByArtboardId = useMemo(() => {
    if (!activeBoard) {
      return {};
    }
    const map: Record<string, ReturnType<typeof auditArtboardStatic>> = {};
    for (const art of artboards) {
      map[art.id] = auditArtboardStatic(art, activeBoard.tokensCss);
    }
    return map;
  }, [activeBoard, artboards]);

  const handleInspectArtboard = useCallback(
    (artboard: Artboard, tab: ArtboardInspectTab = 'tweaks') => {
      setSelectedArtboardIds([artboard.id]);
      setTweakArtboardId(artboard.id);
      setHistoryArtboardId(artboard.id);
      void loadVersions(artboard.id);
      setInspectTab(tab);
      setRightDrawer('artboard-inspect');
    },
    [
      loadVersions,
      setHistoryArtboardId,
      setInspectTab,
      setRightDrawer,
      setSelectedArtboardIds,
      setTweakArtboardId,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: activeBoardIdRef is a stable React ref
  const handleCreateBrief = useCallback(
    async (input: {
      intent: BriefIntent;
      fidelity: BriefFidelity;
      prompt: string;
      targetArtboardIds: string[];
    }) => {
      if (!activeBoardIdRef.current) {
        return;
      }
      const created = await api.createBoardBrief(activeBoardIdRef.current, input);
      setBriefs((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
    },
    [setBriefs],
  );

  const handleUpdateBriefStatus = useCallback(
    async (briefId: string, status: 'pending' | 'done') => {
      const updated = await api.updateBoardBrief(briefId, { status });
      setBriefs((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    },
    [setBriefs],
  );

  const handleDeleteBrief = useCallback(
    async (briefId: string) => {
      await api.deleteBoardBrief(briefId);
      setBriefs((prev) => prev.filter((b) => b.id !== briefId));
    },
    [setBriefs],
  );

  const handleSubmitInlineComment = useCallback(
    async (input: { body: string; tag: CommentTag | null }) => {
      if (!pendingCommentPick) {
        return;
      }
      const created = await api.createComment(pendingCommentPick.artboardId, {
        selector: pendingCommentPick.selector,
        elementSnippet: pendingCommentPick.elementSnippet,
        xPct: pendingCommentPick.xPct,
        yPct: pendingCommentPick.yPct,
        tag: input.tag,
        wPct: pendingCommentPick.wPct ?? null,
        hPct: pendingCommentPick.hPct ?? null,
        body: input.body,
      });
      setComments((prev) => [...prev.filter((c) => c.id !== created.id), created]);
      setPendingCommentPick(null);
      setActivePinCommentId(created.id);
      setHighlightedCommentId(created.id);
    },
    [
      pendingCommentPick,
      setActivePinCommentId,
      setComments,
      setHighlightedCommentId,
      setPendingCommentPick,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React ref
  const handleCommitSectionEdit = useCallback(
    (section: CanvasSection, draftTitle: string) => {
      const nextTitle = draftTitle.trim();
      setEditingSectionId(null);
      if (nextTitle && nextTitle !== section.title) {
        const before = boardMetaRef.current.sections;
        const after = before.map((s) => (s.id === section.id ? { ...s, title: nextTitle } : s));
        recordHistory({
          type: 'sections',
          label: 'Rename section',
          before,
          after,
        });
        updateBoardMeta((prev) => ({ ...prev, sections: after }));
      }
    },
    [recordHistory, setEditingSectionId, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React ref
  const handleDeleteSection = useCallback(
    (section: CanvasSection) => {
      const before = boardMetaRef.current.sections;
      const after = before.filter((s) => s.id !== section.id);
      recordHistory({
        type: 'sections',
        label: `Remove section "${section.title}"`,
        before,
        after,
      });
      updateBoardMeta((prev) => ({ ...prev, sections: after }));
    },
    [recordHistory, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React ref
  const handleCommitTextNoteChange = useCallback(
    (note: CanvasTextNote, nextText: string) => {
      setEditingTextNoteId(null);
      const trimmed = nextText.trim();
      const prevNotes = boardMetaRef.current.textNotes;
      if (!trimmed) {
        const after = prevNotes.filter((n) => n.id !== note.id);
        recordHistory({
          type: 'text-notes',
          label: 'Delete text note',
          before: prevNotes,
          after,
        });
        updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
        setSelectedTextNoteId(null);
        return;
      }
      if (trimmed === note.text) {
        return;
      }
      const after = prevNotes.map((n) => (n.id === note.id ? { ...n, text: nextText } : n));
      recordHistory({
        type: 'text-notes',
        label: 'Edit text note',
        before: prevNotes,
        after,
      });
      updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
    },
    [recordHistory, setEditingTextNoteId, setSelectedTextNoteId, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React ref
  const handleChangeTextNoteFontSize = useCallback(
    (note: CanvasTextNote, sz: CanvasTextNote['fontSize']) => {
      const before = boardMetaRef.current.textNotes;
      const after = before.map((n) => (n.id === note.id ? { ...n, fontSize: sz } : n));
      recordHistory({
        type: 'text-notes',
        label: 'Resize text note',
        before,
        after,
      });
      updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
    },
    [recordHistory, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React ref
  const handleChangeTextNoteColor = useCallback(
    (note: CanvasTextNote, col: string) => {
      const before = boardMetaRef.current.textNotes;
      const after = before.map((n) => (n.id === note.id ? { ...n, color: col } : n));
      recordHistory({
        type: 'text-notes',
        label: 'Color text note',
        before,
        after,
      });
      updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
    },
    [recordHistory, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React ref
  const handleDeleteTextNote = useCallback(
    (noteId: string) => {
      const before = boardMetaRef.current.textNotes;
      const after = before.filter((n) => n.id !== noteId);
      recordHistory({
        type: 'text-notes',
        label: 'Delete text note',
        before,
        after,
      });
      updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
      setSelectedTextNoteId(null);
    },
    [recordHistory, setSelectedTextNoteId, updateBoardMeta],
  );

  return {
    showWizard,
    dismissOnboarding,
    applyOnboardingPreset,
    navigateToComment,
    handleSelectPin,
    pendingPinPopoverData,
    activePinPopoverData,
    openCommentsByArtboard,
    artboardTitles,
    openCommentCount,
    pendingBriefCount,
    designTokenCount,
    auditByArtboardId,
    handleInspectArtboard,
    handleCreateBrief,
    handleUpdateBriefStatus,
    handleDeleteBrief,
    handleSubmitInlineComment,
    handleCommitSectionEdit,
    handleDeleteSection,
    handleCommitTextNoteChange,
    handleChangeTextNoteFontSize,
    handleChangeTextNoteColor,
    handleDeleteTextNote,
  };
}
