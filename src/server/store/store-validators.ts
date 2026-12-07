import {
  type ArtboardSource,
  type BoardFontFormat,
  type BoardFontStyle,
  type BoardReferenceRole,
  type BriefFidelity,
  type BriefIntent,
  type BriefStatus,
  type CommentTag,
  MAX_ARTBOARD_HTML_BYTES,
  MAX_BOARD_TEXT_BYTES,
  MAX_BRIEF_TEXT_BYTES,
  StoreError,
  type ViewportPreset,
} from '../../shared/types.js';

const VALID_REF_ROLES = new Set<BoardReferenceRole>([
  'brand',
  'inspiration',
  'wireframe',
  'spec',
  'tokens',
  'other',
]);
const VALID_FONT_FAMILY_RE = /^[a-zA-Z0-9 _-]{1,80}$/;
const VALID_FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00(?:\s+[1-9]00)?)$/;

const VALID_COMMENT_TAGS = new Set<CommentTag>(['spacing', 'contrast', 'copy', 'layout', 'bug']);
const VALID_BRIEF_INTENTS = new Set<BriefIntent>([
  'explore',
  'wireframe',
  'polish',
  'fix-comments',
  'sync-design-system',
  'custom',
]);
const VALID_BRIEF_FIDELITIES = new Set<BriefFidelity>(['wireframe', 'high-fi']);
const VALID_BRIEF_STATUSES = new Set<BriefStatus>(['pending', 'done']);

export function validateNonEmpty(value: string, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

export function validateHtmlSize(html: string): void {
  if (typeof html !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'html must be a string');
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > MAX_ARTBOARD_HTML_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `Artboard HTML exceeds ${MAX_ARTBOARD_HTML_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
}

export function validateBoardTextSize(value: string, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a string`);
  }
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes > MAX_BOARD_TEXT_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `${fieldName} exceeds ${MAX_BOARD_TEXT_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
  return value;
}

export function validateReferenceRole(role?: BoardReferenceRole): BoardReferenceRole {
  if (role === undefined) {
    return 'other';
  }
  if (!VALID_REF_ROLES.has(role)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid reference role: ${String(role)}`);
  }
  return role;
}

export function validateFontFamily(family: string): string {
  const trimmed = validateNonEmpty(family, 'family');
  if (!VALID_FONT_FAMILY_RE.test(trimmed)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'Font family may only contain letters, numbers, spaces, hyphens, and underscores (1-80 chars).',
    );
  }
  return trimmed;
}

export function validateFontWeight(weight?: string): string {
  if (weight === undefined) {
    return '400';
  }
  const trimmed = validateNonEmpty(weight, 'weight');
  if (!VALID_FONT_WEIGHT_RE.test(trimmed)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Invalid font weight "${weight}". Expected normal, bold, 100-900, or "<min> <max>".`,
    );
  }
  return trimmed;
}

export function validateFontFormat(format: string): BoardFontFormat {
  if (format === 'woff2' || format === 'ttf' || format === 'otf') {
    return format;
  }
  throw new StoreError('VALIDATION_ERROR', `Invalid font format: ${format}`);
}

export function validateFontStyle(style?: string): BoardFontStyle {
  if (style === undefined) {
    return 'normal';
  }
  if (style === 'normal' || style === 'italic') {
    return style;
  }
  throw new StoreError('VALIDATION_ERROR', `Invalid font style: ${style}`);
}

export function validateViewportPreset(preset: string): ViewportPreset {
  if (preset === 'desktop' || preset === 'tablet' || preset === 'mobile') {
    return preset;
  }
  throw new StoreError(
    'VALIDATION_ERROR',
    `Invalid viewportPreset "${preset}". Expected desktop, tablet, or mobile.`,
  );
}

export function validateCommentTag(tag?: CommentTag | null): CommentTag | null {
  if (tag === undefined || tag === null) {
    return null;
  }
  if (!VALID_COMMENT_TAGS.has(tag)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid comment tag: ${String(tag)}`);
  }
  return tag;
}

export function validateFinite(value: number, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a finite number`);
  }
  return value;
}

export function validatePositive(value: number, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a positive number`);
  }
  return value;
}

export function validatePercentCoord(value: number, fieldName: string): number {
  const num = validateFinite(value, fieldName);
  if (num < 0 || num > 100) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be between 0 and 100`);
  }
  return num;
}

export function validateCommentRegion(
  xPct: number,
  yPct: number,
  wPct?: number | null,
  hPct?: number | null,
): { wPct: number | null; hPct: number | null } {
  const hasW = wPct !== undefined && wPct !== null;
  const hasH = hPct !== undefined && hPct !== null;
  if (!hasW && !hasH) {
    return { wPct: null, hPct: null };
  }
  if (hasW !== hasH) {
    throw new StoreError('VALIDATION_ERROR', 'Both wPct and hPct must be provided together');
  }
  const w = validateFinite(wPct as number, 'wPct');
  const h = validateFinite(hPct as number, 'hPct');
  if (w <= 0 || w > 100 || h <= 0 || h > 100) {
    throw new StoreError('VALIDATION_ERROR', 'wPct and hPct must be > 0 and <= 100');
  }
  if (xPct + w > 100.0001 || yPct + h > 100.0001) {
    throw new StoreError('VALIDATION_ERROR', 'Region bounds exceed 100% artboard area');
  }
  const clampedW = Math.min(w, 100 - xPct);
  const clampedH = Math.min(h, 100 - yPct);
  if (clampedW <= 0 || clampedH <= 0) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'wPct and hPct must remain > 0 within artboard bounds',
    );
  }
  return { wPct: clampedW, hPct: clampedH };
}

export function validateBriefIntent(intent: BriefIntent): BriefIntent {
  if (!VALID_BRIEF_INTENTS.has(intent)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid brief intent: ${String(intent)}`);
  }
  return intent;
}

export function validateBriefFidelity(
  fidelity: BriefFidelity | undefined,
  intent: BriefIntent,
): BriefFidelity {
  if (fidelity === undefined) {
    return intent === 'wireframe' ? 'wireframe' : 'high-fi';
  }
  if (!VALID_BRIEF_FIDELITIES.has(fidelity)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid brief fidelity: ${String(fidelity)}`);
  }
  return fidelity;
}

export function validateBriefStatus(status: BriefStatus): BriefStatus {
  if (!VALID_BRIEF_STATUSES.has(status)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid brief status: ${String(status)}`);
  }
  return status;
}

export function validateBriefPrompt(prompt: string): string {
  const trimmed = validateNonEmpty(prompt, 'prompt');
  const bytes = Buffer.byteLength(trimmed, 'utf8');
  if (bytes > MAX_BRIEF_TEXT_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `Brief prompt exceeds ${MAX_BRIEF_TEXT_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
  return trimmed;
}

export function normalizeSource(source?: ArtboardSource): ArtboardSource {
  if (!source) {
    return {};
  }
  const normalized: ArtboardSource = {};
  if (typeof source.agent === 'string' && source.agent.trim().length > 0) {
    normalized.agent = source.agent.trim();
  }
  if (typeof source.model === 'string' && source.model.trim().length > 0) {
    normalized.model = source.model.trim();
  }
  return normalized;
}
