import { type HandoffArtboard, type HandoffPayload, StoreError } from '../shared/types.js';
import type { CanvasStore } from './store/canvas-store.js';

export interface BuildHandoffInput {
  boardId: string;
  artboardIds?: string[];
}

/**
 * Assembles the structured FR-13 handoff JSON payload for a board and optional subset of artboards.
 */
export async function buildHandoffPayload(
  store: CanvasStore,
  input: BuildHandoffInput,
): Promise<HandoffPayload> {
  const board = await store.getBoard(input.boardId);
  if (!board) {
    throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
  }

  const allArtboards = await store.listArtboards(input.boardId);
  let selectedArtboards = allArtboards;

  if (input.artboardIds !== undefined) {
    const byId = new Map(allArtboards.map((a) => [a.id, a]));
    const seen = new Set<string>();
    selectedArtboards = [];
    for (const id of input.artboardIds) {
      const found = byId.get(id);
      if (!found) {
        throw new StoreError('NOT_FOUND', `Artboard ${id} not found on board ${input.boardId}`);
      }
      if (!seen.has(id)) {
        seen.add(id);
        selectedArtboards.push(found);
      }
    }
  }

  const handoffArtboards: HandoffArtboard[] = await Promise.all(
    selectedArtboards.map(async (artboard) => {
      const currentVersion = await store.getArtboardVersion(artboard.currentVersionId);
      return {
        id: artboard.id,
        title: artboard.title,
        html: artboard.html,
        tokensCss: artboard.tokensCss,
        tweakControls: artboard.tweakControls,
        source: artboard.source,
        versionNumber: currentVersion?.versionNumber ?? 1,
      };
    }),
  );

  const [allResolvedComments, allFlows] = await Promise.all([
    store.listComments(input.boardId, { status: 'resolved' }),
    store.listFlows(input.boardId),
  ]);
  const selectedIds = new Set(selectedArtboards.map((a) => a.id));
  const resolvedComments =
    input.artboardIds !== undefined
      ? allResolvedComments.filter((c) => selectedIds.has(c.artboardId))
      : allResolvedComments;
  const flows =
    input.artboardIds !== undefined
      ? allFlows.filter((f) => selectedIds.has(f.fromArtboardId) && selectedIds.has(f.toArtboardId))
      : allFlows;

  return {
    board,
    designMd: board.designMd,
    tokensCss: board.tokensCss,
    artboards: handoffArtboards,
    resolvedComments,
    flows,
  };
}
