import {
  type Artboard,
  type ArtboardVersion,
  type Board,
  type BoardBrief,
  type BoardFlowStart,
  type BoardFont,
  type BoardNote,
  type BoardPage,
  type BoardPreviewPayload,
  type BoardReference,
  type BoardSection,
  type BoardShare,
  type BoardVersionEntry,
  type BriefStatus,
  type Comment,
  type CommentStatus,
  type CreateArtboardInput,
  type CreateArtboardsBatchInput,
  type CreateArtboardsBatchResult,
  type CreateBoardBriefInput,
  type CreateBoardFlowStartInput,
  type CreateBoardFontInput,
  type CreateBoardInput,
  type CreateBoardNoteInput,
  type CreateBoardPageInput,
  type CreateBoardReferenceInput,
  type CreateBoardSectionInput,
  type CreateCommentInput,
  type CreateFlowInput,
  type Flow,
  LOCAL_WORKSPACE_ID,
  type OrganizeBoardInput,
  type OrganizeBoardResult,
  type ResolveFeedbackBatchInput,
  type ResolveFeedbackBatchResult,
  type StoreChangeEvent,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
  type UpdateBoardBriefInput,
  type UpdateBoardFlowStartInput,
  type UpdateBoardInput,
  type UpdateBoardNoteInput,
  type UpdateBoardPageInput,
  type UpdateBoardSectionInput,
  type UpdateBoardShareInput,
  type UpdateFlowInput,
} from '../../shared/types.js';

export { LOCAL_WORKSPACE_ID };

export type ScopedEntityKind =
  | 'board'
  | 'artboard'
  | 'comment'
  | 'brief'
  | 'reference'
  | 'font'
  | 'flow'
  | 'flow-start'
  | 'note'
  | 'section'
  | 'page';

export interface ListCommentsOptions {
  artboardId?: string;
  status?: CommentStatus;
}

/**
 * Convex-shaped persistence boundary for Open Canvas.
 * All durable state reads, atomic writes, and change subscriptions flow through this contract.
 */
export interface CanvasStore {
  listBoards(workspaceId?: string): Promise<Board[]>;
  getBoard(boardId: string): Promise<Board | null>;
  getBoardPreview(boardId: string): Promise<BoardPreviewPayload | null>;
  createBoard(input: CreateBoardInput): Promise<Board>;
  updateBoard(boardId: string, input: UpdateBoardInput): Promise<Board>;
  deleteBoard(boardId: string): Promise<void>;

  listArtboards(boardId: string): Promise<Artboard[]>;
  getArtboard(artboardId: string): Promise<Artboard | null>;
  createArtboard(input: CreateArtboardInput): Promise<Artboard>;
  createArtboardsBatch(input: CreateArtboardsBatchInput): Promise<CreateArtboardsBatchResult>;
  updateArtboard(artboardId: string, input: UpdateArtboardInput): Promise<Artboard>;
  updateArtboardLayout(artboardId: string, input: UpdateArtboardLayoutInput): Promise<Artboard>;
  deleteArtboard(artboardId: string): Promise<void>;

  listArtboardVersions(artboardId: string): Promise<ArtboardVersion[]>;
  listBoardVersions(boardId: string, limit?: number): Promise<BoardVersionEntry[]>;
  getArtboardVersion(versionId: string): Promise<ArtboardVersion | null>;
  revertArtboardVersion(artboardId: string, versionId: string): Promise<Artboard>;

  listComments(boardId: string, options?: ListCommentsOptions): Promise<Comment[]>;
  getComment(commentId: string): Promise<Comment | null>;
  createComment(input: CreateCommentInput): Promise<Comment>;
  resolveComment(commentId: string): Promise<Comment>;
  reopenComment(commentId: string): Promise<Comment>;
  deleteComment(commentId: string): Promise<void>;
  resolveFeedbackBatch(input: ResolveFeedbackBatchInput): Promise<ResolveFeedbackBatchResult>;

  listBoardBriefs(boardId: string, status?: BriefStatus): Promise<BoardBrief[]>;
  getBoardBrief(briefId: string): Promise<BoardBrief | null>;
  createBoardBrief(input: CreateBoardBriefInput): Promise<BoardBrief>;
  updateBoardBrief(briefId: string, input: UpdateBoardBriefInput): Promise<BoardBrief>;
  deleteBoardBrief(briefId: string): Promise<void>;

  listBoardReferences(boardId: string): Promise<BoardReference[]>;
  getBoardReference(referenceId: string): Promise<BoardReference | null>;
  createBoardReference(input: CreateBoardReferenceInput): Promise<BoardReference>;
  deleteBoardReference(referenceId: string): Promise<void>;

  listBoardFonts(boardId: string): Promise<BoardFont[]>;
  getBoardFont(fontId: string): Promise<BoardFont | null>;
  createBoardFont(input: CreateBoardFontInput): Promise<BoardFont>;
  deleteBoardFont(fontId: string): Promise<void>;

  listFlows(boardId: string): Promise<Flow[]>;
  getFlow(flowId: string): Promise<Flow | null>;
  createFlow(input: CreateFlowInput): Promise<Flow>;
  updateFlow(flowId: string, input: UpdateFlowInput): Promise<Flow>;
  deleteFlow(flowId: string): Promise<void>;

  listBoardFlowStarts(boardId: string): Promise<BoardFlowStart[]>;
  getBoardFlowStart(flowStartId: string): Promise<BoardFlowStart | null>;
  createBoardFlowStart(input: CreateBoardFlowStartInput): Promise<BoardFlowStart>;
  updateBoardFlowStart(
    flowStartId: string,
    input: UpdateBoardFlowStartInput,
  ): Promise<BoardFlowStart>;
  deleteBoardFlowStart(flowStartId: string): Promise<void>;

  listBoardNotes(boardId: string): Promise<BoardNote[]>;
  getBoardNote(noteId: string): Promise<BoardNote | null>;
  createBoardNote(input: CreateBoardNoteInput): Promise<BoardNote>;
  updateBoardNote(noteId: string, input: UpdateBoardNoteInput): Promise<BoardNote>;
  deleteBoardNote(noteId: string): Promise<void>;

  listBoardSections(boardId: string): Promise<BoardSection[]>;
  getBoardSection(sectionId: string): Promise<BoardSection | null>;
  createBoardSection(input: CreateBoardSectionInput): Promise<BoardSection>;
  updateBoardSection(sectionId: string, input: UpdateBoardSectionInput): Promise<BoardSection>;
  deleteBoardSection(sectionId: string): Promise<void>;

  listBoardPages(boardId: string): Promise<BoardPage[]>;
  getBoardPage(pageId: string): Promise<BoardPage | null>;
  createBoardPage(input: CreateBoardPageInput): Promise<BoardPage>;
  updateBoardPage(pageId: string, input: UpdateBoardPageInput): Promise<BoardPage>;
  reorderBoardPages(boardId: string, pageIds: string[]): Promise<BoardPage[]>;
  deleteBoardPage(pageId: string): Promise<void>;
  organizeBoard(input: OrganizeBoardInput): Promise<OrganizeBoardResult>;

  getBoardShare(boardId: string): Promise<BoardShare | null>;
  getBoardShareByToken(token: string): Promise<BoardShare | null>;
  upsertBoardShare(boardId: string, input: UpdateBoardShareInput): Promise<BoardShare>;
  rotateBoardShareToken(boardId: string): Promise<BoardShare>;
  deleteBoardShare(boardId: string): Promise<void>;

  ping(): Promise<void>;
  getBoardWorkspaceId(boardId: string): Promise<string | null>;
  collectBoardAssetKeys(boardId: string): Promise<string[]>;
  collectArtboardAssetKeys(artboardId: string): Promise<string[]>;
  collectPageAssetKeys(pageId: string): Promise<string[]>;
  assertEntityInWorkspace(
    kind: ScopedEntityKind,
    entityId: string,
    workspaceId: string,
  ): Promise<void>;
  subscribe(listener: (event: StoreChangeEvent) => void): () => void;
  close(): void;
}
