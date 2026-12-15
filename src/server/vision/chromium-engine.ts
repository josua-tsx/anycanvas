import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Browser, BrowserContext } from 'playwright-core';
import {
  type DomAuditMetrics,
  MAX_PDF_PREVIEW_PAGES,
  MAX_SCREENSHOT_HEIGHT_PX,
} from '../../shared/types.js';
import { FONT_GRACE_WINDOW_MS, isAllowedCanvasAssetRequest } from '../screenshot-network-guard.js';
import type {
  CaptureImageFormat,
  InlineCaptureAsset,
  RenderCaptureInput,
  RenderCaptureResult,
} from '../screenshot-renderer.js';
import type { ResolvedVendorAsset } from '../vendor.js';

export const VIRTUAL_VISION_ORIGIN = 'https://open-canvas.local';
export const DEFAULT_CHECKPOINT_MAX_WIDTH = 800;
export const DEFAULT_JPEG_QUALITY = 78;
export const PDF_PREVIEW_MAX_WIDTH = 800;
export const PDF_PREVIEW_JPEG_QUALITY = 0.78;

const DEFAULT_CAPTURE_TIMEOUT_MS = 15_000;
const DEFAULT_IDLE_CLOSE_MS = 300_000;
const DEFAULT_MAX_CONCURRENCY = 4;
const GOOGLE_FONTS_RE = /fonts\.(?:googleapis|gstatic)\.com/i;

export class CaptureAbortedError extends Error {
  constructor(message = 'Live snapshot capture was aborted.') {
    super(message);
    this.name = 'CaptureAbortedError';
  }
}

// Executed in Playwright's browser context as raw JS strings so bundlers/runners with esbuild keepNames (e.g. tsx)
// never inject `__name(...)` helpers into serialized page.evaluate callbacks.
const FONT_SETTLE_SCRIPT = `(async () => {
  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
  } catch {
    // Ignore font readiness failures
  }
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 120)));
})()`;

const FONT_SETTLE_LOCAL_SCRIPT = `(async () => {
  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 150)),
      ]);
    }
  } catch {
    // Ignore font readiness failures
  }
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 50)));
})()`;

const DOM_AUDIT_SCRIPT = `(() => {
  const horizontalOverflowPx = Math.max(
    0,
    Math.round(document.documentElement.scrollWidth - window.innerWidth),
  );

  const brokenImages = [];
  for (const img of Array.from(document.querySelectorAll('img'))) {
    const src = img.getAttribute('src') || '';
    if (img.complete && img.naturalWidth === 0 && src) {
      brokenImages.push(src);
    }
  }

  function describe(el) {
    if (el.id) return '#' + el.id;
    const cls = (el.getAttribute('class') || '').trim().split(/\\s+/)[0];
    return cls ? el.tagName.toLowerCase() + '.' + cls : el.tagName.toLowerCase();
  }

  function parseRgba(color) {
    const commaMatch = /rgba?\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i.exec(color);
    if (commaMatch) {
      return [
        Number(commaMatch[1]),
        Number(commaMatch[2]),
        Number(commaMatch[3]),
        commaMatch[4] !== undefined ? Number(commaMatch[4]) : 1,
      ];
    }
    const spaceMatch = /rgba?\\(\\s*([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)(?:\\s*\\/\\s*([\\d.]+%?))?\\s*\\)/i.exec(color);
    if (spaceMatch) {
      let alpha = 1;
      if (spaceMatch[4] !== undefined) {
        alpha = spaceMatch[4].endsWith('%')
          ? Number(spaceMatch[4].slice(0, -1)) / 100
          : Number(spaceMatch[4]);
      }
      return [Number(spaceMatch[1]), Number(spaceMatch[2]), Number(spaceMatch[3]), alpha];
    }
    return null;
  }

  function parseHexColor(hex) {
    const clean = hex.replace('#', '').trim();
    if (clean.length === 3 || clean.length === 4) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      const a = clean.length === 4 ? parseInt(clean[3] + clean[3], 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return [r, g, b, a];
    }
    if (clean.length === 6 || clean.length === 8) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return [r, g, b, a];
    }
    return null;
  }

  function extractLinearGradientLayers(bgImage) {
    if (!bgImage || bgImage === 'none' || !/linear-gradient\\s*\\(/i.test(bgImage)) {
      return [];
    }
    const layers = [];
    const re = /linear-gradient\\s*\\(/gi;
    let match;
    while ((match = re.exec(bgImage)) !== null) {
      let depth = 1;
      let idx = match.index + match[0].length;
      const start = idx;
      while (idx < bgImage.length && depth > 0) {
        const ch = bgImage[idx];
        if (ch === '(') depth += 1;
        else if (ch === ')') depth -= 1;
        idx += 1;
      }
      if (depth !== 0) continue;
      const body = bgImage.slice(start, idx - 1);
      const repeating = bgImage.slice(Math.max(0, match.index - 10), match.index).toLowerCase() === 'repeating-';
      const stops = [];
      const tokenRe = /rgba?\\([^)]+\\)|#[0-9a-fA-F]{3,8}\\b/gi;
      let tok;
      while ((tok = tokenRe.exec(body)) !== null) {
        const parsed = tok[0][0] === '#' ? parseHexColor(tok[0]) : parseRgba(tok[0]);
        if (parsed) {
          stops.push(parsed);
        }
      }
      if (stops.length > 0) {
        layers.push({ stops, body, repeating });
      }
      re.lastIndex = idx;
    }
    return layers;
  }

  function splitTopLevel(body) {
    const parts = [];
    let depth = 0;
    let partStart = 0;
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      else if (ch === ',' && depth === 0) {
        parts.push(body.slice(partStart, i).trim());
        partStart = i + 1;
      }
    }
    parts.push(body.slice(partStart).trim());
    return parts;
  }

  // CSS angles: 0deg points up, clockwise. Corner keywords depend on the box aspect ratio.
  function parseGradientAngle(part, width, height) {
    const unit = /^(-?[\\d.]+)(deg|turn|rad|grad)$/i.exec(part);
    if (unit) {
      const v = Number(unit[1]);
      const u = unit[2].toLowerCase();
      if (u === 'turn') return v * 360;
      if (u === 'rad') return (v * 180) / Math.PI;
      if (u === 'grad') return v * 0.9;
      return v;
    }
    const to = /^to\\s+(.+)$/i.exec(part);
    if (!to) return null;
    const sides = to[1].trim().toLowerCase().split(/\\s+/).sort().join(' ');
    const corner = (Math.atan2(height, width) * 180) / Math.PI;
    const angles = {
      top: 0,
      right: 90,
      bottom: 180,
      left: 270,
      'right top': corner,
      'bottom right': 180 - corner,
      'bottom left': 180 + corner,
      'left top': 360 - corner,
    };
    return sides in angles ? angles[sides] : null;
  }

  function parseLinearGradient(body, width, height) {
    const parts = splitTopLevel(body);
    let angle = 180;
    let first = 0;
    if (parts.length > 0 && !/^(rgba?\\(|#)/i.test(parts[0])) {
      const parsedAngle = parseGradientAngle(parts[0], width, height);
      if (parsedAngle === null) return null;
      angle = parsedAngle;
      first = 1;
    }
    const rad = (angle * Math.PI) / 180;
    const length = Math.abs(width * Math.sin(rad)) + Math.abs(height * Math.cos(rad));
    const stops = [];
    for (const part of parts.slice(first)) {
      const colorMatch = /^(rgba?\\([^)]+\\)|#[0-9a-fA-F]{3,8}\\b)\\s*(.*)$/i.exec(part);
      if (!colorMatch) {
        if (/^-?[\\d.]+(px|%)$/.test(part)) continue;
        return null;
      }
      const rgba = colorMatch[1][0] === '#' ? parseHexColor(colorMatch[1]) : parseRgba(colorMatch[1]);
      if (!rgba) return null;
      const rest = colorMatch[2].trim();
      const positions = rest ? rest.split(/\\s+/) : [];
      if (positions.length === 0) stops.push({ rgba, pos: null });
      for (const p of positions) {
        const m = /^(-?[\\d.]+)(px|%)$/.exec(p);
        if (!m) return null;
        const v = Number(m[1]);
        stops.push({ rgba, pos: m[2] === '%' ? (v / 100) * length : v });
      }
    }
    if (stops.length === 0) return null;
    if (stops[0].pos === null) stops[0].pos = 0;
    if (stops[stops.length - 1].pos === null) stops[stops.length - 1].pos = length;
    let maxSoFar = -Infinity;
    for (const stop of stops) {
      if (stop.pos === null) continue;
      stop.pos = Math.max(stop.pos, maxSoFar);
      maxSoFar = stop.pos;
    }
    for (let i = 1; i < stops.length; i += 1) {
      if (stops[i].pos !== null) continue;
      let j = i;
      while (stops[j].pos === null) j += 1;
      const a = stops[i - 1].pos;
      const b = stops[j].pos;
      for (let k = i; k < j; k += 1) {
        stops[k].pos = a + ((b - a) * (k - i + 1)) / (j - i + 1);
      }
      i = j;
    }
    return { rad, length, stops };
  }

  function gradientColorAt(stops, t) {
    if (t <= stops[0].pos) return stops[0].rgba;
    const last = stops[stops.length - 1];
    if (t >= last.pos) return last.rgba;
    for (let i = 0; i < stops.length - 1; i += 1) {
      const a = stops[i];
      const b = stops[i + 1];
      if (t >= a.pos && t <= b.pos) {
        if (b.pos === a.pos) return b.rgba;
        const f = (t - a.pos) / (b.pos - a.pos);
        return a.rgba.map((c, ch) => c + (b.rgba[ch] - c) * f);
      }
    }
    return last.rgba;
  }

  // Colors of the gradient band that sits behind textRect, projected onto the gradient line.
  function stopsBehindText(gradient, boxRect, textRect) {
    const left = Math.max(textRect.left, boxRect.left);
    const right = Math.min(textRect.right, boxRect.right);
    const top = Math.max(textRect.top, boxRect.top);
    const bottom = Math.min(textRect.bottom, boxRect.bottom);
    if (right < left || bottom < top) return null;
    const cx = boxRect.left + boxRect.width / 2;
    const cy = boxRect.top + boxRect.height / 2;
    const dx = Math.sin(gradient.rad);
    const dy = -Math.cos(gradient.rad);
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const [x, y] of [[left, top], [right, top], [left, bottom], [right, bottom]]) {
      const t = (x - cx) * dx + (y - cy) * dy + gradient.length / 2;
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
    }
    const out = [gradientColorAt(gradient.stops, tMin), gradientColorAt(gradient.stops, tMax)];
    for (const stop of gradient.stops) {
      if (stop.pos > tMin && stop.pos < tMax) out.push(stop.rgba);
    }
    return out;
  }

  function blendOver(fg, bg) {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
    ];
  }

  function dedupeCandidates(list) {
    const out = [];
    const seen = new Set();
    for (const rgb of list) {
      const key = Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(rgb);
        if (out.length >= 16) break;
      }
    }
    return out;
  }

  function resolveBackgroundCandidates(el, textRect) {
    const chain = [];
    let cur = el;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentElement;
    }
    let candidates = [[255, 255, 255]];
    for (const node of chain) {
      const cs = getComputedStyle(node);
      const bg = parseRgba(cs.backgroundColor);
      if (bg && bg[3] > 0) {
        candidates = dedupeCandidates(candidates.map((base) => blendOver(bg, base)));
      }
      const layers = extractLinearGradientLayers(cs.backgroundImage);
      if (layers.length > 0) {
        const positional =
          textRect &&
          cs.backgroundAttachment.split(',').every((v) => v.trim() !== 'fixed') &&
          cs.backgroundSize.split(',').every((v) => /^auto( auto)?$/.test(v.trim()));
        const boxRect = positional ? node.getBoundingClientRect() : null;
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          let layerStops = layers[i].stops;
          if (boxRect && !layers[i].repeating && boxRect.width > 0 && boxRect.height > 0) {
            const gradient = parseLinearGradient(layers[i].body, boxRect.width, boxRect.height);
            const behind = gradient ? stopsBehindText(gradient, boxRect, textRect) : null;
            if (behind) layerStops = behind;
          }
          const next = [];
          for (const base of candidates) {
            for (const stop of layerStops) {
              next.push(blendOver(stop, base));
            }
          }
          if (next.length > 0) {
            candidates = dedupeCandidates(next);
          }
        }
      }
    }
    return candidates;
  }

  function luminance(rgb) {
    const toLin = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
  }

  function contrast(fg, bg) {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  const CLIP_TOLERANCE_PX = 2;

  function hasPaintedBackground(cs) {
    const bg = parseRgba(cs.backgroundColor);
    return Boolean((bg && bg[3] > 0) || (cs.backgroundImage && cs.backgroundImage !== 'none'));
  }

  function sticksOut(inner, outer, axisX, axisY) {
    const t = CLIP_TOLERANCE_PX;
    return (
      (axisX && (inner.left < outer.left - t || inner.right > outer.right + t)) ||
      (axisY && (inner.top < outer.top - t || inner.bottom > outer.bottom + t))
    );
  }

  function intersects(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  // Text that spills past its nearest painted surface (card, pill) or is partially cut by an
  // overflow:hidden/clip ancestor. Fully hidden text is skipped so off-screen carousel slides stay quiet,
  // and clips outside a scroll container are ignored on that axis because the user can scroll to the text.
  function isTextCutOrEscaping(el, textRect) {
    let checkedSurface = false;
    let scrollsX = false;
    let scrollsY = false;
    for (
      let node = el;
      node && node !== document.body && node !== document.documentElement;
      node = node.parentElement
    ) {
      const cs = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      if (!checkedSurface && hasPaintedBackground(cs)) {
        checkedSurface = true;
        const surfaceScrollsX = scrollsX || (node !== el && (cs.overflowX === 'auto' || cs.overflowX === 'scroll'));
        const surfaceScrollsY = scrollsY || (node !== el && (cs.overflowY === 'auto' || cs.overflowY === 'scroll'));
        if (sticksOut(textRect, rect, !surfaceScrollsX, !surfaceScrollsY)) return true;
      }
      if (node !== el) {
        const clipX = !scrollsX && (cs.overflowX === 'hidden' || cs.overflowX === 'clip');
        const clipY = !scrollsY && (cs.overflowY === 'hidden' || cs.overflowY === 'clip');
        if ((clipX || clipY) && intersects(textRect, rect) && sticksOut(textRect, rect, clipX, clipY)) {
          return true;
        }
        scrollsX = scrollsX || cs.overflowX === 'auto' || cs.overflowX === 'scroll';
        scrollsY = scrollsY || cs.overflowY === 'auto' || cs.overflowY === 'scroll';
      }
    }
    return false;
  }

  function paintsSomething(node) {
    return (
      LEAF_MEDIA_TAGS.has(node.tagName) ||
      hasPaintedBackground(getComputedStyle(node)) ||
      hasPaintedBackground(getComputedStyle(node, '::before')) ||
      hasPaintedBackground(getComputedStyle(node, '::after'))
    );
  }

  // Text painted over by an element earlier in the document, i.e. a background layer that ended up
  // on top. Later elements (floating tab bars, modals) are treated as intentional overlays.
  function isTextOccluded(el, textRect) {
    const midY = (textRect.top + textRect.bottom) / 2;
    const w = textRect.right - textRect.left;
    let covered = 0;
    for (const x of [textRect.left + w * 0.25, textRect.left + w * 0.5, textRect.left + w * 0.75]) {
      if (x < 0 || midY < 0 || x >= window.innerWidth || midY >= window.innerHeight) continue;
      const top = document.elementFromPoint(x, midY);
      if (!top || top === el || el.contains(top) || top.contains(el)) continue;
      if ((el.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_PRECEDING) && paintsSomething(top)) {
        covered += 1;
      }
    }
    return covered >= 2;
  }

  const clippedSelectors = [];
  const occludedSelectors = [];
  const lowContrastSelectors = [];
  const seenClipped = new Set();
  const seenContrast = new Set();
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'TITLE']);
  const LEAF_MEDIA_TAGS = new Set(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'INPUT', 'BUTTON', 'HR']);
  const visibleFontSizes = [];
  let maxVisibleBottom = 0;

  const allElements = Array.from(document.body ? document.body.querySelectorAll('*') : []);
  for (const el of allElements) {
    if (SKIP_TAGS.has(el.tagName)) {
      continue;
    }
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      continue;
    }
    const sel = describe(el);
    const elRect = el.getBoundingClientRect();

    if (LEAF_MEDIA_TAGS.has(el.tagName) && elRect.width > 0 && elRect.height > 0) {
      if (elRect.bottom > maxVisibleBottom) {
        maxVisibleBottom = elRect.bottom;
      }
    }

    const directTextNodes = Array.from(el.childNodes).filter(
      (n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0,
    );
    const hasDirectText = directTextNodes.length > 0;
    if (!hasDirectText) {
      continue;
    }

    let textRect = null;
    if (elRect.width > 0 && elRect.height > 0) {
      let measuredTextBottom = 0;
      for (const textNode of directTextNodes) {
        try {
          const range = document.createRange();
          range.selectNodeContents(textNode);
          const tRect = range.getBoundingClientRect();
          if (tRect.width > 0 && tRect.height > 0) {
            textRect = textRect
              ? {
                  left: Math.min(textRect.left, tRect.left),
                  top: Math.min(textRect.top, tRect.top),
                  right: Math.max(textRect.right, tRect.right),
                  bottom: Math.max(textRect.bottom, tRect.bottom),
                }
              : { left: tRect.left, top: tRect.top, right: tRect.right, bottom: tRect.bottom };
          }
          if (tRect.width > 0 && tRect.height > 0 && tRect.bottom > measuredTextBottom) {
            measuredTextBottom = tRect.bottom;
          }
        } catch {
          // Ignore range measurement errors
        }
      }
      if (measuredTextBottom > maxVisibleBottom) {
        maxVisibleBottom = measuredTextBottom;
      } else if (measuredTextBottom === 0 && elRect.bottom > maxVisibleBottom) {
        maxVisibleBottom = elRect.bottom;
      }
    }

    const isIntentionalEllipsis =
      style.textOverflow === 'ellipsis' &&
      (style.whiteSpace === 'nowrap' ||
        (style.webkitLineClamp && style.webkitLineClamp !== 'none'));
    if (
      !isIntentionalEllipsis &&
      (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
      el.clientWidth > 0 &&
      el.scrollWidth > el.clientWidth + 2 &&
      !seenClipped.has(sel)
    ) {
      seenClipped.add(sel);
      clippedSelectors.push(sel);
    }
    if (textRect && !isIntentionalEllipsis && !seenClipped.has(sel) && isTextCutOrEscaping(el, textRect)) {
      seenClipped.add(sel);
      clippedSelectors.push(sel);
    }
    if (
      textRect &&
      style.pointerEvents !== 'none' &&
      occludedSelectors.length < 25 &&
      !occludedSelectors.includes(sel) &&
      isTextOccluded(el, textRect)
    ) {
      occludedSelectors.push(sel);
    }

    const fontSize = parseFloat(style.fontSize) || 16;
    if (elRect.width > 0 && elRect.height > 0 && fontSize > 0) {
      visibleFontSizes.push(fontSize);
    }

    const fgParsed = parseRgba(style.color);
    if (fgParsed && fgParsed[3] > 0.05) {
      const bgCandidates = resolveBackgroundCandidates(el, textRect);
      let minRatio = Infinity;
      for (const bgRgb of bgCandidates) {
        const fgRgb = blendOver(fgParsed, bgRgb);
        const r = contrast(fgRgb, bgRgb);
        if (r < minRatio) {
          minRatio = r;
        }
      }
      const ratio = minRatio === Infinity ? 21 : minRatio;
      const fontWeight = parseInt(style.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const required = isLarge ? 3.0 : 4.5;
      if (ratio < required && !seenContrast.has(sel) && lowContrastSelectors.length < 25) {
        seenContrast.add(sel);
        const textSnippet = directTextNodes
          .map((n) => (n.textContent || '').trim())
          .filter(Boolean)
          .join(' ')
          .replace(/\\s+/g, ' ')
          .slice(0, 24);
        lowContrastSelectors.push({
          selector: sel,
          ratio: Math.floor(ratio * 100) / 100,
          required,
          ...(textSnippet ? { textSnippet } : {}),
        });
      }
    }
  }

  const docHeight = Math.max(
    document.documentElement.scrollHeight,
    document.body ? document.body.scrollHeight : 0,
  );

  const hasBodyText = Boolean(document.body && (document.body.innerText || '').trim().length > 0);
  const contentFillRatio =
    hasBodyText && window.innerHeight > 0
      ? Math.max(0, Math.min(1, Math.round((maxVisibleBottom / window.innerHeight) * 1000) / 1000))
      : undefined;

  let typographyScaleRatio = undefined;
  if (visibleFontSizes.length >= 4) {
    const sorted = visibleFontSizes.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const maxSize = sorted[sorted.length - 1];
    if (median > 0) {
      typographyScaleRatio = Math.round((maxSize / median) * 1000) / 1000;
    }
  }

  return {
    horizontalOverflowPx,
    clippedSelectors,
    occludedSelectors,
    lowContrastSelectors,
    brokenImages,
    docHeight,
    contentFillRatio,
    typographyScaleRatio,
  };
})()`;

function findProjectRoot(startDir: string): string {
  let current = resolve(startDir);
  while (true) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return process.cwd();
    }
    current = parent;
  }
}

const PROJECT_ROOT = findProjectRoot(import.meta.dirname);

export async function raceTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * Checks whether Playwright's Chromium executable is installed on disk without launching a browser.
 */
export async function checkChromiumExecutable(): Promise<boolean> {
  try {
    const pw = await import('playwright-core');
    const execPath = pw.chromium.executablePath();
    return typeof execPath === 'string' && execPath.length > 0 && existsSync(execPath);
  } catch {
    return false;
  }
}

export type VendorAssetResolver = (pathname: string) => ResolvedVendorAsset | null;

export interface ChromiumEngineOptions {
  maxConcurrency?: number;
  idleCloseMs?: number;
  maxRendersBeforeRecycle?: number | null;
  launchBrowser?: () => Promise<Browser | null>;
  checkExecutable?: () => Promise<boolean>;
  vendorResolver?: VendorAssetResolver;
}

export interface ChromiumEngineStats {
  activeRenders: number;
  rendersSinceLaunch: number;
}

function isAllowedSidecarGoogleFont(parsed: URL, method: string, startMs: number): boolean {
  return (
    method === 'GET' &&
    parsed.protocol === 'https:' &&
    parsed.port === '' &&
    (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') &&
    Date.now() - startMs <= FONT_GRACE_WINDOW_MS
  );
}

function buildInlineAssetHeaders(mimeType: string): Record<string, string> {
  return {
    'Content-Type': mimeType,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...(mimeType === 'image/svg+xml'
      ? { 'Content-Security-Policy': "default-src 'none'; sandbox" }
      : {}),
  };
}

function buildVendorHeaders(contentType: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };
}

/**
 * Shared headless Chromium pool, capture runner, and PDF rasterizer used by both
 * `LocalChromiumRenderer` (local mode) and the `open-canvas-vision` Docker sidecar.
 */
export class ChromiumEngine {
  private readonly maxConcurrency: number;
  private readonly idleCloseMs: number;
  private readonly maxRendersBeforeRecycle: number | null;
  private readonly customLaunchBrowser?: () => Promise<Browser | null>;
  private readonly customCheckExecutable?: () => Promise<boolean>;
  private readonly vendorResolver?: VendorAssetResolver;

  private browser: Browser | null = null;
  private launchPromise: Promise<Browser | null> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private activeCount = 0;
  private rendersSinceLaunch = 0;
  private recycling = false;
  private readonly waitQueue: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
  }> = [];
  private pdfJsCache: { moduleBytes: Buffer; workerBytes: Buffer } | null = null;

  constructor(options: ChromiumEngineOptions = {}) {
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
    this.idleCloseMs = Math.max(10, options.idleCloseMs ?? DEFAULT_IDLE_CLOSE_MS);
    this.maxRendersBeforeRecycle =
      options.maxRendersBeforeRecycle === undefined ? null : options.maxRendersBeforeRecycle;
    this.customLaunchBrowser = options.launchBrowser;
    this.customCheckExecutable = options.checkExecutable;
    this.vendorResolver = options.vendorResolver;
  }

  getStats(): ChromiumEngineStats {
    return {
      activeRenders: this.activeCount,
      rendersSinceLaunch: this.rendersSinceLaunch,
    };
  }

  async checkExecutable(): Promise<boolean> {
    if (this.customCheckExecutable) {
      return this.customCheckExecutable();
    }
    return checkChromiumExecutable();
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    if (this.activeCount > 0 || this.waitQueue.length > 0 || this.recycling) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      void this.closeBrowser();
    }, this.idleCloseMs);
    this.idleTimer.unref?.();
  }

  async closeBrowser(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const b = this.browser;
    this.browser = null;
    this.launchPromise = null;
    this.rendersSinceLaunch = 0;
    if (b) {
      await raceTimeout(b.close(), 2000, 'browser.close').catch(() => {});
    }
  }

  private async getBrowser(): Promise<Browser | null> {
    if (this.browser?.isConnected()) {
      return this.browser;
    }
    if (this.launchPromise) {
      return this.launchPromise;
    }
    this.launchPromise = (async () => {
      try {
        let browser: Browser | null = null;
        if (this.customLaunchBrowser) {
          browser = await this.customLaunchBrowser();
        } else {
          const pw = await import('playwright-core');
          browser = await pw.chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-dev-shm-usage'],
          });
        }
        if (!browser) {
          this.browser = null;
          return null;
        }
        browser.on('disconnected', () => {
          if (this.browser === browser) {
            this.browser = null;
            this.rendersSinceLaunch = 0;
          }
        });
        this.browser = browser;
        this.rendersSinceLaunch = 0;
        return browser;
      } catch {
        this.browser = null;
        return null;
      } finally {
        this.launchPromise = null;
      }
    })();
    return this.launchPromise;
  }

  private async acquireSlot(deadlineMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new CaptureAbortedError();
    }
    if (!this.recycling && this.activeCount < this.maxConcurrency) {
      this.activeCount += 1;
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      return;
    }
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) {
      throw new Error('Render queue wait timed out');
    }
    await new Promise<void>((resolveWait, rejectWait) => {
      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };
      const entry = {
        resolve: () => {
          cleanup();
          resolveWait();
        },
        reject: (err: Error) => {
          cleanup();
          rejectWait(err);
        },
      };
      const onAbort = () => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) {
          this.waitQueue.splice(idx, 1);
        }
        entry.reject(new CaptureAbortedError());
      };
      const timer = setTimeout(() => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) {
          this.waitQueue.splice(idx, 1);
        }
        entry.reject(new Error('Render queue wait timed out'));
      }, remaining);
      timer.unref?.();
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.waitQueue.push(entry);
    });
  }

  private async releaseSlot(): Promise<void> {
    this.activeCount = Math.max(0, this.activeCount - 1);

    if (
      this.maxRendersBeforeRecycle !== null &&
      this.rendersSinceLaunch >= this.maxRendersBeforeRecycle &&
      this.browser !== null
    ) {
      this.recycling = true;
    }

    if (this.recycling) {
      if (this.activeCount === 0) {
        await this.closeBrowser();
        this.recycling = false;
        while (this.activeCount < this.maxConcurrency && this.waitQueue.length > 0) {
          const next = this.waitQueue.shift();
          if (next) {
            this.activeCount += 1;
            next.resolve();
          }
        }
        if (this.activeCount === 0 && this.waitQueue.length === 0) {
          this.scheduleIdleClose();
        }
      }
      return;
    }

    const next = this.waitQueue.shift();
    if (next) {
      this.activeCount += 1;
      next.resolve();
      return;
    }
    this.scheduleIdleClose();
  }

  private loadPdfJsAssets(): { moduleBytes: Buffer; workerBytes: Buffer } {
    if (this.pdfJsCache) {
      return this.pdfJsCache;
    }
    const candidates = [
      [
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.min.mjs'),
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
      ],
      [
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/build/pdf.min.mjs'),
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
      ],
    ];
    for (const [modPath, workerPath] of candidates) {
      if (existsSync(modPath!) && existsSync(workerPath!)) {
        this.pdfJsCache = {
          moduleBytes: readFileSync(modPath!),
          workerBytes: readFileSync(workerPath!),
        };
        return this.pdfJsCache;
      }
    }
    throw new Error('Locally bundled pdfjs-dist assets not found in node_modules');
  }

  async isAvailable(): Promise<boolean> {
    const browser = await this.getBrowser();
    return browser !== null;
  }

  async runWithBrowserSlot<T>(
    deadlineMs: number,
    signal: AbortSignal | undefined,
    fn: (browser: Browser | null) => Promise<T>,
  ): Promise<T> {
    await this.acquireSlot(deadlineMs, signal);
    try {
      const browser = await this.getBrowser();
      return await fn(browser);
    } finally {
      await this.releaseSlot();
    }
  }

  private async routeSidecarOrLocal(
    context: BrowserContext,
    allowedOrigin: string,
    startMs: number,
    inlineAssets?: Record<string, InlineCaptureAsset>,
  ): Promise<void> {
    const useMemoryRoutes = this.vendorResolver !== undefined || inlineAssets !== undefined;
    await context.route('**/*', (route) => {
      const req = route.request();
      const url = req.url();
      const method = req.method().toUpperCase();

      if (!useMemoryRoutes) {
        return isAllowedCanvasAssetRequest({
          url,
          method,
          allowedOrigin,
          startMs,
        })
          ? route.continue()
          : route.abort();
      }

      if (url === 'about:blank' || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }

      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return route.abort();
      }

      if (method !== 'GET' && method !== 'HEAD') {
        return route.abort();
      }

      if (parsed.origin === VIRTUAL_VISION_ORIGIN) {
        if (parsed.pathname.startsWith('/vendor/') && this.vendorResolver) {
          const resolved = this.vendorResolver(parsed.pathname);
          if (!resolved) {
            return route.fulfill({
              status: 404,
              contentType: 'text/plain; charset=utf-8',
              body: 'Not Found',
            });
          }
          return route.fulfill({
            status: 200,
            headers: buildVendorHeaders(resolved.contentType),
            body: method === 'HEAD' ? '' : Buffer.from(resolved.content),
          });
        }
        if (parsed.pathname.startsWith('/oc-assets/')) {
          const key = parsed.pathname.slice('/oc-assets/'.length);
          const asset = inlineAssets && key ? inlineAssets[key] : undefined;
          if (!asset) {
            return route.fulfill({
              status: 404,
              contentType: 'text/plain; charset=utf-8',
              body: 'Not Found',
            });
          }
          return route.fulfill({
            status: 200,
            headers: buildInlineAssetHeaders(asset.mimeType),
            body: method === 'HEAD' ? '' : Buffer.from(asset.base64, 'base64'),
          });
        }
        return route.abort();
      }

      return isAllowedSidecarGoogleFont(parsed, method, startMs) ? route.continue() : route.abort();
    });
  }

  async captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult> {
    const timeoutMs = input.timeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS;
    const deadlineMs = Date.now() + timeoutMs;

    try {
      await this.acquireSlot(deadlineMs);
    } catch (err) {
      return {
        mode: 'static_fallback',
        fallbackReason: err instanceof Error ? err.message : String(err),
      };
    }

    let context: BrowserContext | null = null;
    let forceImmediateReset = false;
    let scheduleRecycle = false;

    try {
      const browser = await this.getBrowser();
      if (!browser) {
        return {
          mode: 'static_fallback',
          fallbackReason: 'Headless Chromium executable is unavailable.',
        };
      }

      const startMs = Date.now();
      const allowedOrigin = new URL(input.serverOrigin).origin;
      const fullPage = input.fullPage ?? true;
      const maxHeight = input.maxHeight ?? MAX_SCREENSHOT_HEIGHT_PX;
      const width = Math.max(200, Math.round(input.width));
      const height = Math.max(200, Math.round(input.height));
      const includeScreenshot = input.includeScreenshot ?? true;
      const domAudit = input.domAudit ?? true;
      const format: CaptureImageFormat = input.format ?? 'png';
      const jpegQuality = Math.min(
        100,
        Math.max(1, Math.round(input.quality ?? DEFAULT_JPEG_QUALITY)),
      );
      const deviceScaleFactor =
        input.maxWidth !== undefined && input.maxWidth > 0
          ? Math.min(1, input.maxWidth / width)
          : 1;

      const remainingBeforeCtx = Math.max(100, deadlineMs - Date.now());
      context = await raceTimeout(
        browser.newContext({
          viewport: { width, height },
          deviceScaleFactor,
        }),
        remainingBeforeCtx,
        'browser.newContext',
      );

      await this.routeSidecarOrLocal(context, allowedOrigin, startMs, input.assets);

      const page = await context.newPage();
      const runtimeErrors: string[] = [];
      page.on('pageerror', (err) => {
        runtimeErrors.push(err.message);
      });

      const usesGoogleFonts = GOOGLE_FONTS_RE.test(input.html);
      const runCapture = async (): Promise<RenderCaptureResult> => {
        await page.setContent(input.html, { waitUntil: 'load' });
        await page.evaluate(usesGoogleFonts ? FONT_SETTLE_SCRIPT : FONT_SETTLE_LOCAL_SCRIPT);

        let evalMetrics: (DomAuditMetrics & { docHeight: number }) | undefined;
        if (domAudit) {
          evalMetrics = (await page.evaluate(DOM_AUDIT_SCRIPT)) as DomAuditMetrics & {
            docHeight: number;
          };
        }

        let imageBytes: Uint8Array | undefined;
        let mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | undefined;
        if (includeScreenshot) {
          const screenshotOpts =
            format === 'jpeg'
              ? ({ type: 'jpeg', quality: jpegQuality } as const)
              : format === 'webp'
                ? ({ type: 'webp', quality: jpegQuality } as const)
                : ({ type: 'png' } as const);

          let buf: Buffer;
          if (fullPage) {
            const docHeight =
              evalMetrics?.docHeight ??
              ((await page.evaluate(
                'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)',
              )) as number);
            const targetHeight = Math.min(maxHeight, Math.max(height, docHeight));
            buf = await page.screenshot({
              ...screenshotOpts,
              clip: { x: 0, y: 0, width, height: targetHeight },
              fullPage: true,
            });
          } else {
            buf = await page.screenshot({
              ...screenshotOpts,
              clip: { x: 0, y: 0, width, height },
            });
          }
          imageBytes = new Uint8Array(buf);
          mimeType =
            format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
        }

        return {
          mode: 'chromium',
          ...(imageBytes ? { imageBytes, mimeType } : {}),
          ...(imageBytes && mimeType === 'image/png' ? { pngBytes: imageBytes } : {}),
          ...(evalMetrics
            ? {
                domMetrics: {
                  horizontalOverflowPx: evalMetrics.horizontalOverflowPx,
                  clippedSelectors: evalMetrics.clippedSelectors,
                  occludedSelectors: evalMetrics.occludedSelectors,
                  lowContrastSelectors: evalMetrics.lowContrastSelectors,
                  brokenImages: evalMetrics.brokenImages,
                  runtimeErrors,
                  ...(evalMetrics.contentFillRatio !== undefined
                    ? { contentFillRatio: evalMetrics.contentFillRatio }
                    : {}),
                  ...(evalMetrics.typographyScaleRatio !== undefined
                    ? { typographyScaleRatio: evalMetrics.typographyScaleRatio }
                    : {}),
                },
              }
            : {}),
        };
      };

      const remaining = Math.max(100, deadlineMs - Date.now());
      const result = await raceTimeout(runCapture(), remaining, 'captureHtml');
      this.rendersSinceLaunch += 1;
      return result;
    } catch (err) {
      if (!this.browser?.isConnected()) {
        forceImmediateReset = true;
      } else {
        scheduleRecycle = true;
      }
      return {
        mode: 'static_fallback',
        fallbackReason: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (context) {
        try {
          await raceTimeout(context.close(), 600, 'context.close');
        } catch {
          forceImmediateReset = true;
        }
      }
      if (forceImmediateReset) {
        await this.closeBrowser();
      } else if (scheduleRecycle && this.browser !== null) {
        this.recycling = true;
      }
      await this.releaseSlot();
    }
  }

  async renderPdfPages(
    pdfBytes: Uint8Array,
    maxPages = MAX_PDF_PREVIEW_PAGES,
  ): Promise<Uint8Array[]> {
    const { moduleBytes, workerBytes } = this.loadPdfJsAssets();
    const deadlineMs = Date.now() + 20_000;
    await this.acquireSlot(deadlineMs);

    let context: BrowserContext | null = null;
    let forceImmediateReset = false;
    try {
      const browser = await this.getBrowser();
      if (!browser) {
        throw new Error('Headless Chromium unavailable for PDF rasterization');
      }
      context = await browser.newContext({ viewport: { width: 1280, height: 1600 } });
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url === `${VIRTUAL_VISION_ORIGIN}/render.html`) {
          return route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!DOCTYPE html><html><body style="margin:0;background:#fff"><canvas id="pdf-canvas"></canvas><script type="module">
              import * as pdfjs from '${VIRTUAL_VISION_ORIGIN}/pdfjs/pdf.min.mjs';
              pdfjs.GlobalWorkerOptions.workerSrc = '${VIRTUAL_VISION_ORIGIN}/pdfjs/pdf.worker.min.mjs';
              window.__ocPdfJs = pdfjs;
              window.__ocRenderPdfPages = async (b64, limit) => {
                const binary = atob(b64);
                const data = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i += 1) {
                  data[i] = binary.charCodeAt(i);
                }
                const doc = await pdfjs.getDocument({ data }).promise;
                const total = Math.min(doc.numPages, Math.max(1, limit));
                const canvas = document.getElementById('pdf-canvas');
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                  throw new Error('2D canvas context unavailable');
                }
                const results = [];
                for (let pageNo = 1; pageNo <= total; pageNo += 1) {
                  const pdfPage = await doc.getPage(pageNo);
                  const baseVp = pdfPage.getViewport({ scale: 1 });
                  const scale = Math.min(2.5, ${PDF_PREVIEW_MAX_WIDTH} / Math.max(1, baseVp.width));
                  const vp = pdfPage.getViewport({ scale });
                  canvas.width = Math.min(${PDF_PREVIEW_MAX_WIDTH}, Math.round(vp.width));
                  canvas.height = Math.round(vp.height);
                  ctx.fillStyle = '#ffffff';
                  ctx.fillRect(0, 0, canvas.width, canvas.height);
                  await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
                  const dataUrl = canvas.toDataURL('image/jpeg', ${PDF_PREVIEW_JPEG_QUALITY});
                  results.push(dataUrl.slice(dataUrl.indexOf(',') + 1));
                }
                if (typeof doc.destroy === 'function') {
                  await doc.destroy();
                }
                return results;
              };
            </script></body></html>`,
          });
        }
        if (url === `${VIRTUAL_VISION_ORIGIN}/pdfjs/pdf.min.mjs`) {
          return route.fulfill({
            status: 200,
            contentType: 'application/javascript; charset=utf-8',
            body: moduleBytes,
          });
        }
        if (url === `${VIRTUAL_VISION_ORIGIN}/pdfjs/pdf.worker.min.mjs`) {
          return route.fulfill({
            status: 200,
            contentType: 'application/javascript; charset=utf-8',
            body: workerBytes,
          });
        }
        return route.abort();
      });

      const page = await context.newPage();
      await page.goto(`${VIRTUAL_VISION_ORIGIN}/render.html`, { waitUntil: 'load' });
      await page.waitForFunction('typeof window.__ocRenderPdfPages === "function"', {
        timeout: 10_000,
      });

      const base64Pdf = Buffer.from(pdfBytes).toString('base64');
      const evalExpr = `window.__ocRenderPdfPages(${JSON.stringify(base64Pdf)}, ${Math.max(1, Math.trunc(maxPages))})`;
      const pngBase64Pages = await raceTimeout(
        page.evaluate(evalExpr) as Promise<string[]>,
        Math.max(500, deadlineMs - Date.now()),
        'renderPdfPages',
      );

      this.rendersSinceLaunch += 1;
      return pngBase64Pages.map((b64) => new Uint8Array(Buffer.from(b64, 'base64')));
    } catch (err) {
      if (!this.browser?.isConnected()) {
        forceImmediateReset = true;
      }
      throw err;
    } finally {
      if (context) {
        await raceTimeout(context.close(), 600, 'pdfContext.close').catch(() => {
          forceImmediateReset = true;
        });
      }
      if (forceImmediateReset) {
        await this.closeBrowser();
      }
      await this.releaseSlot();
    }
  }

  async close(): Promise<void> {
    while (this.waitQueue.length > 0) {
      const entry = this.waitQueue.shift();
      entry?.reject(new Error('Renderer closed'));
    }
    await this.closeBrowser();
  }
}
