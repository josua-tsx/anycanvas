import { describe, expect, it } from 'vitest';
import {
  colorDistance,
  decodeImage,
  encodeJpeg,
  encodePng,
  extractPalette,
  isCorruptImage,
  paletteDrift,
  type RgbaImage,
  sideBySide,
  splitGrid,
} from '../../src/server/image-pixels.js';

function solidBands(
  width: number,
  height: number,
  colors: Array<[number, number, number]>,
): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  const bandH = Math.ceil(height / colors.length);
  for (let y = 0; y < height; y += 1) {
    const [r, g, b] = colors[Math.min(colors.length - 1, Math.floor(y / bandH))]!;
    for (let x = 0; x < width; x += 1) {
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

describe('image-pixels', () => {
  it('round-trips PNG and JPEG and returns null for unsupported formats', () => {
    const img = solidBands(20, 10, [[188, 220, 255]]);
    const png = decodeImage(encodePng(img), 'image/png');
    expect(png).toMatchObject({ width: 20, height: 10 });
    const jpg = decodeImage(encodeJpeg(img), 'image/jpeg');
    expect(jpg).toMatchObject({ width: 20, height: 10 });
    expect(decodeImage(new Uint8Array([1, 2, 3]), 'image/webp')).toBeNull();
    expect(decodeImage(new Uint8Array([1, 2, 3]), 'image/png')).toBeNull();
  });

  it('flags truncated PNG/JPEG data but skips other formats and over-cap headers', () => {
    const img = solidBands(32, 32, [[188, 220, 255]]);
    const png = encodePng(img);
    const jpg = encodeJpeg(img);
    expect(isCorruptImage(png, 'image/png')).toBe(false);
    expect(isCorruptImage(jpg, 'image/jpeg')).toBe(false);
    expect(isCorruptImage(png.slice(0, png.length >> 1), 'image/png')).toBe(true);
    expect(isCorruptImage(jpg.slice(0, jpg.length >> 1), 'image/jpeg')).toBe(true);
    expect(isCorruptImage(new Uint8Array([1, 2, 3]), 'image/webp')).toBe(false);
    const huge = Buffer.from(png);
    huge.writeUInt32BE(100_000, 16);
    huge.writeUInt32BE(100_000, 20);
    expect(isCorruptImage(new Uint8Array(huge), 'image/png')).toBe(false);
  });

  it('extracts dominant colors and top/middle/bottom bands', () => {
    const img = solidBands(90, 90, [
      [188, 220, 255],
      [255, 255, 255],
      [11, 111, 232],
    ]);
    const palette = extractPalette(img);
    expect(palette.colors).toHaveLength(3);
    expect(palette.colors.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1, 1);
    expect(colorDistance(palette.bands.top, '#bcdcff')).toBeLessThan(4);
    expect(colorDistance(palette.bands.middle, '#ffffff')).toBeLessThan(4);
    expect(colorDistance(palette.bands.bottom, '#0b6fe8')).toBeLessThan(4);
  });

  it('splits a grid row by row and composes side by side at a shared height', () => {
    const img: RgbaImage = solidBands(40, 40, [[255, 0, 0]]);
    for (let y = 0; y < 40; y += 1) {
      for (let x = 20; x < 40; x += 1) {
        img.data.set([0, 0, 255, 255], (y * 40 + x) * 4);
      }
    }
    const tiles = splitGrid(img, 2);
    expect(tiles).toHaveLength(4);
    expect(tiles.every((t) => t.width === 20 && t.height === 20)).toBe(true);
    expect(Array.from(tiles[0]!.data.slice(0, 3))).toEqual([255, 0, 0]);
    expect(Array.from(tiles[1]!.data.slice(0, 3))).toEqual([0, 0, 255]);

    const wideRef = solidBands(400, 100, [[0, 0, 0]]);
    const tallArtboard = solidBands(50, 100, [[0, 0, 0]]);
    const combo = sideBySide([wideRef, tallArtboard], { width: 100, height: 100 }, 10);
    expect(combo.height).toBe(10 + 100 + 10);
    expect(combo.width).toBe(10 + 100 + 10 + 50 + 10);
  });

  it('reports small saturated accents that the dominant colors miss', () => {
    const img = solidBands(100, 100, [[5, 5, 5]]);
    for (let y = 0; y < 3; y += 1) {
      for (let x = 0; x < 100; x += 1) {
        img.data.set([61, 220, 132, 255], (y * 100 + x) * 4);
        img.data.set([255, 90, 95, 255], ((99 - y) * 100 + x) * 4);
      }
    }
    const palette = extractPalette(img, 1);
    expect(palette.colors.map((c) => c.hex)).toEqual(['#050505']);
    expect(palette.accents.some((a) => colorDistance(a, '#3ddc84') < 10)).toBe(true);
    expect(palette.accents.some((a) => colorDistance(a, '#ff5a5f') < 10)).toBe(true);
    expect(extractPalette(solidBands(30, 30, [[5, 5, 5]])).accents).toEqual([]);
  });

  it('reports reference colors the artboard is missing', () => {
    const reference = extractPalette(
      solidBands(30, 30, [
        [188, 220, 255],
        [255, 255, 255],
      ]),
    );
    const tooSaturated = extractPalette(
      solidBands(30, 30, [
        [90, 163, 242],
        [255, 255, 255],
      ]),
    );
    const matching = extractPalette(
      solidBands(30, 30, [
        [190, 221, 252],
        [255, 255, 255],
      ]),
    );
    const drift = paletteDrift(reference, tooSaturated);
    expect(drift).toHaveLength(1);
    expect(colorDistance(drift[0]!.reference, '#bcdcff')).toBeLessThan(4);
    expect(paletteDrift(reference, matching)).toEqual([]);
  });
});
