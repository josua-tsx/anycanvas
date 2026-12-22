import {
  type ArtboardSource,
  type ArtboardStatus,
  type BoardFontFormat,
  type BoardFontStyle,
  type BoardReferenceRole,
  type BriefFidelity,
  type BriefIntent,
  type BriefStatus,
  type CommentTag,
  type FlowTransition,
  MAX_ARTBOARD_HTML_BYTES,
  MAX_BOARD_TEXT_BYTES,
  MAX_BRIEF_TEXT_BYTES,
  MAX_FLOW_START_NAME_LENGTH,
  MAX_NOTE_TEXT_BYTES,
  MAX_PAGE_NAME_LENGTH,
  MAX_SECTION_TITLE_LENGTH,
  MAX_TWEAK_CONTROLS_PER_ARTBOARD,
  MIN_NOTE_HEIGHT,
  MIN_NOTE_WIDTH,
  MIN_SECTION_HEIGHT,
  MIN_SECTION_WIDTH,
  type NoteColor,
  type NoteFontSize,
  StoreError,
  type TweakControl,
  type TweakControlTarget,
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
const VALID_FLOW_TRANSITIONS = new Set<FlowTransition>(['instant', 'fade', 'slide-left']);
const MAX_FLOW_LABEL_LENGTH = 120;
const MAX_FLOW_SELECTOR_LENGTH = 512;
const MAX_FLOW_SNIPPET_LENGTH = 120;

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

export function validateFlowTransition(transition?: FlowTransition): FlowTransition {
  if (transition === undefined) {
    return 'fade';
  }
  if (!VALID_FLOW_TRANSITIONS.has(transition)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Invalid flow transition "${String(transition)}". Expected instant, fade, or slide-left.`,
    );
  }
  return transition;
}

export function validateFlowLabel(label?: string): string {
  if (label === undefined) {
    return '';
  }
  if (typeof label !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'label must be a string');
  }
  const trimmed = label.trim();
  if (trimmed.length > MAX_FLOW_LABEL_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `label must be at most ${MAX_FLOW_LABEL_LENGTH} characters`,
    );
  }
  return trimmed;
}

export function validateFlowTriggerSelector(selector?: string | null): string | null {
  if (selector === undefined || selector === null) {
    return null;
  }
  if (typeof selector !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'triggerSelector must be a string or null');
  }
  const trimmed = selector.trim();
  if (trimmed.length === 0) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'triggerSelector must be a non-empty string when provided',
    );
  }
  if (trimmed.length > MAX_FLOW_SELECTOR_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `triggerSelector must be at most ${MAX_FLOW_SELECTOR_LENGTH} characters`,
    );
  }
  return trimmed;
}

export function validateFlowTriggerSnippet(snippet?: string | null): string | null {
  if (snippet === undefined || snippet === null) {
    return null;
  }
  if (typeof snippet !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'triggerSnippet must be a string or null');
  }
  const trimmed = snippet.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.slice(0, MAX_FLOW_SNIPPET_LENGTH);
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

const CSS_VAR_NAME_RE = /^--[a-zA-Z0-9_-]+$/;
const DATA_ATTR_NAME_RE = /^data-[a-z0-9-]+$/;
const RESERVED_DATA_ATTR_PREFIX = 'data-open-canvas-';
const CSS_VAR_FORBIDDEN_RE = /[;{}\r\n]/;
const SLIDER_UNIT_RE = /^[a-zA-Z%]{1,8}$/;
const SLIDER_NUMBER_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
export const TWEAK_CONTROL_SHAPE_HINT =
  'Expected { id, label, kind: "slider"|"color"|"select"|"toggle", target: { type: "css-var"|"data-attr", name }, value, defaultValue, ... }';

function validateCssVarValue(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a non-empty string`);
  }
  if (CSS_VAR_FORBIDDEN_RE.test(value)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `${fieldName} cannot contain ';', '{', '}', or newline characters`,
    );
  }
  return validateNonEmpty(value, fieldName);
}

function validateControlTarget(raw: unknown, index: number): TweakControlTarget {
  if (!raw || typeof raw !== 'object') {
    throw new StoreError(
      'VALIDATION_ERROR',
      `tweakControls[${index}].target must be an object (${TWEAK_CONTROL_SHAPE_HINT})`,
    );
  }
  const obj = raw as Record<string, unknown>;
  if (obj.type === 'css-var') {
    if (typeof obj.name !== 'string' || !CSS_VAR_NAME_RE.test(obj.name)) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `tweakControls[${index}].target.name must match /^--[a-zA-Z0-9_-]+$/`,
      );
    }
    return { type: 'css-var', name: obj.name };
  }
  if (obj.type === 'data-attr') {
    if (
      typeof obj.name !== 'string' ||
      !DATA_ATTR_NAME_RE.test(obj.name) ||
      obj.name.startsWith(RESERVED_DATA_ATTR_PREFIX)
    ) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `tweakControls[${index}].target.name must match /^data-[a-z0-9-]+$/ and not start with "${RESERVED_DATA_ATTR_PREFIX}"`,
      );
    }
    return { type: 'data-attr', name: obj.name };
  }
  throw new StoreError(
    'VALIDATION_ERROR',
    `tweakControls[${index}].target.type must be 'css-var' or 'data-attr' (${TWEAK_CONTROL_SHAPE_HINT})`,
  );
}

function parseSliderNumericValue(
  raw: unknown,
  unit: string | undefined,
  min: number,
  max: number,
  fieldName: string,
): string {
  if (typeof raw !== 'string') {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a string`);
  }
  const suffix = unit ?? '';
  if (suffix && !raw.endsWith(suffix)) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must end with unit "${suffix}"`);
  }
  const numPart = suffix ? raw.slice(0, raw.length - suffix.length) : raw;
  if (!SLIDER_NUMBER_RE.test(numPart)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `${fieldName} must be "<number>${suffix}" (got "${raw}")`,
    );
  }
  const parsed = Number(numPart);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `${fieldName} numeric value ${parsed} must be within [${min}, ${max}]`,
    );
  }
  return raw;
}

export function validateTweakControls(controls: unknown): TweakControl[] {
  if (!Array.isArray(controls)) {
    throw new StoreError('VALIDATION_ERROR', 'tweakControls must be an array');
  }
  if (controls.length > MAX_TWEAK_CONTROLS_PER_ARTBOARD) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `tweakControls exceeds max of ${MAX_TWEAK_CONTROLS_PER_ARTBOARD} controls (got ${controls.length})`,
    );
  }

  const seenIds = new Set<string>();
  const seenTargets = new Set<string>();
  const result: TweakControl[] = [];

  for (let i = 0; i < controls.length; i += 1) {
    const raw = controls[i];
    if (!raw || typeof raw !== 'object') {
      throw new StoreError(
        'VALIDATION_ERROR',
        `tweakControls[${i}] must be an object (${TWEAK_CONTROL_SHAPE_HINT})`,
      );
    }
    const obj = raw as Record<string, unknown>;
    if (typeof obj.id !== 'string' || obj.id.trim().length === 0) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `tweakControls[${i}].id must be a non-empty string (${TWEAK_CONTROL_SHAPE_HINT})`,
      );
    }
    const id = obj.id.trim();
    if (seenIds.has(id)) {
      throw new StoreError('VALIDATION_ERROR', `Duplicate tweakControl id "${id}"`);
    }
    seenIds.add(id);

    if (typeof obj.label !== 'string' || obj.label.trim().length === 0) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `tweakControls[${i}].label must be a non-empty string (${TWEAK_CONTROL_SHAPE_HINT})`,
      );
    }
    const label = obj.label.trim();
    let group: string | undefined;
    if (obj.group !== undefined) {
      if (typeof obj.group !== 'string') {
        throw new StoreError('VALIDATION_ERROR', `tweakControls[${i}].group must be a string`);
      }
      const trimmedGroup = obj.group.trim();
      if (trimmedGroup.length > 0) {
        group = trimmedGroup;
      }
    }

    const target = validateControlTarget(obj.target, i);
    const targetKey = `${target.type}:${target.name}`;
    if (seenTargets.has(targetKey)) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Duplicate tweakControl target (${target.type}, ${target.name})`,
      );
    }
    seenTargets.add(targetKey);

    const base = group !== undefined ? { id, label, group, target } : { id, label, target };
    const isCssVar = target.type === 'css-var';

    switch (obj.kind) {
      case 'slider': {
        const min = validateFinite(obj.min as number, `tweakControls[${i}].min`);
        const max = validateFinite(obj.max as number, `tweakControls[${i}].max`);
        if (min >= max) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].min (${min}) must be < max (${max})`,
          );
        }
        const step = validatePositive(obj.step as number, `tweakControls[${i}].step`);
        let unit: string | undefined;
        if (obj.unit !== undefined) {
          if (typeof obj.unit !== 'string') {
            throw new StoreError('VALIDATION_ERROR', `tweakControls[${i}].unit must be a string`);
          }
          if (obj.unit.length > 0) {
            if (!SLIDER_UNIT_RE.test(obj.unit)) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `tweakControls[${i}].unit must match /^[a-zA-Z%]{1,8}$/`,
              );
            }
            unit = obj.unit;
          }
        }
        const value = parseSliderNumericValue(
          obj.value,
          unit,
          min,
          max,
          `tweakControls[${i}].value`,
        );
        const defaultValue = parseSliderNumericValue(
          obj.defaultValue,
          unit,
          min,
          max,
          `tweakControls[${i}].defaultValue`,
        );
        result.push({
          ...base,
          kind: 'slider',
          min,
          max,
          step,
          ...(unit !== undefined ? { unit } : {}),
          value,
          defaultValue,
        });
        break;
      }
      case 'color': {
        const value = isCssVar
          ? validateCssVarValue(obj.value, `tweakControls[${i}].value`)
          : validateNonEmpty(obj.value as string, `tweakControls[${i}].value`);
        const defaultValue = isCssVar
          ? validateCssVarValue(obj.defaultValue, `tweakControls[${i}].defaultValue`)
          : validateNonEmpty(obj.defaultValue as string, `tweakControls[${i}].defaultValue`);
        result.push({
          ...base,
          kind: 'color',
          value,
          defaultValue,
        });
        break;
      }
      case 'select': {
        if (!Array.isArray(obj.options) || obj.options.length < 2) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].options must have at least 2 options`,
          );
        }
        const optionValues = new Set<string>();
        const options: Array<{ label: string; value: string }> = [];
        for (let j = 0; j < obj.options.length; j += 1) {
          const opt = obj.options[j];
          if (!opt || typeof opt !== 'object') {
            throw new StoreError(
              'VALIDATION_ERROR',
              `tweakControls[${i}].options[${j}] must be an object`,
            );
          }
          const optObj = opt as Record<string, unknown>;
          const optLabel = validateNonEmpty(
            optObj.label as string,
            `tweakControls[${i}].options[${j}].label`,
          );
          if (typeof optObj.value !== 'string') {
            throw new StoreError(
              'VALIDATION_ERROR',
              `tweakControls[${i}].options[${j}].value must be a string`,
            );
          }
          const optValue = isCssVar
            ? validateCssVarValue(optObj.value, `tweakControls[${i}].options[${j}].value`)
            : optObj.value;
          if (optionValues.has(optValue)) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `tweakControls[${i}].options contains duplicate value "${optValue}"`,
            );
          }
          optionValues.add(optValue);
          options.push({ label: optLabel, value: optValue });
        }
        if (typeof obj.value !== 'string') {
          throw new StoreError('VALIDATION_ERROR', `tweakControls[${i}].value must be a string`);
        }
        if (typeof obj.defaultValue !== 'string') {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].defaultValue must be a string`,
          );
        }
        const value = isCssVar
          ? validateCssVarValue(obj.value, `tweakControls[${i}].value`)
          : obj.value;
        const defaultValue = isCssVar
          ? validateCssVarValue(obj.defaultValue, `tweakControls[${i}].defaultValue`)
          : obj.defaultValue;
        if (!optionValues.has(value)) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].value must match one of options`,
          );
        }
        if (!optionValues.has(defaultValue)) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].defaultValue must match one of options`,
          );
        }
        result.push({
          ...base,
          kind: 'select',
          options,
          value,
          defaultValue,
        });
        break;
      }
      case 'toggle': {
        if (typeof obj.onValue !== 'string' || typeof obj.offValue !== 'string') {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}] onValue and offValue must be strings`,
          );
        }
        const onValue = isCssVar
          ? validateCssVarValue(obj.onValue, `tweakControls[${i}].onValue`)
          : obj.onValue;
        const offValue = isCssVar
          ? validateCssVarValue(obj.offValue, `tweakControls[${i}].offValue`)
          : obj.offValue;
        if (onValue === offValue) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].onValue and offValue must be distinct`,
          );
        }
        if (typeof obj.value !== 'string' || typeof obj.defaultValue !== 'string') {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}] value and defaultValue must be strings`,
          );
        }
        const value = isCssVar
          ? validateCssVarValue(obj.value, `tweakControls[${i}].value`)
          : obj.value;
        const defaultValue = isCssVar
          ? validateCssVarValue(obj.defaultValue, `tweakControls[${i}].defaultValue`)
          : obj.defaultValue;
        if (value !== onValue && value !== offValue) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].value must equal onValue or offValue`,
          );
        }
        if (defaultValue !== onValue && defaultValue !== offValue) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `tweakControls[${i}].defaultValue must equal onValue or offValue`,
          );
        }
        result.push({
          ...base,
          kind: 'toggle',
          onValue,
          offValue,
          value,
          defaultValue,
        });
        break;
      }
      default:
        throw new StoreError(
          'VALIDATION_ERROR',
          `tweakControls[${i}].kind must be slider, color, select, or toggle (${TWEAK_CONTROL_SHAPE_HINT})`,
        );
    }
  }

  return result;
}

export function validateNoteColor(value: unknown): NoteColor {
  if (value === 'paper' || value === 'cream' || value === 'sky' || value === 'mint') {
    return value;
  }
  throw new StoreError('VALIDATION_ERROR', `Invalid note color: ${String(value)}`);
}

export function validateNoteFontSize(value: unknown): NoteFontSize {
  if (value === 'sm' || value === 'md' || value === 'lg') {
    return value;
  }
  throw new StoreError('VALIDATION_ERROR', `Invalid note fontSize: ${String(value)}`);
}

export function validateNoteDimension(value: unknown, field: 'width' | 'height'): number {
  const num = validateFinite(value as number, field);
  const min = field === 'width' ? MIN_NOTE_WIDTH : MIN_NOTE_HEIGHT;
  if (num < min) {
    throw new StoreError('VALIDATION_ERROR', `${field} must be >= ${min}`);
  }
  return num;
}

export function validateNoteText(value: unknown, field: 'title' | 'body'): string {
  if (typeof value !== 'string') {
    throw new StoreError('VALIDATION_ERROR', `${field} must be a string`);
  }
  if (Buffer.byteLength(value, 'utf8') > MAX_NOTE_TEXT_BYTES) {
    throw new StoreError('VALIDATION_ERROR', `${field} exceeds max byte limit`);
  }
  return value;
}

export function validateArtboardStatus(value: unknown): ArtboardStatus {
  if (value === 'draft' || value === 'decided') {
    return value;
  }
  throw new StoreError(
    'VALIDATION_ERROR',
    `Invalid artboard status: ${String(value)}. Expected 'draft' or 'decided'.`,
  );
}

export function validateSectionId(value: unknown): string {
  const trimmed = validateNonEmpty(value as string, 'id');
  if (trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
    throw new StoreError('VALIDATION_ERROR', 'id contains invalid characters or exceeds 128 chars');
  }
  return trimmed;
}

export function validateSectionTitle(value: unknown): string {
  const trimmed = validateNonEmpty(value as string, 'title');
  if (trimmed.length > MAX_SECTION_TITLE_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `title exceeds ${MAX_SECTION_TITLE_LENGTH} characters`,
    );
  }
  return trimmed;
}

export function validateSectionDimension(value: unknown, field: 'width' | 'height'): number {
  const num = validateFinite(value as number, field);
  const min = field === 'width' ? MIN_SECTION_WIDTH : MIN_SECTION_HEIGHT;
  if (num < min) {
    throw new StoreError('VALIDATION_ERROR', `${field} must be >= ${min}`);
  }
  return num;
}

export function validateSectionColor(value: unknown): string {
  const trimmed = validateNonEmpty(value as string, 'color');
  if (trimmed.length > 64 || /[;{}\r\n\0]/.test(trimmed)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid section color: ${String(value)}`);
  }
  return trimmed;
}

export function validatePageName(value: unknown): string {
  const trimmed = validateNonEmpty(value as string, 'name');
  if (trimmed.length > MAX_PAGE_NAME_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Page name exceeds ${MAX_PAGE_NAME_LENGTH} characters`,
    );
  }
  return trimmed;
}

export function validatePagePosition(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new StoreError('VALIDATION_ERROR', 'position must be a non-negative integer');
  }
  return value;
}

export function validateFlowStartName(value: unknown): string {
  const trimmed = validateNonEmpty(value as string, 'name');
  if (trimmed.length > MAX_FLOW_START_NAME_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Flow start name exceeds ${MAX_FLOW_START_NAME_LENGTH} characters`,
    );
  }
  return trimmed;
}

export function validateFlowStartPosition(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new StoreError('VALIDATION_ERROR', 'position must be a non-negative integer');
  }
  return value;
}

export type ParsedBoardSectionAction =
  | {
      action: 'create';
      id?: string;
      title: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      color?: string;
    }
  | {
      action: 'update';
      id: string;
      title?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      color?: string;
    }
  | {
      action: 'delete';
      id: string;
    };

export function validateBoardSectionPatch(raw: Record<string, unknown>): ParsedBoardSectionAction {
  const action = raw.action;
  if (action === 'create') {
    const id = raw.id !== undefined ? validateSectionId(raw.id) : undefined;
    const title = validateSectionTitle(raw.title);
    const x = raw.x !== undefined ? validateFinite(raw.x as number, 'x') : undefined;
    const y = raw.y !== undefined ? validateFinite(raw.y as number, 'y') : undefined;
    const width =
      raw.width !== undefined ? validateSectionDimension(raw.width, 'width') : undefined;
    const height =
      raw.height !== undefined ? validateSectionDimension(raw.height, 'height') : undefined;
    const color = raw.color !== undefined ? validateSectionColor(raw.color) : undefined;
    return { action: 'create', id, title, x, y, width, height, color };
  }
  if (action === 'update') {
    const id = validateSectionId(raw.id);
    const title = raw.title !== undefined ? validateSectionTitle(raw.title) : undefined;
    const x = raw.x !== undefined ? validateFinite(raw.x as number, 'x') : undefined;
    const y = raw.y !== undefined ? validateFinite(raw.y as number, 'y') : undefined;
    const width =
      raw.width !== undefined ? validateSectionDimension(raw.width, 'width') : undefined;
    const height =
      raw.height !== undefined ? validateSectionDimension(raw.height, 'height') : undefined;
    const color = raw.color !== undefined ? validateSectionColor(raw.color) : undefined;
    if (
      title === undefined &&
      x === undefined &&
      y === undefined &&
      width === undefined &&
      height === undefined &&
      color === undefined
    ) {
      throw new StoreError(
        'VALIDATION_ERROR',
        'section update requires at least one of title, x, y, width, height, or color',
      );
    }
    return { action: 'update', id, title, x, y, width, height, color };
  }
  if (action === 'delete') {
    const id = validateSectionId(raw.id);
    return { action: 'delete', id };
  }
  throw new StoreError(
    'VALIDATION_ERROR',
    `Invalid section.action: ${String(action)}. Expected 'create', 'update', or 'delete'.`,
  );
}
