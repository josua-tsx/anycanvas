import { useCallback, useEffect, useRef, useState } from 'react';
import type { Artboard } from '../../shared/types.js';

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4.0;
export const CAMERA_MOVING_IDLE_MS = 120;

export interface CameraState {
  panX: number;
  panY: number;
  zoom: number;
}

export function clampZoom(value: number, decimals = 3): number {
  const mult = 10 ** decimals;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * mult) / mult));
}

export interface CameraSafeInsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function computeFocusCamera(
  worldX: number,
  worldY: number,
  minZoom: number,
  current: CameraState,
  viewport: { width: number; height: number },
  insets: CameraSafeInsets,
): CameraState {
  const targetZoom = clampZoom(Math.max(current.zoom, minZoom));
  const availW = Math.max(240, viewport.width - insets.left - insets.right);
  const availH = Math.max(200, viewport.height - insets.top - insets.bottom);
  const centerX = insets.left + availW / 2;
  const centerY = insets.top + availH / 2;
  return {
    panX: centerX - worldX * targetZoom,
    panY: centerY - worldY * targetZoom,
    zoom: targetZoom,
  };
}

/**
 * Manages the canvas camera with direct GPU DOM transforms (`applyCameraToDom`)
 * during active pan/wheel/pinch gestures and commits React state on idle.
 */
export function useCamera(
  viewportSizeRef: { current: { width: number; height: number } },
  safeInsetsRef?: { current: CameraSafeInsets },
  wheelAttachKey?: unknown,
) {
  const [camera, setCamera] = useState<CameraState>({ panX: 272, panY: 76, zoom: 0.75 });
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);
  const canvasSurfaceRef = useRef<HTMLDivElement | null>(null);
  const zoomPercentRef = useRef<HTMLSpanElement | null>(null);
  const cameraRef = useRef<CameraState>(camera);
  const zoomRef = useRef<number>(camera.zoom);
  const cancelCameraAnimationRef = useRef<(() => void) | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const cameraMovingTimerRef = useRef<number | null>(null);
  const pendingWheelRef = useRef<{
    panDx: number;
    panDy: number;
    zoomFactor: number;
    clientX: number;
    clientY: number;
  } | null>(null);

  const setCameraMovingAttr = useCallback((moving: boolean) => {
    if (typeof document === 'undefined') {
      return;
    }
    const root = document.documentElement;
    if (moving) {
      if (root.getAttribute('data-camera-moving') !== 'true') {
        root.setAttribute('data-camera-moving', 'true');
      }
    } else if (root.hasAttribute('data-camera-moving')) {
      root.removeAttribute('data-camera-moving');
    }
  }, []);

  const clearCameraMoving = useCallback(() => {
    if (cameraMovingTimerRef.current !== null) {
      window.clearTimeout(cameraMovingTimerRef.current);
      cameraMovingTimerRef.current = null;
    }
    setCameraMovingAttr(false);
  }, [setCameraMovingAttr]);

  const applyCameraToDom = useCallback(
    (next: CameraState) => {
      cameraRef.current = next;
      zoomRef.current = next.zoom;
      if (canvasSurfaceRef.current) {
        canvasSurfaceRef.current.style.transform = `translate3d(${next.panX}px, ${next.panY}px, 0) scale(${next.zoom})`;
      }
      if (zoomPercentRef.current) {
        zoomPercentRef.current.textContent = `${Math.round(next.zoom * 100)}%`;
      }
      setCameraMovingAttr(true);
      if (typeof window !== 'undefined') {
        if (cameraMovingTimerRef.current !== null) {
          window.clearTimeout(cameraMovingTimerRef.current);
        }
        cameraMovingTimerRef.current = window.setTimeout(() => {
          cameraMovingTimerRef.current = null;
          setCameraMovingAttr(false);
        }, CAMERA_MOVING_IDLE_MS);
      }
    },
    [setCameraMovingAttr],
  );

  const commitCamera = useCallback(
    (next: CameraState) => {
      cancelCameraAnimationRef.current?.();
      applyCameraToDom(next);
      clearCameraMoving();
      setCamera(next);
    },
    [applyCameraToDom, clearCameraMoving],
  );

  const animateCameraTo = useCallback(
    (target: CameraState, durationMs = 240, onDone?: (completed: boolean) => void) => {
      cancelCameraAnimationRef.current?.();
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (durationMs <= 0 || reducedMotion) {
        commitCamera({
          panX: target.panX,
          panY: target.panY,
          zoom: clampZoom(target.zoom),
        });
        onDone?.(true);
        return;
      }
      const start = { ...cameraRef.current };
      const startTime = performance.now();
      let rafId = 0;

      const step = (now: number) => {
        const raw = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - (1 - raw) ** 3;
        const next: CameraState = {
          panX: start.panX + (target.panX - start.panX) * eased,
          panY: start.panY + (target.panY - start.panY) * eased,
          zoom: clampZoom(start.zoom + (target.zoom - start.zoom) * eased),
        };
        applyCameraToDom(next);
        if (raw < 1) {
          rafId = window.requestAnimationFrame(step);
        } else {
          cancelCameraAnimationRef.current = null;
          clearCameraMoving();
          setCamera(next);
          onDone?.(true);
        }
      };

      cancelCameraAnimationRef.current = () => {
        window.cancelAnimationFrame(rafId);
        cancelCameraAnimationRef.current = null;
        clearCameraMoving();
        setCamera({ ...cameraRef.current });
        onDone?.(false);
      };
      rafId = window.requestAnimationFrame(step);
    },
    [applyCameraToDom, clearCameraMoving, commitCamera],
  );

  const focusWorldPoint = useCallback(
    (
      worldX: number,
      worldY: number,
      minZoom = 1.0,
      opts?: { forcePan?: boolean },
    ): Promise<boolean> => {
      const current = cameraRef.current;
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!opts?.forcePan && (current.zoom >= 0.95 || reducedMotion)) {
        return Promise.resolve(true);
      }
      const insets = safeInsetsRef?.current ?? { left: 48, top: 48, right: 48, bottom: 48 };
      const vw = canvasViewportRef.current?.clientWidth || viewportSizeRef.current.width || 1280;
      const vh = canvasViewportRef.current?.clientHeight || viewportSizeRef.current.height || 800;
      const target = computeFocusCamera(
        worldX,
        worldY,
        minZoom,
        current,
        { width: vw, height: vh },
        insets,
      );
      if (reducedMotion) {
        applyCameraToDom(target);
        commitCamera(target);
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        animateCameraTo(target, 240, resolve);
      });
    },
    [animateCameraTo, applyCameraToDom, commitCamera, safeInsetsRef, viewportSizeRef],
  );

  const fitArtboards = useCallback(
    (targets: Artboard[], animate = true) => {
      const insets = safeInsetsRef?.current ?? { left: 48, top: 48, right: 48, bottom: 48 };
      if (targets.length === 0) {
        animateCameraTo({ panX: insets.left, panY: insets.top, zoom: 0.75 }, animate ? 220 : 0);
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const a of targets) {
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x + a.width);
        maxY = Math.max(maxY, a.y + a.height);
      }
      const vw = canvasViewportRef.current?.clientWidth || viewportSizeRef.current.width || 1280;
      const vh = canvasViewportRef.current?.clientHeight || viewportSizeRef.current.height || 800;
      const availW = Math.max(240, vw - insets.left - insets.right);
      const availH = Math.max(200, vh - insets.top - insets.bottom);
      const boxW = Math.max(1, maxX - minX);
      const boxH = Math.max(1, maxY - minY);
      const nextZoom = clampZoom(Math.min(1, availW / boxW, availH / boxH));
      const panX = insets.left + (availW - boxW * nextZoom) / 2 - minX * nextZoom;
      const panY = insets.top + (availH - boxH * nextZoom) / 2 - minY * nextZoom;
      animateCameraTo({ panX, panY, zoom: nextZoom }, animate ? 240 : 0);
    },
    [animateCameraTo, safeInsetsRef, viewportSizeRef],
  );

  const computeZoomCamera = useCallback(
    (base: CameraState, clientX: number, clientY: number, factor: number): CameraState => {
      const nextZoom = clampZoom(base.zoom * factor);
      if (nextZoom === base.zoom) {
        return base;
      }
      const viewport = canvasViewportRef.current;
      if (!viewport) {
        return { ...base, zoom: nextZoom };
      }
      const rect = viewport.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const worldX = (px - base.panX) / base.zoom;
      const worldY = (py - base.panY) / base.zoom;
      return {
        panX: px - worldX * nextZoom,
        panY: py - worldY * nextZoom,
        zoom: nextZoom,
      };
    },
    [],
  );

  const applyZoomAtClientPoint = useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const next = computeZoomCamera(cameraRef.current, clientX, clientY, factor);
      commitCamera(next);
    },
    [commitCamera, computeZoomCamera],
  );

  const scheduleWheelFlush = useCallback(
    (
      deltaPanX: number,
      deltaPanY: number,
      zoomFactor: number,
      clientX: number,
      clientY: number,
    ) => {
      cancelCameraAnimationRef.current?.();
      const existing = pendingWheelRef.current;
      if (existing) {
        existing.panDx += deltaPanX;
        existing.panDy += deltaPanY;
        existing.zoomFactor *= zoomFactor;
        existing.clientX = clientX;
        existing.clientY = clientY;
      } else {
        pendingWheelRef.current = {
          panDx: deltaPanX,
          panDy: deltaPanY,
          zoomFactor,
          clientX,
          clientY,
        };
      }
      if (wheelRafRef.current !== null) {
        return;
      }
      wheelRafRef.current = window.requestAnimationFrame(() => {
        wheelRafRef.current = null;
        const batch = pendingWheelRef.current;
        pendingWheelRef.current = null;
        if (!batch) {
          return;
        }
        let next = cameraRef.current;
        if (batch.zoomFactor !== 1) {
          next = computeZoomCamera(next, batch.clientX, batch.clientY, batch.zoomFactor);
        }
        if (batch.panDx !== 0 || batch.panDy !== 0) {
          next = {
            ...next,
            panX: next.panX - batch.panDx,
            panY: next.panY - batch.panDy,
          };
        }
        applyCameraToDom(next);
        if (wheelCommitTimerRef.current !== null) {
          window.clearTimeout(wheelCommitTimerRef.current);
        }
        wheelCommitTimerRef.current = window.setTimeout(() => {
          wheelCommitTimerRef.current = null;
          clearCameraMoving();
          setCamera({ ...cameraRef.current });
        }, 80);
      });
    },
    [applyCameraToDom, clearCameraMoving, computeZoomCamera],
  );

  useEffect(() => {
    return () => {
      if (wheelRafRef.current !== null) {
        window.cancelAnimationFrame(wheelRafRef.current);
      }
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      clearCameraMoving();
      cancelCameraAnimationRef.current?.();
    };
  }, [clearCameraMoving]);

  useEffect(() => {
    void wheelAttachKey; // Re-run attachment when callers conditionally mount the canvas viewport
    const viewport = canvasViewportRef.current;
    if (!viewport) {
      return;
    }

    let lastGestureScale = 1;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const deltaPx =
          e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
        const clamped = Math.max(-100, Math.min(100, deltaPx));
        const sensitivity = e.deltaMode === 0 ? 0.007 : 0.0045;
        const factor = Math.exp(-clamped * sensitivity);
        scheduleWheelFlush(0, 0, factor, e.clientX, e.clientY);
      } else {
        e.preventDefault();
        scheduleWheelFlush(e.deltaX, e.deltaY, 1, e.clientX, e.clientY);
      }
    };

    const onGestureStart = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number };
      lastGestureScale = typeof ge.scale === 'number' && ge.scale > 0 ? ge.scale : 1;
    };

    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (typeof ge.scale === 'number' && ge.scale > 0 && lastGestureScale > 0) {
        const factor = ge.scale / lastGestureScale;
        lastGestureScale = ge.scale;
        const rect = viewport.getBoundingClientRect();
        const cx = typeof ge.clientX === 'number' ? ge.clientX : rect.left + rect.width / 2;
        const cy = typeof ge.clientY === 'number' ? ge.clientY : rect.top + rect.height / 2;
        scheduleWheelFlush(0, 0, factor, cx, cy);
      }
    };

    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      lastGestureScale = 1;
    };

    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('gesturestart', onGestureStart, {
      passive: false,
    } as AddEventListenerOptions);
    viewport.addEventListener('gesturechange', onGestureChange, {
      passive: false,
    } as AddEventListenerOptions);
    viewport.addEventListener('gestureend', onGestureEnd, {
      passive: false,
    } as AddEventListenerOptions);

    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('gesturestart', onGestureStart);
      viewport.removeEventListener('gesturechange', onGestureChange);
      viewport.removeEventListener('gestureend', onGestureEnd);
    };
  }, [scheduleWheelFlush, wheelAttachKey]);

  return {
    camera,
    setCamera,
    cameraRef,
    zoomRef,
    canvasViewportRef,
    canvasSurfaceRef,
    zoomPercentRef,
    cancelCameraAnimationRef,
    applyCameraToDom,
    commitCamera,
    animateCameraTo,
    focusWorldPoint,
    fitArtboards,
    applyZoomAtClientPoint,
    scheduleWheelFlush,
  };
}
