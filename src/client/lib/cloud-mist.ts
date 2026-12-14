export type RgbTuple = [number, number, number];

export interface MistPalette {
  shade: RgbTuple;
  light: RgbTuple;
}

const LIGHT_PALETTE: MistPalette = { shade: [173, 181, 194], light: [255, 255, 255] };
const DARK_PALETTE: MistPalette = { shade: [15, 17, 22], light: [52, 57, 67] };

const bankCache = new Map<string, HTMLCanvasElement[]>();
let sharedField: Float32Array | null = null;

function getField(): Float32Array {
  if (sharedField) {
    return sharedField;
  }
  let seed = 714;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  sharedField = Float32Array.from({ length: 65536 }, rand);
  return sharedField;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function noise(field: Float32Array, x: number, y: number): number {
  let i = Math.floor(x);
  const j = Math.floor(y);
  const u = smooth(x - i);
  const v = smooth(y - j);
  const a = (j & 255) * 256;
  const b = ((j + 1) & 255) * 256;
  const k = (i + 1) & 255;
  i &= 255;
  return (
    (field[a + i]! * (1 - u) + field[a + k]! * u) * (1 - v) +
    (field[b + i]! * (1 - u) + field[b + k]! * u) * v
  );
}

function fog(field: Float32Array, x: number, y: number): number {
  let n = 0;
  for (let a = 0.52; a > 0.009; a *= 0.55) {
    n += a * (noise(field, x, y) - 0.5);
    const z = x;
    x = 1.7 * x + 1.12 * y + 19;
    y = 1.7 * y - 1.12 * z + 31;
  }
  return n;
}

function renderCloudBank(index: number, side: 0 | 1, palette: MistPalette): HTMLCanvasElement {
  const layer = document.createElement('canvas');
  layer.width = 912;
  layer.height = 172;
  const ctx = layer.getContext('2d');
  if (!ctx) {
    return layer;
  }
  const field = getField();
  const im = ctx.createImageData(912, 172);
  const d = im.data;
  const { shade, light } = palette;
  const layerOpacity = [0.63, 0.76, 0.83][index] ?? 0.75;

  for (let x = 0; x < 912; x += 1) {
    const u = (x - 56) / 800;
    const fade = smooth(clamp01((u - 0.04) / 0.53));
    const h =
      fade * (94 + 25 * Math.sin(15 * u + side * 4) + 14 * Math.sin(33 * u + index * 2)) -
      index * 23;
    for (let y = 0; y < 165; y += 1) {
      const f = fog(field, x / 76 + index * 12 + side * 63, y / 59 + index * 34);
      const depth = h - y + f * 108;
      const alpha = fade * smooth(clamp01((depth + 15) / 33)) * smooth(clamp01((165 - y) / 44));
      if (alpha < 0.005) {
        continue;
      }
      const l = clamp01(
        0.55 +
          0.19 * index +
          f * 0.67 +
          0.41 * Math.cos((depth - 4) / 13) +
          0.45 * fog(field, x / 41 + side * 6, y / 37 + index * 24),
      );
      const p = (y * 912 + x) * 4;
      d[p] = shade[0] + (light[0] - shade[0]) * l;
      d[p + 1] = shade[1] + (light[1] - shade[1]) * l;
      d[p + 2] = shade[2] + (light[2] - shade[2]) * l;
      d[p + 3] = 255 * alpha * layerOpacity;
    }
  }
  ctx.putImageData(im, 0, 0);
  return layer;
}

export function getCloudBanks(palette: MistPalette, side: 0 | 1): HTMLCanvasElement[] {
  const key = `${palette.shade.join(',')}|${palette.light.join(',')}|${side}`;
  const cached = bankCache.get(key);
  if (cached) {
    return cached;
  }
  const banks = [0, 1, 2].map((i) => renderCloudBank(i, side, palette));
  bankCache.set(key, banks);
  return banks;
}

export function getMistPaletteForTheme(theme: 'light' | 'dark'): MistPalette {
  return theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
}

export function drawMistPreviewThumbnail(canvas: HTMLCanvasElement, theme: 'light' | 'dark'): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }
  const banks = getCloudBanks(getMistPaletteForTheme(theme), 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const layer of banks) {
    ctx.drawImage(layer, 220, 0, 580, 172, 0, 0, canvas.width, canvas.height);
  }
}

interface PartingMark {
  x: number;
  y: number;
  t: number;
  dir: -1 | 1;
}

export interface MountCloudMistOptions {
  getActive: () => boolean;
  getPalette: () => MistPalette;
  enableCursorParting?: boolean;
}

export function mountCloudMist(
  canvas: HTMLCanvasElement,
  side: 0 | 1,
  options: MountCloudMistOptions,
): { refresh: () => void; pause: () => void; destroy: () => void } {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { refresh: () => {}, pause: () => {}, destroy: () => {} };
  }

  let marks: PartingMark[] = [];
  let prev: { x: number; y: number; t: number } | null = null;
  let frame = 0;
  let last = 0;
  let time = 0;
  let dirSeed = 714;
  const nextRand = () => {
    dirSeed = (Math.imul(dirSeed, 1664525) + 1013904223) >>> 0;
    return dirSeed / 4294967296;
  };

  const paint = (now: number) => {
    frame = 0;
    const active = options.getActive();
    if (active) {
      frame = window.requestAnimationFrame(paint);
    }
    if (active && marks.length === 0 && now - last < 40) {
      return;
    }
    time += Math.min(80, Math.max(0, now - last)) * 0.001;
    last = now;

    const palette = options.getPalette();
    const layers = getCloudBanks(palette, side);
    const lightStr = `${palette.light[0]},${palette.light[1]},${palette.light[2]}`;

    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, 800, 172);
    marks = marks.filter((p) => now - p.t < 1350);

    layers.forEach((layer, i) => {
      const dx = 36 * Math.sin(time * (0.095 + i * 0.034) + i * 2 + side);
      const dy = 3 * Math.cos(time * 0.32 + i) - 3;
      ctx.drawImage(layer, dx - 56, dy);
    });

    if (marks.length > 0) {
      ctx.globalCompositeOperation = 'destination-out';
      for (const p of marks) {
        const age = (now - p.t) / 1350;
        const life = 1 - age;
        const r = 34 + age * 15;
        const x = p.x + age * 16;
        const y = p.y + Math.sin(p.x / 24) * age * 11;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(0,0,0,${life * life})`);
        g.addColorStop(0.42, `rgba(0,0,0,${0.68 * life * life})`);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }

      ctx.globalCompositeOperation = 'source-over';
      for (const p of marks) {
        const age = (now - p.t) / 1350;
        if (p.y > 110 || p.x < 185) {
          continue;
        }
        ctx.globalAlpha = 0.36 * Math.sin(Math.PI * age);
        const s = age * 24;
        const x = p.x + s;
        const y = p.y + p.dir * (13 + s);
        const g = ctx.createRadialGradient(x, y, 0, x, y, 24);
        g.addColorStop(0, `rgb(${lightStr})`);
        g.addColorStop(1, `rgba(${lightStr},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(x - 24, y - 24, 48, 48);
      }
      ctx.globalAlpha = 1;
    }
  };

  const pause = () => {
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    prev = null;
  };

  const refresh = () => {
    pause();
    marks = [];
    last = 0;
    paint(performance.now());
  };

  const onPointerLeave = () => {
    prev = null;
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!options.enableCursorParting || !options.getActive() || e.pointerType === 'touch') {
      prev = null;
      return;
    }
    const target = e.target as Element | null;
    if (target?.closest('button,aside,footer,nav,label,dialog,input,textarea')) {
      prev = null;
      return;
    }
    const box = canvas.getBoundingClientRect();
    const x = side ? box.right - e.clientX : e.clientX - box.left;
    const y = side ? box.bottom - e.clientY : e.clientY - box.top;
    const t = performance.now();
    if (x < 0 || x > 800 || y < 0 || y > 172) {
      prev = null;
      return;
    }
    if (!prev || t - prev.t > 100) {
      prev = { x, y, t };
    }
    const dist = Math.hypot(x - prev.x, y - prev.y);
    if (dist < 4 && t !== prev.t) {
      return;
    }
    const n = Math.max(1, Math.ceil(dist / 8));
    for (let i = 1; i <= n; i += 1) {
      marks.push({
        x: prev.x + ((x - prev.x) * i) / n,
        y: prev.y + ((y - prev.y) * i) / n,
        t,
        dir: nextRand() < 0.5 ? -1 : 1,
      });
    }
    prev = { x, y, t };
    if (marks.length > 160) {
      marks.splice(0, marks.length - 160);
    }
  };

  if (options.enableCursorParting !== false) {
    document.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
  }

  refresh();

  return {
    refresh,
    pause,
    destroy: () => {
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      if (options.enableCursorParting !== false) {
        document.removeEventListener('pointerleave', onPointerLeave);
        window.removeEventListener('pointermove', onPointerMove);
      }
    },
  };
}
