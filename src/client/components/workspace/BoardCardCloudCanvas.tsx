import { useEffect, useRef } from 'react';
import { type CardCloudController, mountCardCloudSmoke } from '../../lib/card-cloud-smoke.js';

function readTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') {
    return 'dark';
  }
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function readPaused(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const root = document.documentElement;
  if (
    root.getAttribute('data-reduce-motion') === 'true' ||
    root.getAttribute('data-cloud-motion') === 'false'
  ) {
    return true;
  }
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export interface BoardCardCloudCanvasProps {
  boardId: string;
  hovered: boolean;
}

export function BoardCardCloudCanvas({ boardId, hovered }: BoardCardCloudCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctrlRef = useRef<CardCloudController | null>(null);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) {
      return;
    }
    const ctrl = mountCardCloudSmoke(el, boardId, readTheme(), readPaused());
    ctrlRef.current = ctrl;

    const observer = new MutationObserver(() => {
      ctrl.setTheme(readTheme());
      ctrl.setPaused(readPaused());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-cloud-motion', 'data-reduce-motion'],
    });

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMq = () => ctrl.setPaused(readPaused());
    mq?.addEventListener('change', onMq);

    return () => {
      observer.disconnect();
      mq?.removeEventListener('change', onMq);
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, [boardId]);

  useEffect(() => {
    ctrlRef.current?.setHovered(hovered);
  }, [hovered]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-[54px] z-[2] block"
    />
  );
}
