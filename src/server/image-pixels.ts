import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface PaletteColor {
  hex: string;
  share: number;
}

export interface ImagePalette {
  colors: PaletteColor[];
  accents: string[];
  bands: { top: string; middle: string; bottom: string };
}

const MAX_DECODE_PIXELS = 40_000_000;
const SAMPLE_TARGET = 40_000;

/** Decodes JPEG/PNG bytes to RGBA. Returns null for other formats (webp, gif, svg). */
export function decodeImage(bytes: Uint8Array, mimeType: string): RgbaImage | null {
  try {
    if (mimeType === 'image/jpeg') {
      const img = jpeg.decode(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: MAX_DECODE_PIXELS / 1_000_000,
      });
      return { width: img.width, height: img.height, data: img.data };
    }
    if (mimeType === 'image/png') {
      const png = PNG.sync.read(Buffer.from(bytes));
      return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * True when JPEG/PNG bytes fail to decode. Other formats and images over the
 * decode cap are not checked, so large valid images are never reported corrupt.
 */
export function isCorruptImage(bytes: Uint8Array, mimeType: string): boolean {
  try {
    if (mimeType === 'image/jpeg') {
      jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: MAX_DECODE_PIXELS / 1_000_000 });
      return false;
    }
    if (mimeType === 'image/png') {
      const view = Buffer.from(bytes);
      if (view.length < 24) return true;
      if (view.readUInt32BE(16) * view.readUInt32BE(20) > MAX_DECODE_PIXELS) return false;
      PNG.sync.read(view);
      return false;
    }
  } catch (err) {
    return !(err instanceof Error && err.message.includes('maxResolutionInMP'));
  }
  return false;
}

export function encodeJpeg(img: RgbaImage, quality = 88): Uint8Array {
  return new Uint8Array(
    jpeg.encode({ width: img.width, height: img.height, data: Buffer.from(img.data) }, quality)
      .data,
  );
}

export function encodePng(img: RgbaImage): Uint8Array {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  return new Uint8Array(PNG.sync.write(png));
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

interface Bucket {
  r: number;
  g: number;
  b: number;
  n: number;
}

/**
 * Saturated colors grouped into 30° hue bins, so anti-aliased text and JPEG noise (which scatter
 * across many RGB buckets) still add up to one accent.
 */
function accentColors(img: RgbaImage, exclude: string[], count = 4): string[] {
  const stride = Math.max(1, Math.floor(Math.sqrt((img.width * img.height) / SAMPLE_TARGET)));
  const bins: Bucket[] = Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, n: 0 }));
  let total = 0;
  for (let y = 0; y < img.height; y += stride) {
    for (let x = 0; x < img.width; x += stride) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i + 3] ?? 0) < 128) {
        continue;
      }
      total += 1;
      const r = img.data[i] ?? 0;
      const g = img.data[i + 1] ?? 0;
      const b = img.data[i + 2] ?? 0;
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (max < 90 || d / max < 0.45) {
        continue;
      }
      const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const bin = bins[Math.round(h * 2) % 12]!;
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bin.n += 1;
    }
  }
  return bins
    .filter((bin) => bin.n / Math.max(1, total) >= 0.0015)
    .sort((a, b) => b.n - a.n)
    .map((bin) => toHex(bin.r / bin.n, bin.g / bin.n, bin.b / bin.n))
    .filter((hex) => exclude.every((c) => colorDistance(c, hex) >= 40))
    .slice(0, count);
}

function dominantColors(img: RgbaImage, y0: number, y1: number, count: number): PaletteColor[] {
  const rows = Math.max(1, y1 - y0);
  const stride = Math.max(1, Math.floor(Math.sqrt((img.width * rows) / SAMPLE_TARGET)));
  const buckets = new Map<number, Bucket>();
  let total = 0;
  for (let y = y0; y < y1; y += stride) {
    for (let x = 0; x < img.width; x += stride) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i + 3] ?? 0) < 128) {
        continue;
      }
      const r = img.data[i] ?? 0;
      const g = img.data[i + 1] ?? 0;
      const b = img.data[i + 2] ?? 0;
      total += 1;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.n += 1;
      buckets.set(key, bucket);
    }
  }
  if (buckets.size === 0) {
    return [];
  }

  const merged: Array<{ hex: string; n: number }> = [];
  for (const bucket of [...buckets.values()].sort((a, b) => b.n - a.n)) {
    const hex = toHex(bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n);
    const near = merged.find((m) => colorDistance(m.hex, hex) < 28);
    if (near) {
      near.n += bucket.n;
    } else {
      merged.push({ hex, n: bucket.n });
    }
  }
  return merged
    .sort((a, b) => b.n - a.n)
    .slice(0, count)
    .map((m) => ({ hex: m.hex, share: Math.round((m.n / total) * 1000) / 1000 }));
}

/**
 * Dominant colors overall, small but saturated accent colors the dominant list misses (status,
 * gain/loss, brand), and the dominant color of the top, middle, and bottom thirds.
 */
export function extractPalette(img: RgbaImage, count = 6): ImagePalette {
  const third = Math.floor(img.height / 3);
  const band = (y0: number, y1: number) => dominantColors(img, y0, y1, 1)[0]?.hex ?? '#000000';
  const colors = dominantColors(img, 0, img.height, count);
  return {
    colors,
    accents: accentColors(
      img,
      colors.map((c) => c.hex),
    ),
    bands: {
      top: band(0, third),
      middle: band(third, third * 2),
      bottom: band(third * 2, img.height),
    },
  };
}

export function cropImage(img: RgbaImage, x: number, y: number, w: number, h: number): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const start = ((y + row) * img.width + x) * 4;
    data.set(img.data.subarray(start, start + w * 4), row * w * 4);
  }
  return { width: w, height: h, data };
}

/** Splits an image into an n×n grid, row by row. Edge pixels left over by rounding are dropped. */
export function splitGrid(img: RgbaImage, n: number): RgbaImage[] {
  const tileW = Math.floor(img.width / n);
  const tileH = Math.floor(img.height / n);
  const tiles: RgbaImage[] = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      tiles.push(cropImage(img, c * tileW, r * tileH, tileW, tileH));
    }
  }
  return tiles;
}

/** Scales to fit inside a box, keeping aspect ratio (nearest neighbour). */
export function resizeToFit(img: RgbaImage, boxWidth: number, boxHeight: number): RgbaImage {
  const scale = Math.min(boxWidth / img.width, boxHeight / img.height);
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / width));
      const si = (sy * img.width + sx) * 4;
      data.set(img.data.subarray(si, si + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/**
 * Places images left to right on a neutral grey canvas, each fitted into the same box so a wide
 * reference cannot shrink a narrow artboard. Images are top-aligned.
 */
export function sideBySide(
  images: RgbaImage[],
  box: { width: number; height: number },
  gap = 24,
): RgbaImage {
  const scaled = images.map((img) => resizeToFit(img, box.width, box.height));
  const width = scaled.reduce((sum, img) => sum + img.width, 0) + gap * (scaled.length + 1);
  const outH = Math.max(...scaled.map((img) => img.height)) + gap * 2;
  const data = new Uint8Array(width * outH * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 64;
    data[i + 1] = 64;
    data[i + 2] = 64;
    data[i + 3] = 255;
  }
  let x0 = gap;
  for (const img of scaled) {
    for (let y = 0; y < img.height; y += 1) {
      const src = img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4);
      data.set(src, ((y + gap) * width + x0) * 4);
    }
    x0 += img.width + gap;
  }
  return { width, height: outH, data };
}

/** Reference colors with no close match in the artboard (likely drift), largest share first. */
export function paletteDrift(
  reference: ImagePalette,
  artboard: ImagePalette,
  threshold = 40,
): Array<{ reference: string; closestInArtboard: string; distance: number }> {
  const drift: Array<{ reference: string; closestInArtboard: string; distance: number }> = [];
  for (const ref of reference.colors.filter((c) => c.share >= 0.04)) {
    let best = { hex: '#000000', d: Infinity };
    for (const art of artboard.colors) {
      const d = colorDistance(ref.hex, art.hex);
      if (d < best.d) {
        best = { hex: art.hex, d };
      }
    }
    if (best.d > threshold) {
      drift.push({ reference: ref.hex, closestInArtboard: best.hex, distance: Math.round(best.d) });
    }
  }
  return drift;
}
