import type {
  Artboard,
  ArtboardSource,
  BoardNote,
  BoardSection,
  CreateArtboardInput,
  CreateBoardNoteInput,
  CreateBoardSectionInput,
  CreateFlowInput,
  Flow,
  FlowTransition,
  NoteColor,
  NoteFontSize,
  TweakControl,
  ViewportPreset,
} from '../../shared/types.js';
import type { CanvasSection, CanvasTextNote } from './board-meta.js';

export interface NoteSnapshot {
  pageId?: string;
  title: string;
  body: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: NoteColor;
  fontSize: NoteFontSize;
}

export function snapshotBoardNote(note: BoardNote): NoteSnapshot {
  return {
    ...(note.pageId !== undefined ? { pageId: note.pageId } : {}),
    title: note.title,
    body: note.body,
    x: note.x,
    y: note.y,
    width: note.width,
    height: note.height,
    color: note.color,
    fontSize: note.fontSize,
  };
}

export function noteSnapshotToCreateInput(
  snap: NoteSnapshot,
): Omit<CreateBoardNoteInput, 'boardId'> {
  return {
    ...(snap.pageId !== undefined ? { pageId: snap.pageId } : {}),
    title: snap.title,
    body: snap.body,
    x: snap.x,
    y: snap.y,
    width: snap.width,
    height: snap.height,
    color: snap.color,
    fontSize: snap.fontSize,
  };
}

export interface SectionSnapshot {
  pageId?: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

export function snapshotBoardSection(section: BoardSection): SectionSnapshot {
  return {
    ...(section.pageId !== undefined ? { pageId: section.pageId } : {}),
    title: section.title,
    x: section.x,
    y: section.y,
    width: section.width,
    height: section.height,
    color: section.color,
  };
}

export function sectionSnapshotToCreateInput(
  snap: SectionSnapshot,
): Omit<CreateBoardSectionInput, 'boardId'> {
  return {
    ...(snap.pageId !== undefined ? { pageId: snap.pageId } : {}),
    title: snap.title,
    x: snap.x,
    y: snap.y,
    width: snap.width,
    height: snap.height,
    color: snap.color,
  };
}

export interface FlowSnapshot {
  fromArtboardId: string;
  toArtboardId: string;
  triggerSelector: string | null;
  triggerSnippet: string | null;
  label: string;
  transition: FlowTransition;
}

export function snapshotFlow(flow: Flow): FlowSnapshot {
  return {
    fromArtboardId: flow.fromArtboardId,
    toArtboardId: flow.toArtboardId,
    triggerSelector: flow.triggerSelector,
    triggerSnippet: flow.triggerSnippet,
    label: flow.label,
    transition: flow.transition,
  };
}

export function flowSnapshotToCreateInput(snap: FlowSnapshot): Omit<CreateFlowInput, 'boardId'> {
  return {
    fromArtboardId: snap.fromArtboardId,
    toArtboardId: snap.toArtboardId,
    triggerSelector: snap.triggerSelector,
    triggerSnippet: snap.triggerSnippet,
    label: snap.label,
    transition: snap.transition,
  };
}

export interface ArtboardSnapshot {
  pageId?: string;
  title: string;
  html: string;
  tokensCss: string | null;
  tweakControls: TweakControl[];
  x: number;
  y: number;
  width: number;
  height: number;
  viewportPreset: ViewportPreset;
  source: ArtboardSource;
}

export function snapshotArtboard(artboard: Artboard): ArtboardSnapshot {
  return {
    ...(artboard.pageId !== undefined ? { pageId: artboard.pageId } : {}),
    title: artboard.title,
    html: artboard.html,
    tokensCss: artboard.tokensCss,
    tweakControls: structuredClone(artboard.tweakControls),
    x: artboard.x,
    y: artboard.y,
    width: artboard.width,
    height: artboard.height,
    viewportPreset: artboard.viewportPreset,
    source: { ...artboard.source },
  };
}

export function artboardSnapshotToCreateInput(
  snap: ArtboardSnapshot,
  overrides?: Partial<Omit<CreateArtboardInput, 'boardId'>>,
): Omit<CreateArtboardInput, 'boardId'> {
  return {
    ...(snap.pageId !== undefined ? { pageId: snap.pageId } : {}),
    title: snap.title,
    html: snap.html,
    tokensCss: snap.tokensCss,
    tweakControls: structuredClone(snap.tweakControls),
    x: snap.x,
    y: snap.y,
    width: snap.width,
    height: snap.height,
    viewportPreset: snap.viewportPreset,
    source: { ...snap.source },
    ...overrides,
  };
}

export type HistoryCommand = (
  | {
      type: 'move';
      label: string;
      before: Record<string, { x: number; y: number }>;
      after: Record<string, { x: number; y: number }>;
      sectionsBefore?: CanvasSection[];
      sectionsAfter?: CanvasSection[];
      sectionMove?: {
        sectionId: string;
        before: { x: number; y: number };
        after: { x: number; y: number };
      };
    }
  | {
      type: 'resize';
      label: string;
      artboardId: string;
      before: { width: number; height: number; viewportPreset: ViewportPreset };
      after: { width: number; height: number; viewportPreset: ViewportPreset };
    }
  | {
      type: 'rename';
      label: string;
      artboardId: string;
      beforeTitle: string;
      afterTitle: string;
    }
  | {
      type: 'create';
      label: string;
      artboardId: string;
      snapshot: ArtboardSnapshot;
    }
  | {
      type: 'delete';
      label: string;
      snapshots: Array<{ oldId: string; snapshot: ArtboardSnapshot }>;
      deletedFlows?: Array<{ oldFlowId: string; snapshot: FlowSnapshot }>;
    }
  | {
      type: 'version';
      label: string;
      artboardId: string;
      beforeVersionId: string;
      afterVersionId: string;
    }
  | {
      type: 'tokens';
      label: string;
      scope: 'board' | 'artboard';
      targetId: string;
      beforeCss: string;
      afterCss: string;
      beforeDesignMd?: string;
      afterDesignMd?: string;
    }
  | {
      type: 'tweaks';
      label: string;
      artboardId: string;
      beforeCss: string | null;
      afterCss: string | null;
      beforeTweakControls: TweakControl[];
      afterTweakControls: TweakControl[];
    }
  | {
      type: 'text-notes';
      label: string;
      before: CanvasTextNote[];
      after: CanvasTextNote[];
    }
  | {
      type: 'flow-create';
      label: string;
      flowId: string;
      snapshot: FlowSnapshot;
    }
  | {
      type: 'flow-update';
      label: string;
      flowId: string;
      before: FlowSnapshot;
      after: FlowSnapshot;
    }
  | {
      type: 'flow-delete';
      label: string;
      flowId: string;
      snapshot: FlowSnapshot;
    }
  | {
      type: 'note-create';
      label: string;
      noteId: string;
      snapshot: NoteSnapshot;
    }
  | {
      type: 'note-update';
      label: string;
      noteId: string;
      before: NoteSnapshot;
      after: NoteSnapshot;
    }
  | {
      type: 'note-delete';
      label: string;
      noteId: string;
      snapshot: NoteSnapshot;
    }
  | {
      type: 'section-create';
      label: string;
      sectionId: string;
      snapshot: SectionSnapshot;
    }
  | {
      type: 'section-update';
      label: string;
      sectionId: string;
      before: SectionSnapshot;
      after: SectionSnapshot;
    }
  | {
      type: 'section-delete';
      label: string;
      sectionId: string;
      snapshot: SectionSnapshot;
    }
  | {
      type: 'page-move';
      label: string;
      moves: Array<{ artboardId: string; beforePageId: string; afterPageId: string }>;
    }
) & { entryId?: number };

export interface HistoryStack {
  past: HistoryCommand[];
  future: HistoryCommand[];
}

export const EMPTY_HISTORY: HistoryStack = {
  past: [],
  future: [],
};

let nextHistoryEntryId = 1;

export function allocateHistoryEntryId(): number {
  const id = nextHistoryEntryId;
  nextHistoryEntryId += 1;
  return id;
}

export function getTopHistoryEntryId(stack: HistoryStack): number | undefined {
  return stack.past[stack.past.length - 1]?.entryId;
}

export function canUndoEntryId(stack: HistoryStack, entryId: number): boolean {
  return stack.past[stack.past.length - 1]?.entryId === entryId;
}

export function pushHistory(stack: HistoryStack, cmd: HistoryCommand, max = 50): HistoryStack {
  const tagged: HistoryCommand =
    typeof cmd.entryId === 'number' ? cmd : { ...cmd, entryId: allocateHistoryEntryId() };
  const nextPast = [...stack.past, tagged];
  if (nextPast.length > max) {
    nextPast.splice(0, nextPast.length - max);
  }
  return {
    past: nextPast,
    future: [],
  };
}

/**
 * Replaces references to an old artboard ID with a newly recreated ID (when undoing a delete).
 */
export function remapHistoryArtboardId(
  stack: HistoryStack,
  oldId: string,
  newId: string,
): HistoryStack {
  const remapCmd = (cmd: HistoryCommand): HistoryCommand => {
    switch (cmd.type) {
      case 'move': {
        const before = { ...cmd.before };
        const after = { ...cmd.after };
        if (before[oldId]) {
          before[newId] = before[oldId];
          delete before[oldId];
        }
        if (after[oldId]) {
          after[newId] = after[oldId];
          delete after[oldId];
        }
        return { ...cmd, before, after };
      }
      case 'resize':
      case 'rename':
      case 'create':
      case 'version':
      case 'tweaks':
        return cmd.artboardId === oldId ? { ...cmd, artboardId: newId } : cmd;
      case 'delete':
        return {
          ...cmd,
          snapshots: cmd.snapshots.map((s) => (s.oldId === oldId ? { ...s, oldId: newId } : s)),
          deletedFlows: cmd.deletedFlows?.map((df) => ({
            ...df,
            snapshot: {
              ...df.snapshot,
              fromArtboardId:
                df.snapshot.fromArtboardId === oldId ? newId : df.snapshot.fromArtboardId,
              toArtboardId: df.snapshot.toArtboardId === oldId ? newId : df.snapshot.toArtboardId,
            },
          })),
        };
      case 'tokens':
        return cmd.scope === 'artboard' && cmd.targetId === oldId
          ? { ...cmd, targetId: newId }
          : cmd;
      case 'flow-create':
      case 'flow-delete':
        return {
          ...cmd,
          snapshot: {
            ...cmd.snapshot,
            fromArtboardId:
              cmd.snapshot.fromArtboardId === oldId ? newId : cmd.snapshot.fromArtboardId,
            toArtboardId: cmd.snapshot.toArtboardId === oldId ? newId : cmd.snapshot.toArtboardId,
          },
        };
      case 'flow-update':
        return {
          ...cmd,
          before: {
            ...cmd.before,
            fromArtboardId: cmd.before.fromArtboardId === oldId ? newId : cmd.before.fromArtboardId,
            toArtboardId: cmd.before.toArtboardId === oldId ? newId : cmd.before.toArtboardId,
          },
          after: {
            ...cmd.after,
            fromArtboardId: cmd.after.fromArtboardId === oldId ? newId : cmd.after.fromArtboardId,
            toArtboardId: cmd.after.toArtboardId === oldId ? newId : cmd.after.toArtboardId,
          },
        };
      case 'page-move':
        return {
          ...cmd,
          moves: cmd.moves.map((m) => (m.artboardId === oldId ? { ...m, artboardId: newId } : m)),
        };
      case 'text-notes':
      case 'note-create':
      case 'note-update':
      case 'note-delete':
      case 'section-create':
      case 'section-update':
      case 'section-delete':
        return cmd;
    }
  };
  return {
    past: stack.past.map(remapCmd),
    future: stack.future.map(remapCmd),
  };
}

/**
 * Replaces references to an old flow ID with a newly recreated flow ID (when undoing/redoing flow recreation).
 */
export function remapHistoryFlowId(
  stack: HistoryStack,
  oldFlowId: string,
  newFlowId: string,
): HistoryStack {
  const remapCmd = (cmd: HistoryCommand): HistoryCommand => {
    switch (cmd.type) {
      case 'flow-create':
      case 'flow-update':
      case 'flow-delete':
        return cmd.flowId === oldFlowId ? { ...cmd, flowId: newFlowId } : cmd;
      case 'delete':
        return cmd.deletedFlows
          ? {
              ...cmd,
              deletedFlows: cmd.deletedFlows.map((df) =>
                df.oldFlowId === oldFlowId ? { ...df, oldFlowId: newFlowId } : df,
              ),
            }
          : cmd;
      default:
        return cmd;
    }
  };
  return {
    past: stack.past.map(remapCmd),
    future: stack.future.map(remapCmd),
  };
}

/**
 * Replaces references to an old note ID with a newly recreated note ID (when undoing/redoing note recreation).
 */
export function remapHistoryNoteId(
  stack: HistoryStack,
  oldNoteId: string,
  newNoteId: string,
): HistoryStack {
  const remapCmd = (cmd: HistoryCommand): HistoryCommand => {
    switch (cmd.type) {
      case 'note-create':
      case 'note-update':
      case 'note-delete':
        return cmd.noteId === oldNoteId ? { ...cmd, noteId: newNoteId } : cmd;
      default:
        return cmd;
    }
  };
  return {
    past: stack.past.map(remapCmd),
    future: stack.future.map(remapCmd),
  };
}

/**
 * Replaces references to an old section ID with a newly recreated section ID.
 */
export function remapHistorySectionId(
  stack: HistoryStack,
  oldSectionId: string,
  newSectionId: string,
): HistoryStack {
  const remapCmd = (cmd: HistoryCommand): HistoryCommand => {
    switch (cmd.type) {
      case 'section-create':
      case 'section-update':
      case 'section-delete':
        return cmd.sectionId === oldSectionId ? { ...cmd, sectionId: newSectionId } : cmd;
      case 'move':
        return cmd.sectionMove?.sectionId === oldSectionId
          ? { ...cmd, sectionMove: { ...cmd.sectionMove, sectionId: newSectionId } }
          : cmd;
      default:
        return cmd;
    }
  };
  return {
    past: stack.past.map(remapCmd),
    future: stack.future.map(remapCmd),
  };
}
