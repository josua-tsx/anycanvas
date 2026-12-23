import { SECTION_COLOR_IDS } from './section-colors.js';

export const MAX_ARTBOARD_HTML_BYTES = 512 * 1024;
export const MAX_TWEAK_CONTROLS_PER_ARTBOARD = 24;
export const MAX_DESIGN_MD_BYTES = 256 * 1024;
export const MAX_BOARD_TEXT_BYTES = 256 * 1024;
export const MAX_BRIEF_TEXT_BYTES = 16 * 1024;
export const MAX_NOTE_TEXT_BYTES = 16 * 1024;
export const MIN_NOTE_WIDTH = 220;
export const MIN_NOTE_HEIGHT = 140;
export const DEFAULT_NOTE_WIDTH = 320;
export const DEFAULT_NOTE_HEIGHT = 210;
export const MIN_SECTION_WIDTH = 240;
export const MIN_SECTION_HEIGHT = 200;
export const DEFAULT_SECTION_WIDTH = 640;
export const DEFAULT_SECTION_HEIGHT = 520;
export const MAX_SECTION_TITLE_LENGTH = 200;
export const MAX_PAGE_NAME_LENGTH = 120;
export const MAX_FLOW_START_NAME_LENGTH = 120;
export const SECTION_COLORS = SECTION_COLOR_IDS;
export const MAX_FLOWS_PER_BOARD = 100;
export const MAX_BINARY_ASSET_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PREVIEW_PAGES = 5;
export const MAX_SCREENSHOT_HEIGHT_PX = 4096;
export const MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX = 8000;
export const DEFAULT_PORT = 4321;
export const DEFAULT_HOST = '127.0.0.1';
export const LOCAL_WORKSPACE_ID = 'local';

export type RuntimeMode = 'local' | 'cloud';
export type GuestMode = 'standard' | 'open';
export type OAuthProvider = 'github' | 'google';
export type WorkspaceKind = 'personal' | 'guest' | 'team';
export type WorkspacePlan = 'free' | 'pro';
export type WorkspaceRole = 'owner' | 'editor' | 'viewer';
export type ShareDefaultMode = 'canvas' | 'prototype' | 'app';
export type CommentAuthorType = 'owner' | 'member' | 'stakeholder';

export interface PublicRuntimeAuthConfig {
  required: boolean;
  providers: OAuthProvider[];
  guestEnabled: boolean;
  guestMode: GuestMode;
}

export interface PublicRuntimePlansConfig {
  proUpgradeUrl: string | null;
}

export interface PublicRuntimeInvitesConfig {
  emailEnabled: boolean;
}

export interface RuntimeCapabilities {
  localFs: boolean;
  chromiumVision: boolean;
  liveLocalhostSnapshot: boolean;
  cloudCsp: boolean;
}

export interface PublicRuntimeConfig {
  mode: RuntimeMode;
  assetBaseUrl: string | null;
  capabilities: RuntimeCapabilities;
  auth: PublicRuntimeAuthConfig;
  plans: PublicRuntimePlansConfig;
  invites: PublicRuntimeInvitesConfig;
  supportEmail: string | null;
  teams?: {
    maxTeamsPerOwner: number;
  };
}

export interface AuthUser {
  id: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
}

export interface AuthWorkspace {
  id: string;
  ownerUserId: string;
  name: string;
  kind: WorkspaceKind;
  plan: WorkspacePlan;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceUsage {
  boards: number;
  maxBoards: number;
  maxArtboards: number;
  assetBytes: number;
  maxAssetBytes: number;
  activeTokens: number;
  maxTokens: number;
  lifetimeTokensCreated: number;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  kind: WorkspaceKind;
  plan: WorkspacePlan;
  role: WorkspaceRole;
  memberCount: number;
}

export interface WorkspaceMember {
  userId: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  token: string;
  role: 'editor' | 'viewer';
  invitedEmail: string | null;
  maxUses: number | null;
  usesCount: number;
  expiresAt: string;
  createdAt: string;
}

export type InviteViewerKind = 'anonymous' | 'guest' | 'signed-in';

export interface InvitePreviewResponse {
  workspaceName: string;
  role: 'editor' | 'viewer';
  expiresAt: string;
  alreadyMember: boolean;
  viewerKind: InviteViewerKind;
}

export interface InviteErrorResponse {
  error: string;
  code: 'INVITE_INVALID' | 'INVITE_EXPIRED';
  workspaceName?: string;
}

export interface EmailDeliveryStatus {
  attempted: boolean;
  sent: boolean;
  reason?: string;
}

export type PaymentChannel = 'maya' | 'gcash' | 'bank_qrph';
export type PaymentSubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface LatestPaymentSubmission {
  id: string;
  status: 'pending' | 'rejected';
  rejectionReason: string | null;
  createdAt: string;
}

export interface PaymentSubmissionSummary {
  id: string;
  userId: string;
  userName: string;
  userEmail: string | null;
  planCode: string;
  amountPhp: number;
  senderName: string;
  paymentChannel: PaymentChannel;
  referenceNumber: string;
  referenceNumberNorm: string;
  note: string | null;
  receiptMime: string;
  status: PaymentSubmissionStatus;
  rejectionReason: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  grantedUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdminTeamUserSource = 'admin_grant' | 'env_allowlist' | 'legacy_timed';

export interface AdminTeamUser {
  userId: string | null;
  name: string;
  email: string;
  source: AdminTeamUserSource;
  expiresAt: string | null;
}

export interface BillingStatusResponse {
  plan: WorkspacePlan;
  proExpiresAt: string | null;
  mayaQrUrl: string;
  pricePhp: number;
  priceLabel: string;
  submissions: PaymentSubmissionSummary[];
}

export interface AuthMeResponse {
  user: AuthUser;
  workspace: AuthWorkspace;
  usage: WorkspaceUsage;
  role: WorkspaceRole;
  workspaces: WorkspaceSummary[];
  isAdmin: boolean;
  proExpiresAt: string | null;
  latestPaymentSubmission: LatestPaymentSubmission | null;
}

export type SupportFeedbackCategory = 'bug' | 'feature' | 'support';
export type SupportFeedbackStatus = 'open' | 'resolved';

export interface SupportFeedbackSummary {
  id: string;
  userId: string | null;
  userEmail: string | null;
  workspaceId: string | null;
  workspaceKind: string | null;
  workspaceRole: string | null;
  boardId: string | null;
  category: SupportFeedbackCategory;
  message: string;
  pageUrl: string | null;
  userAgent: string | null;
  hasScreenshot: boolean;
  screenshotMime: string | null;
  status: SupportFeedbackStatus;
  createdAt: string;
}

export interface PersonalAccessTokenSummary {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdByUserId?: string;
  createdByName?: string;
}

export interface CreatePersonalAccessTokenResponse {
  token: string;
  summary: PersonalAccessTokenSummary;
}
export const AUTO_STAGGER_GAP_PX = 64;
export const DEFAULT_ARTBOARD_HEIGHT = 800;

export const VIEWPORT_WIDTHS = {
  desktop: 1280,
  tablet: 768,
  mobile: 390,
} as const;

export const VIEWPORT_HEIGHTS = {
  desktop: 800,
  tablet: 1024,
  mobile: 844,
} as const;

export type ViewportPreset = keyof typeof VIEWPORT_WIDTHS;
export type ArtboardStatus = 'draft' | 'decided';
export type CommentStatus = 'open' | 'resolved';
export type CommentTag = 'spacing' | 'contrast' | 'copy' | 'layout' | 'bug';
export type BriefIntent =
  | 'explore'
  | 'wireframe'
  | 'polish'
  | 'fix-comments'
  | 'sync-design-system'
  | 'custom';
export type BriefFidelity = 'wireframe' | 'high-fi';
export type BriefStatus = 'pending' | 'done';

export interface ArtboardSource {
  agent?: string;
  model?: string;
}

export type DesignSkillId =
  | 'neutral'
  | 'apple-hig'
  | 'precision-saas'
  | 'editorial-swiss'
  | 'warm-craft'
  | 'bold-brutalist'
  | 'mobile-native';

export type DesignSkillMode = 'neutral' | 'curated';

export interface Board {
  id: string;
  workspaceId?: string;
  name: string;
  designMd: string;
  linkedDesignMdPath: string | null;
  tokensCss: string;
  designSkillId: DesignSkillId;
  decidedArtboardId: string | null;
  prototypeStartArtboardId: string | null;
  artboardCount?: number;
  previewThumbnailUrl?: string | null;
  previewArtboardId?: string | null;
  previewWidth?: number | null;
  previewHeight?: number | null;
  previewStale?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type TweakControlTarget =
  | { type: 'css-var'; name: string }
  | { type: 'data-attr'; name: string };

export interface TweakControlBase {
  id: string;
  label: string;
  group?: string;
  target: TweakControlTarget;
  value: string;
  defaultValue: string;
}

export interface SliderTweakControl extends TweakControlBase {
  kind: 'slider';
  min: number;
  max: number;
  step: number;
  unit?: string;
}

export interface ColorTweakControl extends TweakControlBase {
  kind: 'color';
}

export interface SelectTweakControl extends TweakControlBase {
  kind: 'select';
  options: Array<{ label: string; value: string }>;
}

export interface ToggleTweakControl extends TweakControlBase {
  kind: 'toggle';
  onValue: string;
  offValue: string;
}

export type TweakControl =
  | SliderTweakControl
  | ColorTweakControl
  | SelectTweakControl
  | ToggleTweakControl;

export interface Artboard {
  id: string;
  boardId: string;
  pageId?: string;
  idempotencyKey: string | null;
  title: string;
  html: string;
  tokensCss: string | null;
  tweakControls: TweakControl[];
  x: number;
  y: number;
  width: number;
  height: number;
  viewportPreset: ViewportPreset;
  status: ArtboardStatus;
  source: ArtboardSource;
  currentVersionId: string;
  thumbnailUrl?: string | null;
  thumbnailRenderHash?: string | null;
  thumbnailStale?: boolean;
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

export type BoardVersionEntry = Omit<ArtboardVersion, 'html'> & {
  artboardTitle: string;
};

export interface Comment {
  id: string;
  boardId: string;
  artboardId: string;
  selector: string;
  elementSnippet: string;
  xPct: number;
  yPct: number;
  tag: CommentTag | null;
  wPct: number | null;
  hPct: number | null;
  body: string;
  authorUserId: string | null;
  authorName: string | null;
  authorType: CommentAuthorType;
  status: CommentStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export interface BoardBrief {
  id: string;
  boardId: string;
  intent: BriefIntent;
  fidelity: BriefFidelity;
  prompt: string;
  targetArtboardIds: string[];
  status: BriefStatus;
  createdAt: string;
  completedAt: string | null;
}

export type AgentActivityStatus = 'idle' | 'ready' | 'creating';

export interface AgentActivityEvent {
  id: string;
  sessionId: string | null;
  toolName: string;
  action?: string | null;
  screenTitles?: string[];
  totalScreens?: number | null;
  agentName: string | null;
  boardId: string | null;
  artboardId: string | null;
  summary: string;
  status: 'running' | 'ok' | 'error';
  startedAt: string;
  finishedAt: string | null;
}

export interface AgentActivitySnapshot {
  status: AgentActivityStatus;
  activeCount: number;
  sessionCount: number;
  sessionStartedAt: string | null;
  agentName: string | null;
  toolName: string | null;
  boardId: string | null;
  artboardId: string | null;
  lastActiveAt: string | null;
  lastError: string | null;
  waitingUntil?: string | null;
  recentEvents: AgentActivityEvent[];
}

export type StoreChangeEventType =
  | 'board:changed'
  | 'board:deleted'
  | 'artboard:changed'
  | 'artboard:layout'
  | 'artboard:deleted'
  | 'comment:changed'
  | 'comment:deleted'
  | 'brief:changed'
  | 'brief:deleted'
  | 'reference:changed'
  | 'reference:deleted'
  | 'font:changed'
  | 'font:deleted'
  | 'flow:changed'
  | 'flow:deleted'
  | 'flow-start:changed'
  | 'flow-start:deleted'
  | 'note:created'
  | 'note:updated'
  | 'note:deleted'
  | 'section:created'
  | 'section:updated'
  | 'section:deleted'
  | 'page:created'
  | 'page:updated'
  | 'page:deleted';

export interface ArtboardLayoutDelta {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportPreset: ViewportPreset;
  updatedAt: string;
}

export interface StoreChangeEvent {
  type: StoreChangeEventType;
  boardId: string;
  entityId: string;
  timestamp: string;
  workspaceId?: string;
  layout?: ArtboardLayoutDelta;
}

export interface StoreWsArtboardPayload {
  event: StoreChangeEvent;
  artboard?: Artboard;
  compiledCss?: string;
}

export interface StoreWsMessage {
  type: 'store:event';
  event: StoreChangeEvent;
  /** Optional committed artboard snapshot for zero-round-trip client sync. */
  artboard?: Artboard;
  /** Optional already-cached compiled Tailwind CSS for `artboard.currentVersionId`. */
  compiledCss?: string;
}

export interface StoreWsBatchMessage {
  type: 'artboards:batch';
  boardId: string;
  items: StoreWsArtboardPayload[];
}

export interface AgentActivityWsMessage {
  type: 'agent:activity';
  activity: AgentActivitySnapshot;
}

export interface BoardPresenceUser {
  userId: string;
  name: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  editingArtboardId: string | null;
}

export interface PresenceStateWsMessage {
  type: 'presence:state';
  boardId: string;
  users: BoardPresenceUser[];
}

export interface PresenceUpdateWsClientMessage {
  type: 'presence:update';
  boardId: string | null;
  editingArtboardId: string | null;
}

export interface ThumbnailReadyWsMessage {
  type: 'thumbnail:ready';
  boardId: string;
  artboardId: string;
  thumbnailUrl: string;
  renderHash: string;
  isBoardCover: boolean;
}

export type WsServerMessage =
  | StoreWsMessage
  | StoreWsBatchMessage
  | AgentActivityWsMessage
  | PresenceStateWsMessage
  | ThumbnailReadyWsMessage;

export type StoreErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'QUOTA_EXCEEDED'
  | 'RATE_LIMITED'
  | 'FORBIDDEN';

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
  workspaceId?: string;
  maxBoards?: number;
  designMd?: string;
  linkedDesignMdPath?: string | null;
  tokensCss?: string;
  designSkillId?: DesignSkillId;
}

export interface UpdateBoardInput {
  name?: string;
  designMd?: string;
  linkedDesignMdPath?: string | null;
  tokensCss?: string;
  designSkillId?: DesignSkillId;
  decidedArtboardId?: string | null;
  prototypeStartArtboardId?: string | null;
}

export interface CreateArtboardInput {
  boardId: string;
  pageId?: string;
  title: string;
  html: string;
  idempotencyKey?: string | null;
  maxArtboards?: number;
  tokensCss?: string | null;
  tweakControls?: TweakControl[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  viewportPreset?: ViewportPreset;
  sectionId?: string;
  status?: ArtboardStatus;
  source?: ArtboardSource;
  note?: string | null;
}

export interface CreateArtboardsBatchScreenInput {
  ref?: string;
  title: string;
  html: string;
  idempotencyKey?: string | null;
  tokensCss?: string | null;
  tweakControls?: TweakControl[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  viewportPreset?: ViewportPreset;
  status?: ArtboardStatus;
  source?: ArtboardSource;
  note?: string | null;
}

export interface CreateArtboardsBatchFlowInput {
  fromRef?: string;
  fromArtboardId?: string;
  toRef?: string;
  toArtboardId?: string;
  triggerSelector?: string;
  triggerSnippet?: string;
  label?: string;
  transition?: string;
}

export interface CreateArtboardsBatchInput {
  boardId: string;
  pageId?: string;
  sectionId?: string;
  screens: CreateArtboardsBatchScreenInput[];
  flows?: CreateArtboardsBatchFlowInput[];
  prototypeStartRef?: string;
  decidedRef?: string;
  maxArtboards?: number;
}

export interface CreateArtboardsBatchResult {
  artboards: Artboard[];
  reusedArtboardIds: string[];
  flows: Flow[];
  board: Board;
}

export interface UpdateArtboardInput {
  title?: string;
  pageId?: string;
  html?: string;
  edits?: Array<{ oldText: string; newText: string; replaceAll?: boolean }>;
  tokensCss?: string | null;
  tweakControls?: TweakControl[] | null;
  viewportPreset?: ViewportPreset;
  width?: number;
  height?: number;
  status?: ArtboardStatus;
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
  tag?: CommentTag | null;
  wPct?: number | null;
  hPct?: number | null;
  body: string;
  authorUserId?: string | null;
  authorName?: string | null;
  authorType?: CommentAuthorType;
  maxOpenComments?: number;
}

export interface CreateBoardBriefInput {
  boardId: string;
  intent: BriefIntent;
  fidelity?: BriefFidelity;
  prompt: string;
  targetArtboardIds?: string[];
}

export interface UpdateBoardBriefInput {
  status?: BriefStatus;
  prompt?: string;
}

export interface ResolveFeedbackBatchInput {
  commentIds?: string[];
  briefIds?: string[];
}

export interface ResolveFeedbackBatchResult {
  resolvedCommentIds: string[];
  completedBriefIds: string[];
}

export type HandoffArtboardRole = 'target' | 'responsive-reference';

export interface HandoffArtboardPreview {
  filename?: string;
  reason?: string;
}

export interface HandoffArtboard {
  id: string;
  title: string;
  status: ArtboardStatus;
  html: string;
  tokensCss: string | null;
  tweakControls: TweakControl[];
  source: ArtboardSource;
  versionNumber: number;
  versionId: string;
  width: number;
  height: number;
  viewportPreset: ViewportPreset;
  role: HandoffArtboardRole;
  referenceFor: string[];
  preview?: HandoffArtboardPreview;
}

export type FlowTransition = 'instant' | 'fade' | 'slide-left';

export interface Flow {
  id: string;
  boardId: string;
  fromArtboardId: string;
  toArtboardId: string;
  triggerSelector: string | null;
  triggerSnippet: string | null;
  label: string;
  transition: FlowTransition;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFlowInput {
  boardId: string;
  fromArtboardId: string;
  toArtboardId: string;
  triggerSelector?: string | null;
  triggerSnippet?: string | null;
  label?: string;
  transition?: FlowTransition;
}

export interface UpdateFlowInput {
  toArtboardId?: string;
  triggerSelector?: string | null;
  triggerSnippet?: string | null;
  label?: string;
  transition?: FlowTransition;
}

export interface BoardFlowStart {
  id: string;
  boardId: string;
  artboardId: string;
  pageId?: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBoardFlowStartInput {
  boardId: string;
  artboardId: string;
  name?: string;
  position?: number;
}

export interface UpdateBoardFlowStartInput {
  name?: string;
  position?: number;
}

export type HandoffAssetSourceKind = 'upload' | 'data-uri';

export interface HandoffAsset {
  filename: string;
  mimeType: string;
  sourceKind: HandoffAssetSourceKind;
  url: string;
  filePath?: string;
  bytes: number;
  sha256: string;
  referencedBy: string[];
}

export interface HandoffPreviewMeta {
  artboardId: string;
  title: string;
  filename: string;
  mimeType: string;
  bytes: number;
}

export type HandoffStatusFilter = 'decided' | 'all';

export interface HandoffScope {
  mode: 'selection' | 'section' | 'page' | 'board';
  sectionId?: string;
  sectionTitle?: string;
  pageId?: string;
  pageName?: string;
  status: HandoffStatusFilter;
  fallbackToDrafts: boolean;
}

export interface HandoffPayload {
  board: Board;
  designMd: string;
  tokensCss: string;
  notes: BoardNote[];
  sections: BoardSection[];
  assets: HandoffAsset[];
  handoffChecklist: string[];
  scope: HandoffScope;
  warnings: string[];
  artboards: HandoffArtboard[];
  resolvedComments: Comment[];
  flows: Flow[];
  previews?: HandoffPreviewMeta[];
}

export type CssTokenKind = 'color' | 'length' | 'number' | 'string';

export interface CssTokenEntry {
  name: string;
  value: string;
  kind: CssTokenKind;
  source: 'artboard-style' | 'artboard-tweak-defaults' | 'board-tokens' | 'artboard-tokens';
}

export interface InlineTextPatch {
  selector?: string;
  nodePath?: number[];
  oldText: string;
  newText: string;
}

export type DesignSystemApplyMode = 'merge' | 'replace';

export interface DesignPreset {
  id: string;
  name: string;
  summary: string;
  defaultViewport: ViewportPreset;
  defaultHeight: number;
  designMd: string;
  tokensCss: string;
}

export interface DesignSkill extends DesignPreset {
  id: DesignSkillId;
  skillMode: DesignSkillMode;
  palettePreview: readonly string[];
  fontPairing: string;
}

export interface CodebaseScanResult {
  rootPath: string;
  scannedFiles: string[];
  detectedStack: string[];
  designMd: string;
  tokensCss: string;
  tokenCount: number;
  warnings: string[];
}

export interface PromotedSystemPreview {
  designMd: string;
  tokensCss: string;
  tokenCount: number;
}

export type BoardReferenceRole =
  | 'brand'
  | 'inspiration'
  | 'wireframe'
  | 'spec'
  | 'tokens'
  | 'other';

export type BoardReferenceKind = 'image' | 'pdf' | 'doc';
export type BoardReferenceStatus = 'ready' | 'degraded';

export interface BoardReference {
  id: string;
  boardId: string;
  filename: string;
  role: BoardReferenceRole;
  kind: BoardReferenceKind;
  mimeType: string;
  bytes: number;
  assetKey: string | null;
  extractedText: string | null;
  previewAssetKeys: string[];
  status: BoardReferenceStatus;
  statusNote: string | null;
  createdAt: string;
}

export interface CreateBoardReferenceInput {
  boardId: string;
  filename: string;
  role?: BoardReferenceRole;
  kind: BoardReferenceKind;
  mimeType: string;
  bytes: number;
  assetKey?: string | null;
  extractedText?: string | null;
  previewAssetKeys?: string[];
  status?: BoardReferenceStatus;
  statusNote?: string | null;
}

export type BoardFontFormat = 'woff2' | 'ttf' | 'otf';
export type BoardFontStyle = 'normal' | 'italic';

export interface BoardFont {
  id: string;
  boardId: string;
  family: string;
  format: BoardFontFormat;
  weight: string;
  style: BoardFontStyle;
  assetKey: string;
  bytes: number;
  createdAt: string;
}

export interface CreateBoardFontInput {
  boardId: string;
  family: string;
  format: BoardFontFormat;
  weight?: string;
  style?: BoardFontStyle;
  assetKey: string;
  bytes: number;
}

export type AuditSeverity = 'error' | 'warn';

export type AuditRuleId =
  | 'LOW_CONTRAST_LITERAL'
  | 'LOW_CONTRAST_COMPUTED'
  | 'LOREM_IPSUM'
  | 'MISSING_ALT'
  | 'BROKEN_IMAGE'
  | 'HORIZONTAL_OVERFLOW'
  | 'RUNTIME_ERROR'
  | 'HARDCODED_COLOR'
  | 'AI_SLOP_GRADIENT'
  | 'CLICHE_FONT'
  | 'MISSING_TOKENS'
  | 'DECORATIVE_MINI_DOT'
  | 'UNSEMANTIC_HEADING_OR_EMPTY'
  | 'GENERIC_AI_CLICHE_COPY'
  | 'EXCESSIVE_GLOW_OR_GLASS'
  | 'CLIPPED_TEXT'
  | 'OCCLUDED_TEXT'
  | 'VIEWPORT_UNDERFILL'
  | 'FLAT_TYPOGRAPHY';

export interface AuditIssue {
  ruleId: AuditRuleId;
  severity: AuditSeverity;
  message: string;
  selector?: string;
  fixHint: string;
}

export interface DomAuditMetrics {
  horizontalOverflowPx: number;
  clippedSelectors: string[];
  occludedSelectors?: string[];
  lowContrastSelectors: Array<{
    selector: string;
    ratio: number;
    required: number;
    textSnippet?: string;
  }>;
  brokenImages: string[];
  runtimeErrors: string[];
  contentFillRatio?: number;
  typographyScaleRatio?: number;
}

export interface ArtboardAuditReport {
  score: number;
  mode: 'static' | 'chromium' | 'static_fallback';
  issues: AuditIssue[];
  domMetrics?: DomAuditMetrics;
  fallbackReason?: string;
}

export type NoteColor = 'paper' | 'cream' | 'sky' | 'mint';
export type NoteFontSize = 'sm' | 'md' | 'lg';

export interface BoardNote {
  id: string;
  boardId: string;
  pageId?: string;
  title: string;
  body: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: NoteColor;
  fontSize: NoteFontSize;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBoardNoteInput {
  boardId: string;
  pageId?: string;
  title?: string;
  body?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  color?: NoteColor;
  fontSize?: NoteFontSize;
}

export interface UpdateBoardNoteInput {
  pageId?: string;
  title?: string;
  body?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color?: NoteColor;
  fontSize?: NoteFontSize;
}

export interface BoardSection {
  id: string;
  boardId: string;
  pageId?: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBoardSectionInput {
  id?: string;
  boardId: string;
  pageId?: string;
  title: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  color?: string;
}

export interface UpdateBoardSectionInput {
  pageId?: string;
  title?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color?: string;
}

export interface BoardPage {
  id: string;
  boardId: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBoardPageInput {
  boardId: string;
  name: string;
  position?: number;
}

export interface UpdateBoardPageInput {
  name?: string;
  position?: number;
}

export interface OrganizeBoardSectionInput {
  title: string;
  color?: string;
  artboardIds: string[];
}

export interface OrganizeBoardInput {
  boardId: string;
  pageId?: string;
  sections: OrganizeBoardSectionInput[];
}

export interface OrganizeBoardResult {
  page: BoardPage;
  sections: BoardSection[];
  artboards: Artboard[];
}

export interface BoardShare {
  id: string;
  boardId: string;
  token: string;
  enabled: boolean;
  defaultMode: ShareDefaultMode;
  allowComments: boolean;
  allowCanvas: boolean;
  startPageId: string | null;
  startFlowStartId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateBoardShareInput {
  enabled?: boolean;
  defaultMode?: ShareDefaultMode;
  allowComments?: boolean;
  allowCanvas?: boolean;
  startPageId?: string | null;
  startFlowStartId?: string | null;
}

export interface SharedBoardPayload {
  share: {
    defaultMode: ShareDefaultMode;
    allowComments: boolean;
    allowCanvas: boolean;
    startPageId: string | null;
    startFlowStartId: string | null;
  };
  board: {
    id: string;
    name: string;
    tokensCss: string;
    prototypeStartArtboardId: string | null;
  };
  pages: BoardPage[];
  flowStarts: BoardFlowStart[];
  artboards: Artboard[];
  flows: Flow[];
  sections: BoardSection[];
  fonts: BoardFont[];
  comments: Comment[];
  viewerName: string | null;
}

export interface CreateSharedCommentInput {
  artboardId: string;
  authorName: string;
  selector: string;
  elementSnippet: string;
  xPct: number;
  yPct: number;
  tag?: CommentTag | null;
  wPct?: number | null;
  hPct?: number | null;
  body: string;
}

export interface BoardPreviewPayload {
  artboard: {
    id: string;
    title: string;
    width: number;
    height: number;
    html: string;
    tokensCss: string;
    tweakControls: TweakControl[];
  };
  boardTokensCss: string;
  boardFonts: BoardFont[];
}
