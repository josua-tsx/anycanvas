import { isReducedMotionActive } from '../hooks/useAnimatedPresence.js';

const FW = 320;
const FH = 200;

interface FbmTransitionFields {
  warpCloud: Float32Array;
  fineWisp: Float32Array;
  cloudLit: Float32Array;
}

interface LingerZone {
  x: number;
  y: number;
  rx: number;
  ry: number;
  start: number;
  end: number;
  peak: number;
  vx: number;
  vy: number;
}

let cachedFields: FbmTransitionFields | null = null;

function clamp(v: number, a = 0, b = 1): number {
  return Math.max(a, Math.min(b, v));
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function easeOutQuart(t: number): number {
  return 1 - (1 - t) ** 4;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function getTransitionFields(): FbmTransitionFields {
  if (cachedFields) {
    return cachedFields;
  }
  const field = new Float32Array(256 * 256);
  let seed = 6311;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < field.length; i += 1) {
    field[i] = rand();
  }
  const noise = (x: number, y: number) => {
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
  };
  const fog = (x: number, y: number) => {
    let n = 0;
    let cx = x;
    let cy = y;
    for (let a = 0.52; a > 0.014; a *= 0.54) {
      n += a * (noise(cx, cy) - 0.5);
      const z = cx;
      cx = 1.7 * cx + 1.12 * cy + 19;
      cy = 1.7 * cy - 1.12 * z + 31;
    }
    return n;
  };

  const warpCloud = new Float32Array(FW * FH);
  const fineWisp = new Float32Array(FW * FH);
  const cloudLit = new Float32Array(FW * FH);

  for (let y = 0; y < FH; y += 1) {
    const ny = y / FH;
    for (let x = 0; x < FW; x += 1) {
      const wx = fog(x / 52 + 13, y / 44 + 7) * 28;
      const wy = fog(x / 48 + 41, y / 40 + 29) * 22;
      const c1 = fog((x + wx) / 38 + 3, (y + wy) / 26 + 17);
      const c2 = fog((x - wx * 0.5) / 18 + 61, (y + wy * 0.4) / 14 + 9);
      const idx = y * FW + x;
      warpCloud[idx] = c1;
      fineWisp[idx] = c2;
      cloudLit[idx] = clamp(0.62 - ny * 0.2 + c1 * 0.78 + c2 * 0.34);
    }
  }

  cachedFields = { warpCloud, fineWisp, cloudLit };
  return cachedFields;
}

function sample2D(arr: Float32Array, fx: number, fy: number): number {
  const x = clamp(fx, 0, FW - 1.001);
  const y = clamp(fy, 0, FH - 1.001);
  const x0 = x | 0;
  const y0 = y | 0;
  const tx = x - x0;
  const ty = y - y0;
  const r0 = y0 * FW + x0;
  const r1 = r0 + FW;
  return (
    (arr[r0]! * (1 - tx) + arr[r0 + 1]! * tx) * (1 - ty) +
    (arr[r1]! * (1 - tx) + arr[r1 + 1]! * tx) * ty
  );
}

function makeLingerZones(fcx: number, fcy: number, fMaxR: number, uiDurSec: number): LingerZone[] {
  const anchors = [
    { x: 0.18, y: 0.24, rx: 0.26, ry: 0.16, life: 1.45, peak: 0.44, vx: 7.2, vy: -2.6 },
    { x: 0.77, y: 0.25, rx: 0.28, ry: 0.17, life: 1.95, peak: 0.46, vx: 8.8, vy: -3.0 },
    { x: 0.49, y: 0.54, rx: 0.24, ry: 0.15, life: 1.15, peak: 0.36, vx: 6.2, vy: -2.0 },
    { x: 0.24, y: 0.77, rx: 0.28, ry: 0.17, life: 2.35, peak: 0.46, vx: 8.0, vy: -3.4 },
    { x: 0.8, y: 0.74, rx: 0.29, ry: 0.18, life: 2.7, peak: 0.44, vx: 9.4, vy: -2.8 },
  ];

  return anchors.map((z) => {
    const px = (z.x + (Math.random() - 0.5) * 0.08) * FW;
    const py = (z.y + (Math.random() - 0.5) * 0.07) * FH;
    const zDist = Math.hypot(((px - fcx) / FW) * 0.92, ((py - fcy) / FW) * 1.12);
    const ratio = clamp(zDist / Math.max(0.05, fMaxR / FW), 0.03, 0.86);
    const arrivalNorm = 1 - (1 - ratio) ** 0.25;
    const arrivalSec = Math.max(0.02, arrivalNorm * uiDurSec - 0.06);
    const life = z.life + (Math.random() - 0.5) * 0.22;
    return {
      x: px,
      y: py,
      rx: z.rx * FW * (0.9 + Math.random() * 0.22),
      ry: z.ry * FH * (0.9 + Math.random() * 0.22),
      start: arrivalSec,
      end: arrivalSec + life,
      peak: z.peak,
      vx: z.vx * (0.85 + Math.random() * 0.3),
      vy: z.vy * (0.85 + Math.random() * 0.3),
    };
  });
}

export function shouldSkipCloudTransition(): boolean {
  if (typeof document === 'undefined') {
    return true;
  }
  if (isReducedMotionActive()) {
    return true;
  }
  return document.documentElement.getAttribute('data-cloud-motion') === 'false';
}

export interface BoardCloudTransitionOptions {
  originRect?: DOMRect | null;
  overlayEl?: HTMLElement | null;
  onUiHandoffDone?: () => void;
  onAllDone?: () => void;
}

let activeCancel: (() => void) | null = null;
let sharedPortalCanvas: HTMLCanvasElement | null = null;

export function cancelBoardCloudTransition(): void {
  if (activeCancel) {
    activeCancel();
    activeCancel = null;
  }
}

function ensurePortalCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  if (!sharedPortalCanvas?.isConnected) {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('data-testid', 'board-cloud-transition-canvas');
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100vw';
    canvas.style.height = '100vh';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '88';
    document.body.appendChild(canvas);
    sharedPortalCanvas = canvas;
  }
  return sharedPortalCanvas;
}

/**
 * Plays the decided Option C Atmospheric Cloud Aperture on board open, with
 * continuous domain-warped FBM lingering wisps clearing over ~2.7s without
 * blocking input.
 */
export function playBoardCloudTransition(options: BoardCloudTransitionOptions): () => void {
  cancelBoardCloudTransition();

  if (shouldSkipCloudTransition()) {
    options.onUiHandoffDone?.();
    options.onAllDone?.();
    return () => {};
  }

  const canvas = ensurePortalCanvas();
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) {
    options.onUiHandoffDone?.();
    options.onAllDone?.();
    return () => {};
  }

  const vw = Math.max(320, window.innerWidth);
  const vh = Math.max(320, window.innerHeight);
  canvas.width = vw;
  canvas.height = vh;

  const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
  const { warpCloud, fineWisp, cloudLit } = getTransitionFields();

  const buf = document.createElement('canvas');
  buf.width = FW;
  buf.height = FH;
  const bCtx = buf.getContext('2d');
  if (!bCtx) {
    options.onUiHandoffDone?.();
    options.onAllDone?.();
    return () => {};
  }
  const bIm = bCtx.createImageData(FW, FH);
  const bd = bIm.data;
  const shade = isDark ? ([14, 19, 29] as const) : ([188, 210, 234] as const);
  const light = isDark ? ([68, 82, 108] as const) : ([255, 255, 255] as const);
  for (let k = 0; k < FW * FH; k += 1) {
    const l = cloudLit[k]!;
    const p = k * 4;
    bd[p] = Math.round(shade[0] + (light[0] - shade[0]) * l);
    bd[p + 1] = Math.round(shade[1] + (light[1] - shade[1]) * l);
    bd[p + 2] = Math.round(shade[2] + (light[2] - shade[2]) * l);
    bd[p + 3] = 0;
  }

  const cx = options.originRect ? options.originRect.left + options.originRect.width / 2 : vw * 0.5;
  const cy = options.originRect ? options.originRect.top + options.originRect.height / 2 : vh * 0.5;
  const fcx = (cx / vw) * FW;
  const fcy = (cy / vh) * FH;
  const maxR = Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy)) * 1.18;
  const fMaxR = (maxR / vw) * FW;

  const uiDur = 540;
  const zones = makeLingerZones(fcx, fcy, fMaxR, uiDur / 1000);
  const totalDur = Math.max(uiDur, ...zones.map((z) => z.end * 1000)) + 80;

  const start = performance.now();
  let uiDone = false;
  let rafId = 0;
  let cancelled = false;

  const resetOverlayStyle = () => {
    const el = options.overlayEl;
    if (!el) {
      return;
    }
    el.style.webkitMaskImage = '';
    el.style.maskImage = '';
    el.style.transform = '';
    el.style.transformOrigin = '';
    el.style.opacity = '';
  };

  const cleanup = (finishCallbacks: boolean) => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    resetOverlayStyle();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (finishCallbacks) {
      if (!uiDone) {
        uiDone = true;
        options.onUiHandoffDone?.();
      }
      options.onAllDone?.();
    }
  };

  const frame = (now: number) => {
    if (cancelled) {
      return;
    }
    const elapsedMs = now - start;
    const elapsedSec = elapsedMs / 1000;
    const uiRaw = clamp(elapsedMs / uiDur);
    ctx.clearRect(0, 0, vw, vh);

    const el = options.overlayEl;
    if (!uiDone && el) {
      // Peel WorkspaceHomeOverlay outward via soft feathered radial aperture from clicked card
      const p = easeOutQuart(uiRaw);
      const innerR = Math.max(0, p * maxR - 130 * (1 - p * 0.35));
      const outerR = Math.max(innerR + 115, p * maxR + 125);
      const maskGrad = `radial-gradient(circle at ${cx.toFixed(1)}px ${cy.toFixed(1)}px, transparent ${innerR.toFixed(1)}px, #000 ${outerR.toFixed(1)}px)`;
      el.style.webkitMaskImage = maskGrad;
      el.style.maskImage = maskGrad;
      el.style.transformOrigin = `${cx.toFixed(1)}px ${cy.toFixed(1)}px`;
      el.style.transform = `scale(${(1 - easeOutCubic(uiRaw) * 0.026).toFixed(4)})`;
      el.style.opacity = String(clamp(1 - easeOutCubic(uiRaw) * 0.92));
    }

    if (!uiDone && uiRaw >= 1) {
      uiDone = true;
      resetOverlayStyle();
      options.onUiHandoffDone?.();
    }

    // Primary wave + synchronized lingering smoke pockets
    const pOpen = easeOutQuart(uiRaw);
    const front = (pOpen * fMaxR) / FW;
    const bandW = 0.24 + (1 - pOpen) * 0.08;
    const openWaveFade = uiRaw < 1 ? Math.sin(uiRaw ** 0.72 * Math.PI) * (isDark ? 0.76 : 0.84) : 0;

    const activeZones: Array<{
      cx: number;
      cy: number;
      invRx: number;
      invRy: number;
      erodeFront: number;
      strength: number;
      driftX: number;
      driftY: number;
    }> = [];

    for (const z of zones) {
      if (elapsedSec < z.start || elapsedSec > z.end) {
        continue;
      }
      const age = elapsedSec - z.start;
      const dur = Math.max(0.2, z.end - z.start);
      const fadeIn = smooth(clamp(age / 0.14));
      const erodeT = clamp(age / dur);
      const fadeOut = (1 - erodeT) ** 1.3;
      activeZones.push({
        cx: z.x + z.vx * age,
        cy: z.y + z.vy * age,
        invRx: 1 / (z.rx * (1 + erodeT * 0.26)),
        invRy: 1 / (z.ry * (1 + erodeT * 0.2)),
        erodeFront: -0.22 + erodeT ** 0.86 * 1.16,
        strength: z.peak * fadeIn * fadeOut * (isDark ? 0.88 : 1),
        driftX: z.vx * age * 0.55,
        driftY: z.vy * age * 0.55,
      });
    }

    const hasWave = uiRaw < 1;
    const hasLinger = activeZones.length > 0;
    if (hasWave || hasLinger) {
      for (let y = 0; y < FH; y += 1) {
        const dyWave = (y - fcy) / FW;
        const rowOff = y * FW;
        for (let x = 0; x < FW; x += 1) {
          const k = rowOff + x;
          let alpha = 0;

          if (hasWave) {
            const dxWave = (x - fcx) / FW;
            const dist = Math.hypot(dxWave * 0.92, dyWave * 1.12);
            const warpedDist = dist + warpCloud[k]! * 0.22 + fineWisp[k]! * 0.08;
            const ridge = smooth(clamp(1 - Math.abs(warpedDist - front) / bandW));
            const innerVapor =
              uiRaw < 0.45
                ? smooth(clamp(1 - warpedDist / (front + 0.14))) * (1 - uiRaw / 0.45) * 0.42
                : 0;
            const texture = smooth(clamp(0.42 + warpCloud[k]! * 1.35 + fineWisp[k]! * 0.55));
            alpha = (ridge * texture + innerVapor * texture) * openWaveFade;
          }

          if (hasLinger) {
            let lingerA = 0;
            for (let j = 0; j < activeZones.length; j += 1) {
              const z = activeZones[j]!;
              const ndx = (x - z.cx) * z.invRx;
              const ndy = (y - z.cy) * z.invRy;
              const d2 = ndx * ndx + ndy * ndy;
              if (d2 >= 1.45) {
                continue;
              }
              const sx = (((x - z.driftX) % FW) + FW) % FW;
              const sy = (((y - z.driftY) % FH) + FH) % FH;
              const w1 = sample2D(warpCloud, sx, sy);
              const w2 = sample2D(fineWisp, sx, sy);
              const radial = Math.sqrt(d2) + w1 * 0.48 + w2 * 0.22;
              const envelope = smooth(clamp((1.05 - radial) / 0.62));
              if (envelope <= 0.002) {
                continue;
              }
              const density = 0.52 + w1 * 1.15 + w2 * 0.55;
              const smokeMask = smooth(clamp((density - z.erodeFront) / 0.36));
              const za = envelope * smokeMask * z.strength;
              if (za > lingerA) {
                lingerA = za;
              }
            }
            alpha = 1 - (1 - alpha) * (1 - lingerA);
          }

          bd[k * 4 + 3] = Math.round(255 * clamp(alpha));
        }
      }

      bCtx.putImageData(bIm, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      const windX = hasWave ? -14 + pOpen * 22 : 8;
      const windY = hasWave ? 8 - pOpen * 16 : -8;
      ctx.drawImage(buf, windX - 12, windY - 12, vw + 24, vh + 24);
      ctx.restore();
    }

    if (elapsedMs >= totalDur) {
      cleanup(true);
      activeCancel = null;
      return;
    }

    rafId = window.requestAnimationFrame(frame);
  };

  rafId = window.requestAnimationFrame(frame);

  const cancel = () => {
    cancelled = true;
    cleanup(false);
  };
  activeCancel = cancel;
  return cancel;
}
