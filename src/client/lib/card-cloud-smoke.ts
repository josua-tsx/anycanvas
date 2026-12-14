import { getMistPaletteForTheme } from './cloud-mist.js';

const CW = 220;
const CH = 56;
const MAX_AMP = 24;
const RIBBON_W = 960;
const SWIRL_W = 640;

let sharedField: Float32Array | null = null;
let sharedSwirlField: Float32Array | null = null;
const ribbonCache = new Map<'light' | 'dark', HTMLCanvasElement[]>();

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function getField(): Float32Array {
  if (sharedField) {
    return sharedField;
  }
  let seed = 4271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  sharedField = Float32Array.from({ length: 256 * 256 }, rand);
  return sharedField;
}

function sampleNoise(field: Float32Array, x: number, y: number): number {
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

function fbmFog(field: Float32Array, x: number, y: number): number {
  let n = 0;
  let cx = x;
  let cy = y;
  for (let a = 0.52; a > 0.014; a *= 0.54) {
    n += a * (sampleNoise(field, cx, cy) - 0.5);
    const z = cx;
    cx = 1.7 * cx + 1.12 * cy + 19;
    cy = 1.7 * cy - 1.12 * z + 31;
  }
  return n;
}

function getSwirlField(): Float32Array {
  if (sharedSwirlField) {
    return sharedSwirlField;
  }
  const field = getField();
  const out = new Float32Array(SWIRL_W * CH);
  for (let y = 0; y < CH; y += 1) {
    for (let x = 0; x < SWIRL_W; x += 1) {
      out[y * SWIRL_W + x] =
        fbmFog(field, x / 20 + 7, y / 16 + 31) * 0.65 +
        fbmFog(field, x / 10 + 53, y / 9 + 11) * 0.35;
    }
  }
  sharedSwirlField = out;
  return out;
}

function getRibbonLayers(theme: 'light' | 'dark'): HTMLCanvasElement[] {
  const cached = ribbonCache.get(theme);
  if (cached) {
    return cached;
  }
  const field = getField();
  const palette = getMistPaletteForTheme(theme);
  const cShade = theme === 'dark' ? palette.shade : ([192, 206, 222] as const);
  const cLight = theme === 'dark' ? ([68, 78, 96] as const) : palette.light;

  const layers = [0, 1, 2].map((idx) => {
    const layer = document.createElement('canvas');
    layer.width = RIBBON_W;
    layer.height = CH;
    const ctx = layer.getContext('2d');
    if (!ctx) {
      return layer;
    }
    const im = ctx.createImageData(RIBBON_W, CH);
    const ld = im.data;
    const op = [0.64, 0.78, 0.94][idx] ?? 0.8;

    for (let x = 0; x < RIBBON_W; x += 1) {
      const h =
        25 +
        8.5 * Math.sin(x * 0.017 + idx * 2.3) +
        5.5 * Math.sin(x * 0.041 + idx * 1.1 + 1.4) +
        3.2 * Math.cos(x * 0.089 + idx * 2.9) -
        idx * 4.6;
      for (let y = 0; y < CH; y += 1) {
        const fromBot = CH - 1 - y;
        const f = fbmFog(field, x / 25 + idx * 17 + 19, fromBot / 20 + idx * 29);
        const depth = h - fromBot + f * 28;
        const alpha = smooth(clamp01((depth + 5) / 12)) * smooth(clamp01((CH - 1 - fromBot) / 13));
        if (alpha < 0.005) {
          continue;
        }
        const l = clamp01(
          0.5 +
            0.2 * idx +
            f * 0.7 +
            0.36 * Math.cos((depth - 2.5) / 6) +
            0.36 * fbmFog(field, x / 13 + idx * 7, fromBot / 12 + idx * 19),
        );
        const p = (y * RIBBON_W + x) * 4;
        ld[p] = cShade[0] + (cLight[0] - cShade[0]) * l;
        ld[p + 1] = cShade[1] + (cLight[1] - cShade[1]) * l;
        ld[p + 2] = cShade[2] + (cLight[2] - cShade[2]) * l;
        ld[p + 3] = Math.round(255 * alpha * op);
      }
    }
    ctx.putImageData(im, 0, 0);
    return layer;
  });

  ribbonCache.set(theme, layers);
  return layers;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 17;
}

function createPrng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CardCloudController {
  setHovered: (hovered: boolean) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setPaused: (paused: boolean) => void;
  destroy: () => void;
}

/**
 * Mounts a deterministic per-board 3-layer sub-pixel parallax cumulus ribbon
 * with brisk main-clear + lingering multi-spot hover smoke dissipation.
 */
export function mountCardCloudSmoke(
  canvas: HTMLCanvasElement,
  boardId: string,
  initialTheme: 'light' | 'dark',
  initialPaused: boolean,
): CardCloudController {
  canvas.width = CW;
  canvas.height = CH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      setHovered: () => {},
      setTheme: () => {},
      setPaused: () => {},
      destroy: () => {},
    };
  }

  const seed = hashSeed(boardId);
  const rng = createPrng(seed);
  const usableSpan = RIBBON_W - CW - MAX_AMP * 2;
  const layerCfg = [0, 1, 2].map((idx) => ({
    baseX:
      MAX_AMP +
      (Math.floor(
        (((seed + idx * 317) % 1000) / 1000) * usableSpan * 0.78 + rng() * usableSpan * 0.22,
      ) %
        usableSpan),
    flip: rng() > 0.5,
    yBias: (rng() - 0.5) * 4.5,
    dir: rng() > 0.5 ? 1 : -1,
    speed: 0.21 + idx * 0.09 + rng() * 0.08,
    ampX: 10 + idx * 5 + rng() * 3.5,
    phase: rng() * Math.PI * 2,
  }));

  // Per-card smoke threshold: bulk clears briskly (~0.55s), 3 small pockets linger to ~1.5s
  const swirlField = getSwirlField();
  const smokeThresh = new Float32Array(CW * CH);
  const swirlOff = Math.floor(rng() * (SWIRL_W - CW));
  const swirlFlip = rng() > 0.5;
  const centerBias = (rng() - 0.5) * 0.08;
  const p1x = 0.12 + rng() * 0.16;
  const p2x = 0.72 + rng() * 0.16;
  const p3x = 0.34 + rng() * 0.32;
  const p1w = 0.32 + rng() * 0.14;
  const p2w = 0.44 + rng() * 0.16;
  const p3w = 0.18 + rng() * 0.12;
  let tMin = Infinity;
  let tMax = -Infinity;

  for (let y = 0; y < CH; y += 1) {
    const v = (CH - 1 - y) / CH;
    for (let x = 0; x < CW; x += 1) {
      const u = x / CW;
      const centerDist = Math.abs(u - (0.5 + centerBias)) * 2;
      const sx = swirlOff + (swirlFlip ? CW - 1 - x : x);
      const swirl = swirlField[y * SWIRL_W + sx] ?? 0;
      const pocket =
        Math.exp(-(((u - p1x) / 0.11) ** 2)) * p1w +
        Math.exp(-(((u - p2x) / 0.11) ** 2)) * p2w +
        Math.exp(-(((u - p3x) / 0.09) ** 2)) * p3w;
      const val = centerDist * 0.34 + pocket + (1 - v) * 0.08 + (swirl + 0.5) * 0.48;
      smokeThresh[y * CW + x] = val;
      if (val < tMin) tMin = val;
      if (val > tMax) tMax = val;
    }
  }
  const tSpan = Math.max(0.001, tMax - tMin);
  for (let k = 0; k < CW * CH; k += 1) {
    smokeThresh[k] = (smokeThresh[k]! - tMin) / tSpan;
  }

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = CW;
  maskCanvas.height = CH;
  const mctx = maskCanvas.getContext('2d');
  const maskIm = mctx?.createImageData(CW, CH) ?? null;
  if (maskIm) {
    for (let i = 0; i < CW * CH; i += 1) {
      maskIm.data[i * 4] = 255;
      maskIm.data[i * 4 + 1] = 255;
      maskIm.data[i * 4 + 2] = 255;
    }
  }

  let theme: 'light' | 'dark' = initialTheme;
  let paused = initialPaused;
  let target = 0;
  let rawT = 0;
  let progress = 0;
  let time = rng() * 20;
  let rafId = 0;
  let lastNow = performance.now();
  let destroyed = false;

  const draw = () => {
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, CW, CH);
    if (progress >= 0.998) {
      return;
    }

    const layers = getRibbonLayers(theme);
    const baseRgb = theme === 'dark' ? ([26, 29, 36] as const) : ([255, 255, 255] as const);
    const riseY = -progress * 9.5;

    layers.forEach((layer, idx) => {
      const cfg = layerCfg[idx]!;
      const sx = cfg.baseX + Math.sin(time * cfg.speed + cfg.phase) * cfg.ampX * cfg.dir;
      const dy =
        cfg.yBias +
        Math.cos(time * (0.31 + idx * 0.08) + cfg.phase) * 1.4 +
        riseY * (0.7 + idx * 0.25);
      if (cfg.flip) {
        ctx.save();
        ctx.translate(CW, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(layer, -sx, dy);
        ctx.restore();
      } else {
        ctx.drawImage(layer, -sx, dy);
      }
    });

    const bottomFade = clamp01(1 - progress * 1.15);
    if (bottomFade > 0.01) {
      const grad = ctx.createLinearGradient(0, CH - 14, 0, CH);
      grad.addColorStop(0, `rgba(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]},0)`);
      grad.addColorStop(
        1,
        `rgba(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]},${bottomFade.toFixed(3)})`,
      );
      ctx.fillStyle = grad;
      ctx.fillRect(0, CH - 14, CW, 14);
    }

    if (progress > 0.002 && mctx && maskIm) {
      const front = progress * 1.38 - 0.34;
      const globalFade = clamp01((1 - progress) / 0.14);
      const md = maskIm.data;
      for (let k = 0; k < CW * CH; k += 1) {
        const m = smooth(clamp01((smokeThresh[k]! - front) / 0.34)) * globalFade;
        md[k * 4 + 3] = Math.round(255 * m);
      }
      mctx.putImageData(maskIm, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(maskCanvas, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
  };

  const schedule = () => {
    if (destroyed || rafId) {
      return;
    }
    lastNow = performance.now();
    rafId = window.requestAnimationFrame(tick);
  };

  const tick = (now: number) => {
    rafId = 0;
    if (destroyed) {
      return;
    }
    const dt = Math.min(50, Math.max(0, now - lastNow)) / 1000;
    lastNow = now;
    if (!paused) {
      time += dt;
    }

    let animatingHover = false;
    const dur = target > rawT ? 1.5 : 0.85;
    if (rawT !== target) {
      const dir = target > rawT ? 1 : -1;
      rawT = clamp01(rawT + (dir * dt) / dur);
      const desired = 1 - (1 - rawT) ** 2.35;
      progress += (desired - progress) * (1 - Math.exp(-dt * 12));
      if (rawT === target && Math.abs(progress - target) < 0.003) {
        progress = target;
      }
      animatingHover = true;
    } else if (Math.abs(progress - target) > 0.002) {
      progress += (target - progress) * (1 - Math.exp(-dt * 12));
      if (Math.abs(progress - target) < 0.003) {
        progress = target;
      }
      animatingHover = true;
    }

    draw();

    if (animatingHover || (!paused && progress < 0.998)) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  draw();
  if (!paused) {
    schedule();
  }

  return {
    setHovered(hovered: boolean) {
      target = hovered ? 1 : 0;
      if (paused) {
        // Under reduced motion / paused clouds, still allow crisp hover clear/reform
        rawT = target;
        progress = target;
        draw();
        return;
      }
      schedule();
    },
    setTheme(nextTheme: 'light' | 'dark') {
      if (theme === nextTheme) {
        return;
      }
      theme = nextTheme;
      draw();
    },
    setPaused(nextPaused: boolean) {
      paused = nextPaused;
      if (!paused) {
        schedule();
      } else {
        draw();
      }
    },
    destroy() {
      destroyed = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}
