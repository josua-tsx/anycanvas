import type { WorkspacePlan, WorkspaceRole } from '../shared/types.js';
import { type AssetStore, SAFE_ANY_ASSET_FILENAME_RE } from './asset-store.js';
import type { SlidingWindowRateLimiter } from './rate-limit.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import type { InlineCaptureAsset } from './screenshot-renderer.js';
import { VIRTUAL_VISION_ORIGIN } from './vision/chromium-engine.js';
import type { RuntimeWorkspaceKind } from './workspace-quota.js';

export const MAX_INLINE_CAPTURE_ASSET_BYTES = 5 * 1024 * 1024;
export const MAX_INLINE_CAPTURE_TOTAL_BYTES = 12 * 1024 * 1024;

export interface VisionWorkspaceContext {
  workspaceId: string;
  workspaceKind: RuntimeWorkspaceKind;
  workspacePlan: WorkspacePlan;
  workspaceRole?: WorkspaceRole;
}

export type VisionAccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: 'VISION_DISABLED' | 'FORBIDDEN' | 'PLAN_REQUIRED';
      reason: string;
    }
  | {
      allowed: false;
      code: 'RATE_LIMITED';
      reason: string;
      retryAfterSec: number;
    };

/**
 * Read-only check for Cloud AI Vision eligibility (does not consume rate-limit tokens).
 * Fails closed in cloud mode when `context` is omitted.
 */
export function checkVisionEligibility(
  runtimeConfig?: ServerRuntimeConfig,
  context?: VisionWorkspaceContext,
): VisionAccessDecision {
  if (runtimeConfig?.mode !== 'cloud') {
    return { allowed: true };
  }
  if (!runtimeConfig.capabilities.chromiumVision || runtimeConfig.vision === null) {
    return {
      allowed: false,
      code: 'VISION_DISABLED',
      reason: 'Headless Chromium vision is disabled in cloud mode.',
    };
  }
  if (!context) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      reason: 'Workspace context is required for cloud Chromium vision.',
    };
  }
  if (context.workspaceKind === 'guest') {
    return {
      allowed: false,
      code: 'PLAN_REQUIRED',
      reason: 'Sign in and upgrade to Team to enable Cloud AI Vision renders.',
    };
  }
  if (
    (context.workspaceKind === 'personal' || context.workspaceKind === 'team') &&
    context.workspacePlan === 'pro'
  ) {
    return { allowed: true };
  }
  if (
    context.workspaceKind === 'team' &&
    context.workspaceRole !== undefined &&
    context.workspaceRole !== 'owner'
  ) {
    return {
      allowed: false,
      code: 'PLAN_REQUIRED',
      reason:
        'Cloud AI Vision requires a Team plan workspace. Ask the team owner to upgrade to Team.',
    };
  }
  return {
    allowed: false,
    code: 'PLAN_REQUIRED',
    reason:
      'Cloud AI Vision requires a Team plan. Upgrade to Team to enable rendered screenshots, WCAG DOM audits, and PDF previews.',
  };
}

/**
 * Verifies Cloud AI Vision eligibility and consumes one per-workspace Vision rate-limit token.
 */
export function resolveVisionAccess(
  runtimeConfig?: ServerRuntimeConfig,
  context?: VisionWorkspaceContext,
  rateLimiter?: SlidingWindowRateLimiter,
): VisionAccessDecision {
  const eligibility = checkVisionEligibility(runtimeConfig, context);
  if (!eligibility.allowed) {
    return eligibility;
  }
  if (runtimeConfig?.mode === 'cloud' && runtimeConfig.vision && context && rateLimiter) {
    const rl = rateLimiter.consume(
      `vision:${context.workspaceId}`,
      runtimeConfig.vision.rateLimitPerMin,
    );
    if (!rl.allowed) {
      return {
        allowed: false,
        code: 'RATE_LIMITED',
        reason: `Cloud AI Vision rate limit exceeded (${runtimeConfig.vision.rateLimitPerMin}/min). Try again in ${rl.retryAfterSec}s.`,
        retryAfterSec: rl.retryAfterSec,
      };
    }
  }
  return { allowed: true };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrites configured `assetBaseUrl` and `publicOrigin` `/oc-assets/*` URLs to
 * `VIRTUAL_VISION_ORIGIN` so the sidecar serves them from inline memory.
 * Untrusted third-party origins are left untouched and never fetched.
 */
export function rewriteConfiguredAssetOriginsForVision(
  html: string,
  runtimeConfig?: Pick<ServerRuntimeConfig, 'assetBaseUrl' | 'publicOrigin'>,
): string {
  if (!runtimeConfig) {
    return html;
  }
  const origins = [runtimeConfig.assetBaseUrl, runtimeConfig.publicOrigin]
    .filter((origin): origin is string => typeof origin === 'string' && origin.trim().length > 0)
    .map((origin) => origin.trim().replace(/\/+$/, ''));

  let out = html;
  for (const origin of new Set(origins)) {
    const re = new RegExp(`${escapeRegExp(origin)}(/oc-assets/)`, 'gi');
    out = out.replace(re, `${VIRTUAL_VISION_ORIGIN}$1`);
  }
  return out;
}

/**
 * Rewrites configured asset origins to `VIRTUAL_VISION_ORIGIN`, deduplicates
 * referenced `/oc-assets/<key>` files, and resolves them from `assetStore`
 * within per-asset (5 MiB) and total raw (12 MiB) inline capture ceilings.
 */
export async function collectInlineCaptureAssets(
  html: string,
  assetStore: AssetStore,
  runtimeConfig?: Pick<ServerRuntimeConfig, 'assetBaseUrl' | 'publicOrigin'>,
): Promise<{ html: string; assets: Record<string, InlineCaptureAsset> }> {
  const rewrittenHtml = rewriteConfiguredAssetOriginsForVision(html, runtimeConfig);
  const virtualAssetRe = new RegExp(
    `${escapeRegExp(VIRTUAL_VISION_ORIGIN)}/oc-assets/([^"'\\s)]+)`,
    'gi',
  );

  const uniqueKeys: string[] = [];
  const seenKeys = new Set<string>();
  for (const match of rewrittenHtml.matchAll(virtualAssetRe)) {
    const rawKey = match[1]?.trim() ?? '';
    if (!rawKey || !SAFE_ANY_ASSET_FILENAME_RE.test(rawKey) || seenKeys.has(rawKey)) {
      continue;
    }
    seenKeys.add(rawKey);
    uniqueKeys.push(rawKey);
  }

  const assets: Record<string, InlineCaptureAsset> = {};
  let totalBytes = 0;

  for (const key of uniqueKeys) {
    const loaded = await assetStore.get(key);
    if (!loaded) {
      continue;
    }
    const byteLength = loaded.bytes.byteLength;
    if (byteLength === 0 || byteLength > MAX_INLINE_CAPTURE_ASSET_BYTES) {
      continue;
    }
    if (totalBytes + byteLength > MAX_INLINE_CAPTURE_TOTAL_BYTES) {
      continue;
    }
    totalBytes += byteLength;
    assets[key] = {
      mimeType: loaded.mimeType,
      base64: Buffer.from(loaded.bytes).toString('base64'),
    };
  }

  return { html: rewrittenHtml, assets };
}
