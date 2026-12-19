import { useCallback } from 'react';
import type {
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardSection,
  Comment,
  Flow,
} from '../../shared/types.js';
import type { CanvasSection } from '../lib/board-meta.js';
import { buildFeedbackPrompt } from '../lib/feedback-prompt.js';
import {
  buildScopedHandoffPrompt,
  DEFAULT_HANDOFF_PROMPT_EXTRAS,
  type HandoffScopeMode,
  resolveInitialHandoffScope,
  type ScopedHandoffPromptResult,
} from '../lib/handoff-prompt-extras.js';

export interface HandoffScopeOverride {
  scope?: HandoffScopeMode;
  sectionId?: string | null;
  artboardIds?: string[];
}

export interface ResolvedHandoffData {
  scoped: ScopedHandoffPromptResult;
  feedbackPrompt: string;
  zipHref: string | null;
  openCommentCount: number;
}

export interface UseHandoffWorkspaceOptions {
  activeBoard: Board | null;
  artboards: readonly Artboard[];
  sections: readonly CanvasSection[];
  flows: readonly Flow[];
  notesCount: number;
  openComments: readonly Comment[];
  auditByArtboardId: Record<string, ArtboardAuditReport>;
  selectedArtboardIds: readonly string[];
  selectedSectionId: string | null;
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void;
}

export function useHandoffWorkspace({
  activeBoard,
  artboards,
  sections,
  flows,
  notesCount,
  openComments,
  auditByArtboardId,
  selectedArtboardIds,
  selectedSectionId: canvasSelectedSectionId,
  showToast,
}: UseHandoffWorkspaceOptions) {
  const resolveHandoffData = useCallback(
    (override?: HandoffScopeOverride): ResolvedHandoffData | null => {
      if (!activeBoard) return null;
      const artboardList = [...artboards];
      const flowList = [...flows];
      const effectiveArtboardIds = override?.artboardIds ?? [...selectedArtboardIds];
      const effectiveSectionId =
        override?.sectionId !== undefined ? override.sectionId : canvasSelectedSectionId;
      const effectiveScope =
        override?.scope ??
        resolveInitialHandoffScope({
          selectedArtboardIds: effectiveArtboardIds,
          selectedSectionId: effectiveSectionId,
          sections,
        });

      const boardSections: BoardSection[] = sections.map((s) => ({
        ...s,
        boardId: activeBoard.id,
        createdAt: '',
        updatedAt: '',
      }));

      const scoped = buildScopedHandoffPrompt({
        board: activeBoard,
        artboards: artboardList,
        sections: boardSections,
        flows: flowList,
        notesCount,
        scope: effectiveScope,
        selectedArtboardIds: effectiveArtboardIds,
        selectedSectionId: effectiveSectionId,
        extras: DEFAULT_HANDOFF_PROMPT_EXTRAS,
      });

      const feedbackPrompt = scoped.isEmpty
        ? ''
        : buildFeedbackPrompt({
            board: activeBoard,
            openComments: [...openComments],
            artboards: artboardList,
            flows: flowList,
            scopedArtboardIds: scoped.scopedArtboardIds,
            auditByArtboardId,
          });

      const scopedSet = new Set(scoped.scopedArtboardIds);
      const openCommentCount = openComments.filter((c) => {
        if (c.resolvedAt) return false;
        if (c.artboardId === null) return true;
        return scopedSet.has(c.artboardId);
      }).length;

      const zipHref = !scoped.isEmpty
        ? `/api/boards/${encodeURIComponent(activeBoard.id)}/handoff.zip${scoped.zipQueryParams ? `?${scoped.zipQueryParams}` : ''}`
        : null;

      return { scoped, feedbackPrompt, zipHref, openCommentCount };
    },
    [
      activeBoard,
      artboards,
      auditByArtboardId,
      canvasSelectedSectionId,
      flows,
      notesCount,
      openComments,
      sections,
      selectedArtboardIds,
    ],
  );

  const copyDirectImplementPrompt = useCallback(
    async (override?: HandoffScopeOverride) => {
      const resolved = resolveHandoffData(override);
      if (!resolved || resolved.scoped.isEmpty || !resolved.scoped.prompt) {
        showToast(resolved?.scoped.toastText || 'No screens to hand off.');
        return;
      }
      try {
        await navigator.clipboard.writeText(resolved.scoped.prompt);
        showToast(resolved.scoped.toastText || 'Copied Implement prompt');
      } catch {
        showToast('Copy failed. Use Handoff ▾ to copy manually', { variant: 'error' });
      }
    },
    [resolveHandoffData, showToast],
  );

  return {
    resolveHandoffData,
    copyDirectImplementPrompt,
  };
}
