import { useCallback, useEffect, useRef, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import type { CanvasSection } from '../lib/board-meta.js';
import {
  DEFAULT_HANDOFF_PROMPT_EXTRAS,
  type HandoffPromptExtras,
  type HandoffScopeMode,
  resolveInitialHandoffScope,
} from '../lib/handoff-prompt-extras.js';
import { isArtboardInSection } from '../lib/section-geometry.js';

export type HandoffViewMode = 'inspect' | 'bundle';
export type HandoffPromptKind = 'implement' | 'feedback';

export interface OpenHandoffOptions {
  viewMode?: HandoffViewMode;
  scope?: HandoffScopeMode;
  sectionId?: string | null;
  artboardId?: string | null;
}

export interface UseHandoffWorkspaceOptions {
  activeBoardId: string | null;
  artboards: readonly Artboard[];
  sections: readonly CanvasSection[];
  selectedArtboardIds: readonly string[];
  selectedSectionId: string | null;
}

export function useHandoffWorkspace({
  activeBoardId,
  artboards,
  sections,
  selectedArtboardIds,
  selectedSectionId: canvasSelectedSectionId,
}: UseHandoffWorkspaceOptions) {
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [viewMode, setViewMode] = useState<HandoffViewMode>('bundle');
  const [scope, setScope] = useState<HandoffScopeMode>('board');
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [activeArtboardId, setActiveArtboardId] = useState<string | null>(null);
  const [extras, setExtras] = useState<HandoffPromptExtras>(DEFAULT_HANDOFF_PROMPT_EXTRAS);
  const [promptKind, setPromptKind] = useState<HandoffPromptKind>('implement');

  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void activeBoardId;
    setHandoffOpen(false);
    setViewMode('bundle');
    setScope('board');
    setSelectedSectionId(null);
    setActiveArtboardId(null);
    setExtras(DEFAULT_HANDOFF_PROMPT_EXTRAS);
    setPromptKind('implement');
  }, [activeBoardId]);

  const openHandoff = useCallback(
    (options?: OpenHandoffOptions) => {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;

      const explicitOrCanvasSectionId =
        options?.sectionId !== undefined ? options.sectionId : canvasSelectedSectionId;

      const resolvedScope =
        options?.scope ??
        resolveInitialHandoffScope({
          selectedArtboardIds,
          selectedSectionId: explicitOrCanvasSectionId,
          sections,
        });

      const resolvedSectionId = explicitOrCanvasSectionId ?? sections[0]?.id ?? null;

      const resolvedSection =
        resolvedSectionId != null
          ? (sections.find((s) => s.id === resolvedSectionId) ?? null)
          : null;
      const sectionArtboardId = resolvedSection
        ? (artboards.find((a) => isArtboardInSection(a, resolvedSection))?.id ?? null)
        : null;

      const resolvedArtboardId =
        options?.artboardId ??
        selectedArtboardIds[0] ??
        sectionArtboardId ??
        artboards[0]?.id ??
        null;

      setViewMode(options?.viewMode ?? 'bundle');
      setScope(resolvedScope);
      setSelectedSectionId(resolvedSectionId);
      setActiveArtboardId(resolvedArtboardId);
      setPromptKind('implement');
      setHandoffOpen(true);
    },
    [artboards, canvasSelectedSectionId, sections, selectedArtboardIds],
  );

  const closeHandoff = useCallback(() => {
    setHandoffOpen(false);
    const prev = previousFocusRef.current;
    if (prev?.isConnected) {
      window.requestAnimationFrame(() => prev.focus());
    }
  }, []);

  return {
    handoffOpen,
    viewMode,
    setViewMode,
    scope,
    setScope,
    selectedSectionId,
    setSelectedSectionId,
    activeArtboardId,
    setActiveArtboardId,
    extras,
    setExtras,
    promptKind,
    setPromptKind,
    openHandoff,
    closeHandoff,
  };
}
