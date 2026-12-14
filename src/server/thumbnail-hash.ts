import { createHash } from 'node:crypto';
import type { TweakControl } from '../shared/types.js';

export const THUMBNAIL_RENDER_VERSION = 1;

export interface ArtboardRenderHashInput {
  html: string;
  tokensCss: string | null | undefined;
  tweakControls: readonly TweakControl[];
  width: number;
  height: number;
  boardTokensCss: string;
  boardFontAssetKeys: readonly string[];
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalizeValue(record[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Computes a deterministic 24-hex SHA-256 visual hash for an artboard thumbnail.
 * Invalidates on HTML, artboard tokens, tweak controls, rounded dimensions,
 * board tokens, or board font asset keys, while ignoring x/y canvas coordinates.
 */
export function computeArtboardRenderHash(input: ArtboardRenderHashInput): string {
  const canonicalTweakControlsJson = JSON.stringify(canonicalizeValue(input.tweakControls));
  const sortedFontKeys = [...input.boardFontAssetKeys].sort();
  const payload = JSON.stringify([
    THUMBNAIL_RENDER_VERSION,
    input.html,
    input.tokensCss ?? '',
    canonicalTweakControlsJson,
    Math.round(input.width),
    Math.round(input.height),
    input.boardTokensCss,
    sortedFontKeys,
  ]);
  return createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 24);
}
