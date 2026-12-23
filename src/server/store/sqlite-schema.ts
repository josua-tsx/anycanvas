import { randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { isDesignSkillId } from '../../shared/design-skills.js';
import {
  type Artboard,
  type ArtboardSource,
  type ArtboardStatus,
  type ArtboardVersion,
  type Board,
  type BoardBrief,
  type BoardFlowStart,
  type BoardFont,
  type BoardFontFormat,
  type BoardFontStyle,
  type BoardNote,
  type BoardPage,
  type BoardReference,
  type BoardReferenceKind,
  type BoardReferenceRole,
  type BoardReferenceStatus,
  type BoardSection,
  type BoardShare,
  type BoardVersionEntry,
  type BriefFidelity,
  type BriefIntent,
  type BriefStatus,
  type Comment,
  type CommentAuthorType,
  type CommentStatus,
  type CommentTag,
  type Flow,
  type FlowTransition,
  LOCAL_WORKSPACE_ID,
  MAX_FLOW_START_NAME_LENGTH,
  type NoteColor,
  type NoteFontSize,
  type ShareDefaultMode,
  type TweakControl,
  type ViewportPreset,
} from '../../shared/types.js';

export interface BoardRow {
  id: string;
  workspace_id?: string;
  name: string;
  design_md: string;
  linked_design_md_path: string | null;
  tokens_css: string;
  design_skill_id?: string;
  decided_artboard_id: string | null;
  prototype_start_artboard_id: string | null;
  artboard_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ArtboardRow {
  id: string;
  board_id: string;
  page_id?: string | null;
  idempotency_key: string | null;
  title: string;
  html: string;
  tokens_css: string | null;
  tweak_controls_json?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  viewport_preset: string;
  status?: string;
  source_json: string;
  current_version_id: string;
  created_at: string;
  updated_at: string;
}

export interface ArtboardThumbnailRow {
  artboard_id: string;
  render_hash: string;
  asset_key: string;
  width: number;
  height: number;
  bytes: number;
  updated_at: string;
}

export interface ArtboardVersionRow {
  id: string;
  artboard_id: string;
  version_number: number;
  html: string;
  note: string | null;
  source_json: string;
  created_at: string;
}

export type BoardVersionEntryRow = Omit<ArtboardVersionRow, 'html'> & {
  artboard_title: string;
};

export interface CommentRow {
  id: string;
  board_id: string;
  artboard_id: string;
  selector: string;
  element_snippet: string;
  x_pct: number;
  y_pct: number;
  tag: string | null;
  w_pct: number | null;
  h_pct: number | null;
  body: string;
  author_user_id?: string | null;
  author_name?: string | null;
  author_type?: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

export interface BoardShareRow {
  id: string;
  board_id: string;
  token: string;
  enabled: number;
  default_mode: string;
  allow_comments: number;
  allow_canvas?: number;
  start_page_id?: string | null;
  start_flow_start_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BoardBriefRow {
  id: string;
  board_id: string;
  intent: string;
  fidelity: string;
  prompt: string;
  target_artboard_ids: string;
  status: string;
  created_at: string;
  completed_at: string | null;
}

export interface BoardReferenceRow {
  id: string;
  board_id: string;
  filename: string;
  role: string;
  kind: string;
  mime_type: string;
  bytes: number;
  asset_key: string | null;
  extracted_text: string | null;
  preview_asset_keys_json: string;
  status: string;
  status_note: string | null;
  created_at: string;
}

export interface BoardFontRow {
  id: string;
  board_id: string;
  family: string;
  format: string;
  weight: string;
  style: string;
  asset_key: string;
  bytes: number;
  created_at: string;
}

export interface FlowRow {
  id: string;
  board_id: string;
  from_artboard_id: string;
  to_artboard_id: string;
  trigger_selector: string | null;
  trigger_snippet: string | null;
  label: string;
  transition: string;
  created_at: string;
  updated_at: string;
}

function parseSource(sourceJson: string): ArtboardSource {
  try {
    const parsed = JSON.parse(sourceJson) as ArtboardSource;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parseTweakControls(json: string | null | undefined): TweakControl[] {
  if (!json) {
    return [];
  }
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as TweakControl[]) : [];
  } catch {
    return [];
  }
}

export function mapBoard(row: BoardRow): Board {
  return {
    id: row.id,
    workspaceId: row.workspace_id ?? LOCAL_WORKSPACE_ID,
    name: row.name,
    designMd: row.design_md,
    linkedDesignMdPath: row.linked_design_md_path,
    tokensCss: row.tokens_css,
    designSkillId:
      row.design_skill_id && isDesignSkillId(row.design_skill_id) ? row.design_skill_id : 'neutral',
    decidedArtboardId: row.decided_artboard_id ?? null,
    prototypeStartArtboardId: row.prototype_start_artboard_id ?? null,
    ...(row.artboard_count !== undefined ? { artboardCount: Number(row.artboard_count) } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapArtboard(row: ArtboardRow): Artboard {
  return {
    id: row.id,
    boardId: row.board_id,
    ...(row.page_id ? { pageId: row.page_id } : {}),
    idempotencyKey: row.idempotency_key,
    title: row.title,
    html: row.html,
    tokensCss: row.tokens_css,
    tweakControls: parseTweakControls(row.tweak_controls_json),
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    viewportPreset: row.viewport_preset as ViewportPreset,
    status: (row.status === 'decided' ? 'decided' : 'draft') as ArtboardStatus,
    source: parseSource(row.source_json),
    currentVersionId: row.current_version_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapVersion(row: ArtboardVersionRow): ArtboardVersion {
  return {
    id: row.id,
    artboardId: row.artboard_id,
    versionNumber: row.version_number,
    html: row.html,
    note: row.note,
    source: parseSource(row.source_json),
    createdAt: row.created_at,
  };
}

export function mapBoardVersionEntry(row: BoardVersionEntryRow): BoardVersionEntry {
  return {
    id: row.id,
    artboardId: row.artboard_id,
    artboardTitle: row.artboard_title,
    versionNumber: row.version_number,
    note: row.note,
    source: parseSource(row.source_json),
    createdAt: row.created_at,
  };
}

export function mapComment(row: CommentRow): Comment {
  return {
    id: row.id,
    boardId: row.board_id,
    artboardId: row.artboard_id,
    selector: row.selector,
    elementSnippet: row.element_snippet,
    xPct: row.x_pct,
    yPct: row.y_pct,
    tag: (row.tag ?? null) as CommentTag | null,
    wPct: row.w_pct ?? null,
    hPct: row.h_pct ?? null,
    body: row.body,
    authorUserId: row.author_user_id ?? null,
    authorName: row.author_name ?? null,
    authorType: (row.author_type === 'stakeholder'
      ? 'stakeholder'
      : row.author_type === 'member'
        ? 'member'
        : 'owner') as CommentAuthorType,
    status: row.status as CommentStatus,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function mapShareDefaultMode(mode: string): ShareDefaultMode {
  if (mode === 'app' || mode === 'prototype') {
    return mode;
  }
  return 'canvas';
}

export function mapBoardShare(row: BoardShareRow): BoardShare {
  return {
    id: row.id,
    boardId: row.board_id,
    token: row.token,
    enabled: row.enabled === 1,
    defaultMode: mapShareDefaultMode(row.default_mode),
    allowComments: row.allow_comments === 1,
    allowCanvas: row.allow_canvas === 1,
    startPageId: row.start_page_id ?? null,
    startFlowStartId: row.start_flow_start_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapBoardBrief(row: BoardBriefRow): BoardBrief {
  let targetArtboardIds: string[] = [];
  try {
    const parsed = JSON.parse(row.target_artboard_ids) as unknown;
    if (Array.isArray(parsed)) {
      targetArtboardIds = parsed.filter((id): id is string => typeof id === 'string');
    }
  } catch {
    targetArtboardIds = [];
  }
  return {
    id: row.id,
    boardId: row.board_id,
    intent: row.intent as BriefIntent,
    fidelity: row.fidelity as BriefFidelity,
    prompt: row.prompt,
    targetArtboardIds,
    status: row.status as BriefStatus,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
  };
}

export function mapBoardReference(row: BoardReferenceRow): BoardReference {
  return {
    id: row.id,
    boardId: row.board_id,
    filename: row.filename,
    role: row.role as BoardReferenceRole,
    kind: row.kind as BoardReferenceKind,
    mimeType: row.mime_type,
    bytes: row.bytes,
    assetKey: row.asset_key,
    extractedText: row.extracted_text,
    previewAssetKeys: JSON.parse(row.preview_asset_keys_json) as string[],
    status: row.status as BoardReferenceStatus,
    statusNote: row.status_note,
    createdAt: row.created_at,
  };
}

export function mapBoardFont(row: BoardFontRow): BoardFont {
  return {
    id: row.id,
    boardId: row.board_id,
    family: row.family,
    format: row.format as BoardFontFormat,
    weight: row.weight,
    style: row.style as BoardFontStyle,
    assetKey: row.asset_key,
    bytes: row.bytes,
    createdAt: row.created_at,
  };
}

export function mapFlow(row: FlowRow): Flow {
  return {
    id: row.id,
    boardId: row.board_id,
    fromArtboardId: row.from_artboard_id,
    toArtboardId: row.to_artboard_id,
    triggerSelector: row.trigger_selector ?? null,
    triggerSnippet: row.trigger_snippet ?? null,
    label: row.label,
    transition: row.transition as FlowTransition,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface BoardNoteRow {
  id: string;
  board_id: string;
  page_id?: string | null;
  title: string;
  body: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  font_size: string;
  created_at: string;
  updated_at: string;
}

export function mapBoardNote(row: BoardNoteRow): BoardNote {
  return {
    id: row.id,
    boardId: row.board_id,
    ...(row.page_id ? { pageId: row.page_id } : {}),
    title: row.title,
    body: row.body,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    color: row.color as NoteColor,
    fontSize: row.font_size as NoteFontSize,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface BoardSectionRow {
  id: string;
  board_id: string;
  page_id?: string | null;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  created_at: string;
  updated_at: string;
}

export function mapBoardSection(row: BoardSectionRow): BoardSection {
  return {
    id: row.id,
    boardId: row.board_id,
    ...(row.page_id ? { pageId: row.page_id } : {}),
    title: row.title,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface BoardPageRow {
  id: string;
  board_id: string;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
}

export function mapBoardPage(row: BoardPageRow): BoardPage {
  return {
    id: row.id,
    boardId: row.board_id,
    name: row.name,
    position: Number(row.position),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface BoardFlowStartRow {
  id: string;
  board_id: string;
  artboard_id: string;
  artboard_page_id?: string | null;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
}

export function mapBoardFlowStart(row: BoardFlowStartRow): BoardFlowStart {
  return {
    id: row.id,
    boardId: row.board_id,
    artboardId: row.artboard_id,
    ...(row.artboard_page_id ? { pageId: row.artboard_page_id } : {}),
    name: row.name,
    position: Number(row.position),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function initializeSqliteSchema(db: DatabaseSyncType): void {
  const hadFlowStartsTable = Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'board_flow_starts'")
      .get(),
  );

  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA synchronous = NORMAL;
    PRAGMA cache_size = -32000;
    PRAGMA temp_store = MEMORY;
    PRAGMA mmap_size = 134217728;

    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'local',
      name TEXT NOT NULL,
      design_md TEXT NOT NULL,
      linked_design_md_path TEXT,
      tokens_css TEXT NOT NULL,
      design_skill_id TEXT NOT NULL DEFAULT 'neutral',
      decided_artboard_id TEXT,
      prototype_start_artboard_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_pages (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS artboards (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES board_pages(id) ON DELETE CASCADE,
      idempotency_key TEXT,
      title TEXT NOT NULL,
      html TEXT NOT NULL,
      tokens_css TEXT,
      tweak_controls_json TEXT NOT NULL DEFAULT '[]',
      x REAL NOT NULL,
      y REAL NOT NULL,
      width REAL NOT NULL,
      height REAL NOT NULL,
      viewport_preset TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      source_json TEXT NOT NULL,
      current_version_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(board_id, idempotency_key)
    );

    CREATE TABLE IF NOT EXISTS artboard_versions (
      id TEXT PRIMARY KEY,
      artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      html TEXT NOT NULL,
      note TEXT,
      source_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(artboard_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
      selector TEXT NOT NULL,
      element_snippet TEXT NOT NULL,
      x_pct REAL NOT NULL,
      y_pct REAL NOT NULL,
      body TEXT NOT NULL,
      author_user_id TEXT,
      author_name TEXT,
      author_type TEXT NOT NULL DEFAULT 'owner',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS board_references (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      role TEXT NOT NULL,
      kind TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      asset_key TEXT,
      extracted_text TEXT,
      preview_asset_keys_json TEXT NOT NULL,
      status TEXT NOT NULL,
      status_note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_fonts (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      family TEXT NOT NULL,
      format TEXT NOT NULL,
      weight TEXT NOT NULL,
      style TEXT NOT NULL,
      asset_key TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_briefs (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      intent TEXT NOT NULL,
      fidelity TEXT NOT NULL,
      prompt TEXT NOT NULL,
      target_artboard_ids TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS flows (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      from_artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
      to_artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
      trigger_selector TEXT,
      trigger_snippet TEXT,
      label TEXT NOT NULL DEFAULT '',
      transition TEXT NOT NULL DEFAULT 'fade',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_flow_starts (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(board_id, artboard_id)
    );

    CREATE TABLE IF NOT EXISTS board_notes (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES board_pages(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL,
      y REAL NOT NULL,
      width REAL NOT NULL DEFAULT 320,
      height REAL NOT NULL DEFAULT 210,
      color TEXT NOT NULL DEFAULT 'paper',
      font_size TEXT NOT NULL DEFAULT 'md',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS board_sections (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES board_pages(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      width REAL NOT NULL DEFAULT 640,
      height REAL NOT NULL DEFAULT 520,
      color TEXT NOT NULL DEFAULT '#0ea5e9',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_board_pages_board_pos
      ON board_pages(board_id, position, created_at);
    CREATE INDEX IF NOT EXISTS idx_board_references_board ON board_references(board_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_board_fonts_board ON board_fonts(board_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_board_briefs_board_created ON board_briefs(board_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_flows_board ON flows(board_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_board_flow_starts_board_pos
      ON board_flow_starts(board_id, position, created_at);
    CREATE INDEX IF NOT EXISTS idx_board_notes_board_id ON board_notes(board_id);
    CREATE INDEX IF NOT EXISTS idx_board_sections_board_id ON board_sections(board_id);

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT,
      email_verified INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      name_customized INTEGER NOT NULL DEFAULT 0,
      avatar_url TEXT,
      pro_expires_at TEXT,
      pro_source TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      provider_user_id TEXT NOT NULL,
      email TEXT,
      email_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(provider, provider_user_id)
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state_hash TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      nonce_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      return_to TEXT
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'personal',
      plan TEXT NOT NULL DEFAULT 'free',
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      last_refreshed_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS personal_access_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      last_used_at TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_assets (
      workspace_id TEXT NOT NULL,
      asset_key TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(workspace_id, asset_key)
    );

    CREATE TABLE IF NOT EXISTS board_shares (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL UNIQUE REFERENCES boards(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 1,
      default_mode TEXT NOT NULL DEFAULT 'canvas',
      allow_comments INTEGER NOT NULL DEFAULT 0,
      allow_canvas INTEGER NOT NULL DEFAULT 0,
      start_page_id TEXT,
      start_flow_start_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_oauth_accounts_email ON oauth_accounts(email, email_verified);
    CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_pats_user ON personal_access_tokens(user_id, revoked_at);
    CREATE INDEX IF NOT EXISTS idx_pats_workspace ON personal_access_tokens(workspace_id, revoked_at);
    CREATE INDEX IF NOT EXISTS idx_workspace_assets_key ON workspace_assets(asset_key);
    CREATE INDEX IF NOT EXISTS idx_board_shares_token ON board_shares(token);

    CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);

    CREATE TABLE IF NOT EXISTS workspace_invites (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      invited_email TEXT,
      max_uses INTEGER,
      uses_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_workspace_invites_workspace
      ON workspace_invites(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_workspace_invites_token ON workspace_invites(token);

    CREATE TABLE IF NOT EXISTS artboard_thumbnails (
      artboard_id TEXT PRIMARY KEY REFERENCES artboards(id) ON DELETE CASCADE,
      render_hash TEXT NOT NULL,
      asset_key TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      bytes INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_artboard_thumbnails_asset_key
      ON artboard_thumbnails(asset_key);

    CREATE TABLE IF NOT EXISTS support_feedback_reports (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      user_email TEXT,
      workspace_id TEXT,
      workspace_kind TEXT,
      workspace_role TEXT,
      board_id TEXT,
      category TEXT NOT NULL,
      message TEXT NOT NULL,
      page_url TEXT,
      user_agent TEXT,
      screenshot_mime TEXT,
      screenshot_bytes BLOB,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_support_feedback_status_created
      ON support_feedback_reports(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS pro_payment_submissions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_email TEXT,
      plan_code TEXT NOT NULL DEFAULT 'pro_monthly_php',
      amount_php INTEGER NOT NULL DEFAULT 499,
      sender_name TEXT NOT NULL,
      payment_channel TEXT NOT NULL,
      reference_number TEXT NOT NULL,
      reference_number_norm TEXT NOT NULL,
      note TEXT,
      receipt_mime TEXT NOT NULL,
      receipt_bytes BLOB NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      rejection_reason TEXT,
      reviewed_by_user_id TEXT,
      reviewed_at TEXT,
      granted_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pro_payment_submissions_user_created
      ON pro_payment_submissions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pro_payment_submissions_status_created
      ON pro_payment_submissions(status, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pro_payment_submissions_ref_active
      ON pro_payment_submissions(reference_number_norm)
      WHERE status IN ('pending', 'approved');
    CREATE UNIQUE INDEX IF NOT EXISTS idx_pro_payment_submissions_user_pending
      ON pro_payment_submissions(user_id)
      WHERE status = 'pending';
  `);

  const boardCols = db.prepare('PRAGMA table_info(boards)').all() as Array<{ name: string }>;
  if (!boardCols.some((c) => c.name === 'workspace_id')) {
    db.exec("ALTER TABLE boards ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'local';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_boards_workspace ON boards(workspace_id, created_at);');
  if (!boardCols.some((c) => c.name === 'decided_artboard_id')) {
    db.exec('ALTER TABLE boards ADD COLUMN decided_artboard_id TEXT;');
  }
  if (!boardCols.some((c) => c.name === 'prototype_start_artboard_id')) {
    db.exec('ALTER TABLE boards ADD COLUMN prototype_start_artboard_id TEXT;');
  }
  if (!boardCols.some((c) => c.name === 'design_skill_id')) {
    db.exec("ALTER TABLE boards ADD COLUMN design_skill_id TEXT NOT NULL DEFAULT 'neutral';");
  }

  const artboardCols = db.prepare('PRAGMA table_info(artboards)').all() as Array<{ name: string }>;
  if (!artboardCols.some((c) => c.name === 'tweak_controls_json')) {
    db.exec("ALTER TABLE artboards ADD COLUMN tweak_controls_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!artboardCols.some((c) => c.name === 'status')) {
    db.exec("ALTER TABLE artboards ADD COLUMN status TEXT NOT NULL DEFAULT 'draft';");
    db.exec(`
      UPDATE artboards
      SET status = 'decided'
      WHERE id IN (
        SELECT decided_artboard_id FROM boards WHERE decided_artboard_id IS NOT NULL
      );
    `);
  }

  const commentCols = db.prepare('PRAGMA table_info(comments)').all() as Array<{ name: string }>;
  if (!commentCols.some((c) => c.name === 'tag')) {
    db.exec('ALTER TABLE comments ADD COLUMN tag TEXT;');
  }
  if (!commentCols.some((c) => c.name === 'w_pct')) {
    db.exec('ALTER TABLE comments ADD COLUMN w_pct REAL;');
  }
  if (!commentCols.some((c) => c.name === 'h_pct')) {
    db.exec('ALTER TABLE comments ADD COLUMN h_pct REAL;');
  }
  if (!commentCols.some((c) => c.name === 'author_name')) {
    db.exec('ALTER TABLE comments ADD COLUMN author_name TEXT;');
  }
  if (!commentCols.some((c) => c.name === 'author_type')) {
    db.exec("ALTER TABLE comments ADD COLUMN author_type TEXT NOT NULL DEFAULT 'owner';");
  }
  if (!commentCols.some((c) => c.name === 'author_user_id')) {
    db.exec('ALTER TABLE comments ADD COLUMN author_user_id TEXT;');
  }

  const oauthStateCols = db.prepare('PRAGMA table_info(oauth_states)').all() as Array<{
    name: string;
  }>;
  if (!oauthStateCols.some((column) => column.name === 'return_to')) {
    db.exec('ALTER TABLE oauth_states ADD COLUMN return_to TEXT;');
  }

  const workspaceCols = db.prepare('PRAGMA table_info(workspaces)').all() as Array<{
    name: string;
  }>;
  if (!workspaceCols.some((c) => c.name === 'kind')) {
    db.exec("ALTER TABLE workspaces ADD COLUMN kind TEXT NOT NULL DEFAULT 'personal';");
  }
  if (!workspaceCols.some((c) => c.name === 'plan')) {
    db.exec("ALTER TABLE workspaces ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';");
  }
  if (!workspaceCols.some((c) => c.name === 'expires_at')) {
    db.exec('ALTER TABLE workspaces ADD COLUMN expires_at TEXT;');
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_workspaces_guest_expiry ON workspaces(kind, expires_at);',
  );

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'name_customized')) {
    db.exec('ALTER TABLE users ADD COLUMN name_customized INTEGER NOT NULL DEFAULT 0;');
  }
  if (!userCols.some((c) => c.name === 'pro_expires_at')) {
    db.exec('ALTER TABLE users ADD COLUMN pro_expires_at TEXT;');
  }
  if (!userCols.some((c) => c.name === 'pro_source')) {
    db.exec('ALTER TABLE users ADD COLUMN pro_source TEXT;');
  }

  // board_shares migration (one-way, idempotent): add allow_canvas + start targets,
  // and backfill allow_canvas = 1 for pre-existing legacy 'prototype' shares once.
  const boardShareCols = db.prepare('PRAGMA table_info(board_shares)').all() as Array<{
    name: string;
  }>;
  if (!boardShareCols.some((c) => c.name === 'allow_canvas')) {
    db.exec('ALTER TABLE board_shares ADD COLUMN allow_canvas INTEGER NOT NULL DEFAULT 0;');
    db.exec("UPDATE board_shares SET allow_canvas = 1 WHERE default_mode = 'prototype';");
  }
  if (!boardShareCols.some((c) => c.name === 'start_page_id')) {
    db.exec('ALTER TABLE board_shares ADD COLUMN start_page_id TEXT;');
  }
  if (!boardShareCols.some((c) => c.name === 'start_flow_start_id')) {
    db.exec('ALTER TABLE board_shares ADD COLUMN start_flow_start_id TEXT;');
  }

  // Board Pages migration (idempotent): add nullable page_id columns, create Page 1 per board, backfill NULLs.
  if (!artboardCols.some((c) => c.name === 'page_id')) {
    db.exec(
      'ALTER TABLE artboards ADD COLUMN page_id TEXT REFERENCES board_pages(id) ON DELETE CASCADE;',
    );
  }
  const sectionCols = db.prepare('PRAGMA table_info(board_sections)').all() as Array<{
    name: string;
  }>;
  if (!sectionCols.some((c) => c.name === 'page_id')) {
    db.exec(
      'ALTER TABLE board_sections ADD COLUMN page_id TEXT REFERENCES board_pages(id) ON DELETE CASCADE;',
    );
  }
  const noteCols = db.prepare('PRAGMA table_info(board_notes)').all() as Array<{ name: string }>;
  if (!noteCols.some((c) => c.name === 'page_id')) {
    db.exec(
      'ALTER TABLE board_notes ADD COLUMN page_id TEXT REFERENCES board_pages(id) ON DELETE CASCADE;',
    );
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_artboards_board_page ON artboards(board_id, page_id);
    CREATE INDEX IF NOT EXISTS idx_board_sections_board_page ON board_sections(board_id, page_id);
    CREATE INDEX IF NOT EXISTS idx_board_notes_board_page ON board_notes(board_id, page_id);
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    const boardsWithoutPages = db
      .prepare(
        `SELECT id, created_at, updated_at FROM boards
         WHERE id NOT IN (SELECT DISTINCT board_id FROM board_pages)`,
      )
      .all() as Array<{ id: string; created_at: string; updated_at: string }>;
    const insertPageStmt = db.prepare(
      `INSERT INTO board_pages (id, board_id, name, position, created_at, updated_at)
       VALUES (?, ?, 'Page 1', 0, ?, ?)`,
    );
    for (const board of boardsWithoutPages) {
      insertPageStmt.run(randomUUID(), board.id, board.created_at, board.updated_at);
    }

    db.exec(`
      UPDATE artboards
      SET page_id = (
        SELECT bp.id FROM board_pages bp
        WHERE bp.board_id = artboards.board_id
        ORDER BY bp.position ASC, bp.created_at ASC, bp.rowid ASC
        LIMIT 1
      )
      WHERE page_id IS NULL;

      UPDATE board_sections
      SET page_id = (
        SELECT bp.id FROM board_pages bp
        WHERE bp.board_id = board_sections.board_id
        ORDER BY bp.position ASC, bp.created_at ASC, bp.rowid ASC
        LIMIT 1
      )
      WHERE page_id IS NULL;

      UPDATE board_notes
      SET page_id = (
        SELECT bp.id FROM board_pages bp
        WHERE bp.board_id = board_notes.board_id
        ORDER BY bp.position ASC, bp.created_at ASC, bp.rowid ASC
        LIMIT 1
      )
      WHERE page_id IS NULL;
    `);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure.
    }
    throw err;
  }

  // One-time seed of board_flow_starts from legacy boards.prototype_start_artboard_id when table is first created.
  if (!hadFlowStartsTable) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const legacyStarts = db
        .prepare(
          `SELECT b.id AS board_id, b.prototype_start_artboard_id AS artboard_id, a.title AS artboard_title, b.updated_at AS updated_at
           FROM boards b
           INNER JOIN artboards a ON a.id = b.prototype_start_artboard_id AND a.board_id = b.id
           WHERE b.prototype_start_artboard_id IS NOT NULL`,
        )
        .all() as Array<{
        board_id: string;
        artboard_id: string;
        artboard_title: string;
        updated_at: string;
      }>;
      const insertFlowStart = db.prepare(
        `INSERT OR IGNORE INTO board_flow_starts (id, board_id, artboard_id, name, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
      );
      for (const row of legacyStarts) {
        const name = row.artboard_title.trim().slice(0, MAX_FLOW_START_NAME_LENGTH) || 'Flow 1';
        insertFlowStart.run(
          randomUUID(),
          row.board_id,
          row.artboard_id,
          name,
          row.updated_at,
          row.updated_at,
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure.
      }
      throw err;
    }
  }
}
