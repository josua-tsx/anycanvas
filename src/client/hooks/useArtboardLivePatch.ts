import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type { Artboard, BoardFont } from '../../shared/types.js';
import {
  type ArtboardRenderInputs,
  type CommittedArtboardState,
  createCommittedArtboardState,
  planArtboardUpdate,
} from '../lib/artboard-patch-plan.js';
import {
  buildIframeBridgeScript,
  type IframeBridgeEvent,
  postToIframe,
} from '../lib/iframe-bridge.js';

export interface UseArtboardLivePatchOptions {
  artboard: Pick<Artboard, 'id' | 'html' | 'tokensCss' | 'tweakControls'>;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  precompiledTailwindCss?: string;
  isCssPending: boolean;
  isVirtualized: boolean;
  registerIframe: (artboardId: string, el: HTMLIFrameElement | null) => void;
}

function areRenderInputsEqual(a: ArtboardRenderInputs, b: ArtboardRenderInputs): boolean {
  return (
    a.artboardId === b.artboardId &&
    a.html === b.html &&
    a.boardTokensCss === b.boardTokensCss &&
    a.artboardTokensCss === b.artboardTokensCss &&
    a.tweakControls === b.tweakControls &&
    a.boardFonts === b.boardFonts &&
    a.vendorBaseUrl === b.vendorBaseUrl &&
    a.assetBaseUrl === b.assetBaseUrl &&
    a.cloudCsp === b.cloudCsp &&
    a.precompiledTailwindCss === b.precompiledTailwindCss
  );
}

/**
 * Keeps an artboard iframe's `srcDoc` stable across compatible edits by dispatching
 * `oc:patch-document` (`mode: 'styles'` or `'body'`) instead of triggering full reloads.
 * Falls back cleanly to a full `srcDoc` reload on structural/script/Tailwind-mode changes
 * or if the iframe reports `oc:patch-applied` with `ok: false`.
 */
export function useArtboardLivePatch(options: UseArtboardLivePatchOptions): {
  srcdoc: string;
  handleIframeRef: (el: HTMLIFrameElement | null) => void;
} {
  const {
    artboard,
    boardTokensCss,
    boardFonts,
    vendorBaseUrl,
    assetBaseUrl,
    cloudCsp,
    precompiledTailwindCss,
    isCssPending,
    isVirtualized,
    registerIframe,
  } = options;

  const iframeElRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const committedRef = useRef<CommittedArtboardState | null>(null);
  const srcdocRef = useRef('');
  const patchSeqRef = useRef(0);
  const lastReloadNonceRef = useRef(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const registerIframeRef = useRef(registerIframe);
  registerIframeRef.current = registerIframe;
  const artboardIdRef = useRef(artboard.id);
  artboardIdRef.current = artboard.id;

  const handleIframeRef = useCallback((el: HTMLIFrameElement | null) => {
    if (el !== iframeElRef.current) {
      iframeElRef.current = el;
      if (!el) {
        readyRef.current = false;
        committedRef.current = null;
      }
    }
    registerIframeRef.current(artboardIdRef.current, el);
  }, []);

  // Listen for oc:ready and oc:patch-applied strictly from this iframe's own window.
  useLayoutEffect(() => {
    if (isVirtualized) {
      readyRef.current = false;
      committedRef.current = null;
      srcdocRef.current = '';
      return;
    }
    const onMessage = (event: MessageEvent) => {
      const iframe = iframeElRef.current;
      if (!iframe || event.source !== iframe.contentWindow) {
        return;
      }
      const msg = event.data as Partial<IframeBridgeEvent> | null;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'oc:ready' && msg.artboardId === artboard.id) {
        readyRef.current = true;
        return;
      }
      if (msg.type === 'oc:patch-applied' && msg.artboardId === artboard.id && msg.ok === false) {
        readyRef.current = false;
        committedRef.current = null;
        setReloadNonce((n) => n + 1);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isVirtualized, artboard.id]);

  // Build render inputs snapshot for the current render.
  const committed = committedRef.current;
  const effectivePrecompiledCss =
    isCssPending && committed ? committed.inputs.precompiledTailwindCss : precompiledTailwindCss;

  const nextInputs: ArtboardRenderInputs = {
    artboardId: artboard.id,
    html: artboard.html,
    boardTokensCss,
    artboardTokensCss: artboard.tokensCss ?? null,
    tweakControls: artboard.tweakControls ?? [],
    boardFonts,
    vendorBaseUrl,
    assetBaseUrl,
    cloudCsp,
    precompiledTailwindCss: effectivePrecompiledCss,
  };

  // Compute whether to keep the existing srcDoc (live patch) or perform a full srcDoc load/reload.
  let nextSrcdoc = srcdocRef.current;
  let pendingPatch: ReturnType<typeof planArtboardUpdate> | null = null;
  const forceReload = reloadNonce !== lastReloadNonceRef.current;
  const unchangedInputs =
    !forceReload && committed !== null && areRenderInputsEqual(committed.inputs, nextInputs);

  const buildFullSrcdoc = () =>
    renderArtboardDocument({
      artboard: {
        id: artboard.id,
        html: artboard.html,
        tokensCss: artboard.tokensCss,
        tweakControls: artboard.tweakControls,
      },
      boardTokensCss,
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
      bridgeScript: buildIframeBridgeScript(artboard.id),
      pauseAnimations: true,
      precompiledTailwindCss,
      previewNavigationGuard: true,
      scrollbarMode: 'hidden',
    });

  if (isVirtualized) {
    nextSrcdoc = '';
  } else if (unchangedInputs && srcdocRef.current) {
    nextSrcdoc = srcdocRef.current;
  } else if (isCssPending && srcdocRef.current) {
    // If only styles/tokens/tweaks changed while CSS fetch is in flight for the bumped version,
    // allow immediate styles-only patching without waiting for the redundant CSS fetch.
    if (
      !forceReload &&
      readyRef.current &&
      committed &&
      committed.inputs.html === nextInputs.html
    ) {
      const plan = planArtboardUpdate(committed, nextInputs, {
        isReady: true,
        isVirtualized: false,
        patchId: '',
      });
      if (plan.kind === 'patch') {
        pendingPatch = plan;
      }
    }
    nextSrcdoc = srcdocRef.current;
  } else if (!forceReload && srcdocRef.current && committed && readyRef.current) {
    const plan = planArtboardUpdate(committed, nextInputs, {
      isReady: true,
      isVirtualized: false,
      patchId: '',
    });
    if (plan.kind === 'noop') {
      nextSrcdoc = srcdocRef.current;
    } else if (plan.kind === 'patch') {
      pendingPatch = plan;
      nextSrcdoc = srcdocRef.current;
    } else {
      // Incompatible change -> full srcDoc reload.
      nextSrcdoc = buildFullSrcdoc();
    }
  } else {
    // Initial mount, not-ready update, or forced fallback reload.
    nextSrcdoc = buildFullSrcdoc();
    if (forceReload && nextSrcdoc === srcdocRef.current) {
      nextSrcdoc = `${nextSrcdoc}\n<!-- oc-reload:${reloadNonce} -->`;
    }
  }

  // Commit srcDoc transitions and dispatch live patches in layout effect (never mutate DOM during render).
  useLayoutEffect(() => {
    lastReloadNonceRef.current = reloadNonce;
    if (isVirtualized) {
      srcdocRef.current = '';
      committedRef.current = null;
      readyRef.current = false;
      return;
    }
    if (pendingPatch && pendingPatch.kind === 'patch') {
      const win = iframeElRef.current?.contentWindow;
      if (win) {
        patchSeqRef.current += 1;
        committedRef.current = pendingPatch.nextState;
        postToIframe(win, {
          ...pendingPatch.message,
          patchId: `p-${patchSeqRef.current}`,
        });
        return;
      }
      // Window unexpectedly unavailable -> force reload on next pass.
      readyRef.current = false;
      committedRef.current = null;
      setReloadNonce((n) => n + 1);
      return;
    }
    if (nextSrcdoc !== srcdocRef.current) {
      srcdocRef.current = nextSrcdoc;
      readyRef.current = false;
      committedRef.current = createCommittedArtboardState(nextInputs);
    }
  });

  return { srcdoc: nextSrcdoc, handleIframeRef };
}
