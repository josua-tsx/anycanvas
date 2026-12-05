export const MAX_ARTBOARD_HTML_BYTES = 512 * 1024;
export const MAX_DESIGN_MD_BYTES = 256 * 1024;
export const DEFAULT_PORT = 4321;
export const DEFAULT_HOST = '127.0.0.1';
export const AUTO_STAGGER_GAP_PX = 64;
export const DEFAULT_ARTBOARD_HEIGHT = 800;

export const VIEWPORT_WIDTHS = {
  desktop: 1280,
  tablet: 768,
  mobile: 390,
} as const;

export type ViewportPreset = keyof typeof VIEWPORT_WIDTHS;
export type CommentStatus = 'open' | 'resolved';

export interface ArtboardSource {
  agent?: string;
  model?: string;
}

export interface Board {
  id: string;
  name: string;
  designMd: string;
  linkedDesignMdPath: string | null;
  tokensCss: string;
  createdAt: string;
  updatedAt: string;
}

export interface Artboard {
  id: string;
  boardId: string;
  idempotencyKey: string | null;
  title: string;
  html: string;
  tokensCss: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  viewportPreset: ViewportPreset;
  source: ArtboardSource;
  currentVersionId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArtboardVersion {
  id: string;
  artboardId: string;
  versionNumber: number;
  html: string;
  note: string | null;
  source: ArtboardSource;
  createdAt: string;
}

export interface Comment {
  id: string;
  boardId: string;
  artboardId: string;
  selector: string;
  elementSnippet: string;
  xPct: number;
  yPct: number;
  body: string;
  status: CommentStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export type StoreChangeEventType =
  | 'board:changed'
  | 'board:deleted'
  | 'artboard:changed'
  | 'artboard:deleted'
  | 'comment:changed'
  | 'comment:deleted';

export interface StoreChangeEvent {
  type: StoreChangeEventType;
  boardId: string;
  entityId: string;
  timestamp: string;
}

export interface StoreWsMessage {
  type: 'store:event';
  event: StoreChangeEvent;
}

export type StoreErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'PAYLOAD_TOO_LARGE';

export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

export interface CreateBoardInput {
  name: string;
  designMd?: string;
  linkedDesignMdPath?: string | null;
  tokensCss?: string;
}

export interface UpdateBoardInput {
  name?: string;
  designMd?: string;
  linkedDesignMdPath?: string | null;
  tokensCss?: string;
}

export interface CreateArtboardInput {
  boardId: string;
  title: string;
  html: string;
  idempotencyKey?: string | null;
  tokensCss?: string | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  viewportPreset?: ViewportPreset;
  source?: ArtboardSource;
  note?: string | null;
}

export interface UpdateArtboardInput {
  title?: string;
  html?: string;
  tokensCss?: string | null;
  viewportPreset?: ViewportPreset;
  width?: number;
  height?: number;
  source?: ArtboardSource;
  note?: string | null;
}

export interface UpdateArtboardLayoutInput {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  viewportPreset?: ViewportPreset;
}

export interface CreateCommentInput {
  artboardId: string;
  selector: string;
  elementSnippet: string;
  xPct: number;
  yPct: number;
  body: string;
}

export interface HandoffArtboard {
  id: string;
  title: string;
  html: string;
  tokensCss: string | null;
  source: ArtboardSource;
  versionNumber: number;
}

export interface HandoffPayload {
  board: Board;
  designMd: string;
  tokensCss: string;
  artboards: HandoffArtboard[];
  resolvedComments: Comment[];
}

export type CssTokenKind = 'color' | 'length' | 'number' | 'string';

export interface CssTokenEntry {
  name: string;
  value: string;
  kind: CssTokenKind;
  source: 'artboard-style' | 'board-tokens' | 'artboard-tokens';
}

export interface InlineTextPatch {
  selector?: string;
  nodePath?: number[];
  oldText: string;
  newText: string;
}
