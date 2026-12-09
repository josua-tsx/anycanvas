import { validateLoopbackUrl } from '../shared/live-url.js';

export const FONT_GRACE_WINDOW_MS = 2_000;

function isInlineOrBlankUrl(url: string): boolean {
  return url === 'about:blank' || url.startsWith('data:') || url.startsWith('blob:');
}

function isAllowedGoogleFontUrl(
  parsed: URL,
  method: string,
  startMs: number,
  nowMs: number,
): boolean {
  return (
    method === 'GET' &&
    (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') &&
    nowMs - startMs <= FONT_GRACE_WINDOW_MS
  );
}

/**
 * Network allowlist for headless Chromium HTML artboard captures (`captureHtml`).
 * Permits `about:blank`/`data:`/`blob:`, `GET`/`HEAD` to local `/vendor/*` and `/oc-assets/*`,
 * and `GET` to Google Fonts within the grace window.
 */
export function isAllowedCanvasAssetRequest(input: {
  url: string;
  method: string;
  allowedOrigin: string;
  startMs: number;
  nowMs?: number;
}): boolean {
  if (isInlineOrBlankUrl(input.url)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return false;
  }
  const method = input.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }
  if (
    parsed.origin === input.allowedOrigin &&
    (parsed.pathname.startsWith('/vendor/') || parsed.pathname.startsWith('/oc-assets/'))
  ) {
    return true;
  }
  return isAllowedGoogleFontUrl(parsed, method, input.startMs, input.nowMs ?? Date.now());
}

/**
 * Network allowlist for headless Chromium Live Compare captures (`captureUrl`).
 * Main-frame hops permit only `GET`/`HEAD` to loopback hosts; subresources also permit
 * `about:blank`/`data:`/`blob:` and `GET` to Google Fonts within the grace window.
 */
export function isAllowedLiveRequest(input: {
  url: string;
  method: string;
  isMainFrame: boolean;
  startMs: number;
  nowMs?: number;
}): boolean {
  const method = input.method.toUpperCase();
  if (input.isMainFrame) {
    return (method === 'GET' || method === 'HEAD') && validateLoopbackUrl(input.url).ok;
  }
  if (isInlineOrBlankUrl(input.url)) {
    return true;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }
  if (validateLoopbackUrl(input.url).ok) {
    return true;
  }
  try {
    const parsed = new URL(input.url);
    return isAllowedGoogleFontUrl(parsed, method, input.startMs, input.nowMs ?? Date.now());
  } catch {
    return false;
  }
}
