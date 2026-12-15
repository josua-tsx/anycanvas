import {
  buildFlowBridgeClickBranch,
  buildFlowBridgeHelpers,
  buildFlowBridgeKeydownBranch,
  buildFlowBridgeMessageBranch,
} from './iframe-bridge-flows.js';
import {
  buildInspectBridgeClickBranch,
  buildInspectBridgeHelpers,
  buildInspectBridgeKeydownBranch,
  buildInspectBridgeMessageBranch,
  buildInspectBridgeMousemoveBranch,
  type InspectedAssetEntry,
  type InspectedElementPayload,
  type InspectedElementRect,
} from './iframe-bridge-inspect.js';

export type { InspectedAssetEntry, InspectedElementPayload, InspectedElementRect };

export type ToolMode =
  | 'select'
  | 'hand'
  | 'artboard'
  | 'comment'
  | 'edit'
  | 'interact'
  | 'flow'
  | 'prototype';

export type PrototypeShortcut = 'escape' | 'back' | 'restart' | 'hotspots';

export interface ResolvedPinPosition {
  id: string;
  left: number;
  top: number;
  width?: number;
  height?: number;
  resolvedBy: 'selector' | 'fallback';
}

export type IframeBridgeEvent =
  | {
      type: 'oc:ready';
      artboardId: string;
    }
  | {
      type: 'oc:comment-escape';
      artboardId: string;
    }
  | {
      type: 'oc:runtime-error';
      artboardId: string;
      message: string;
    }
  | {
      type: 'oc:element-picked';
      artboardId: string;
      selector: string;
      elementSnippet: string;
      xPct: number;
      yPct: number;
    }
  | {
      type: 'oc:region-picked';
      artboardId: string;
      selector: string;
      elementSnippet: string;
      xPct: number;
      yPct: number;
      wPct: number;
      hPct: number;
    }
  | {
      type: 'oc:inline-text-commit';
      artboardId: string;
      selector: string;
      nodePath: number[];
      oldText: string;
      newText: string;
    }
  | {
      type: 'oc:pin-positions';
      artboardId: string;
      positions: ResolvedPinPosition[];
    }
  | {
      type: 'oc:wheel-zoom';
      artboardId: string;
      deltaY: number;
      deltaMode: number;
      clientX: number;
      clientY: number;
    }
  | {
      type: 'oc:space-key';
      artboardId: string;
      pressed: boolean;
    }
  | {
      type: 'oc:export-png-result';
      artboardId: string;
      requestId: string;
      dataUrl?: string;
      error?: string;
    }
  | {
      type: 'oc:flow-trigger-picked';
      artboardId: string;
      selector: string;
      elementSnippet: string;
      suggestedLabel: string;
      clientX?: number;
      clientY?: number;
    }
  | {
      type: 'oc:flow-screen-picked';
      artboardId: string;
      clientX?: number;
      clientY?: number;
    }
  | {
      type: 'oc:flow-non-interactive-click';
      artboardId: string;
    }
  | {
      type: 'oc:flow-escape';
      artboardId: string;
    }
  | {
      type: 'oc:flow-navigate';
      artboardId: string;
      flowId: string;
    }
  | {
      type: 'oc:flow-dead-click';
      artboardId: string;
    }
  | {
      type: 'oc:prototype-shortcut';
      artboardId: string;
      shortcut: PrototypeShortcut;
    }
  | {
      type: 'oc:flow-selector-status';
      artboardId: string;
      statusByFlowId: Record<string, boolean>;
    }
  | {
      type: 'oc:flow-trigger-rect';
      artboardId: string;
      requestId: string;
      flowId: string;
      found: boolean;
      rect: { left: number; top: number; width: number; height: number } | null;
      viewport: { width: number; height: number };
    }
  | {
      type: 'oc:inspect-element-picked';
      artboardId: string;
      element: InspectedElementPayload | null;
    }
  | {
      type: 'oc:inspect-assets-list';
      artboardId: string;
      requestId?: string;
      assets: InspectedAssetEntry[];
    }
  | {
      type: 'oc:inspect-escape';
      artboardId: string;
    };

export type HostToIframeMessage =
  | {
      type: 'oc:set-mode';
      mode: ToolMode;
      comments?: Array<{
        id: string;
        selector: string | null;
        xPct: number;
        yPct: number;
        wPct?: number | null;
        hPct?: number | null;
        index: number;
      }>;
      highlightedCommentId?: string | null;
    }
  | {
      type: 'oc:set-animations';
      playing: boolean;
    }
  | {
      type: 'oc:preview-tokens';
      layer: 'board' | 'artboard';
      css: string;
    }
  | {
      type: 'oc:preview-tweaks';
      layer?: 'board' | 'artboard';
      css?: string;
      dataAttrs?: Record<string, string | null>;
    }
  | {
      type: 'oc:resolve-pins';
      pins: Array<{
        id: string;
        selector: string | null;
        xPct: number;
        yPct: number;
        wPct?: number | null;
        hPct?: number | null;
      }>;
    }
  | {
      type: 'oc:export-png';
      requestId: string;
      width: number;
      height: number;
    }
  | {
      type: 'oc:inspect-mode';
      enabled: boolean;
    }
  | {
      type: 'oc:inspect-collect-assets';
      requestId: string;
    }
  | {
      type: 'oc:set-flows';
      flows: Array<{
        id: string;
        triggerSelector: string | null;
      }>;
    }
  | {
      type: 'oc:set-show-hotspots';
      show: boolean;
    }
  | {
      type: 'oc:flash-hotspots';
      durationMs: number;
    }
  | {
      type: 'oc:check-flow-selectors';
      flows: Array<{
        id: string;
        triggerSelector: string | null;
      }>;
    }
  | {
      type: 'oc:flow-measure-trigger';
      requestId: string;
      flowId: string;
      triggerSelector: string | null;
    };

export function postToIframe(
  target: Window | null | undefined,
  message: HostToIframeMessage,
): void {
  target?.postMessage(message, '*');
}

export interface BuildIframeBridgeOptions {
  initialMode?: ToolMode;
}

/**
 * Generates the runtime bridge script injected inside each sandboxed artboard iframe.
 * Handles error reporting, comment picking, inline text editing, flow trigger picking,
 * prototype navigation/hotspots, live token preview, wheel-zoom forwarding, and pin resolution.
 */
export function buildIframeBridgeScript(
  artboardId: string,
  options: BuildIframeBridgeOptions = {},
): string {
  const initialMode = options.initialMode ?? 'select';
  return `(function () {
  var artboardId = ${JSON.stringify(artboardId)};
  var mode = ${JSON.stringify(initialMode)};
  var pendingPins = [];
  var prototypeFlows = [];
  var showHotspots = false;
  var flashHotspotsTimer = null;
  var hotspotContainerEl = null;
  var hoverEl = null;
  var flowLabelEl = null;
  var activeEditEl = null;
  var activeEditCleanup = null;
  var inspectMode = false;
  var inspectSelectedEl = null;
  var ANIMATION_PAUSE_CSS = '*, *::before, *::after { animation-play-state: paused !important; animation-delay: -0.0001s !important; transition-duration: 0s !important; }';

  function post(payload) {
    try {
      window.parent.postMessage(payload, '*');
    } catch (_err) {}
  }

  window.addEventListener('error', function (event) {
    var msg = (event && event.error && event.error.message)
      ? event.error.message
      : (event && event.message ? String(event.message) : 'Runtime error');
    post({
      type: 'oc:runtime-error',
      artboardId: artboardId,
      message: msg
    });
  });

  window.addEventListener('unhandledrejection', function (event) {
    var reason = event ? event.reason : 'Unhandled promise rejection';
    var msg = reason && reason.message ? reason.message : String(reason);
    post({
      type: 'oc:runtime-error',
      artboardId: artboardId,
      message: msg
    });
  });

  function ensureHoverOverlay() {
    if (hoverEl && hoverEl.isConnected) {
      return hoverEl;
    }
    if (!document.body) {
      return null;
    }
    hoverEl = document.createElement('div');
    hoverEl.setAttribute('data-open-canvas-overlay', 'hover');
    hoverEl.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #6366f1;background:rgba(99,102,241,0.1);border-radius:4px;z-index:2147483647;display:none;';
    document.body.appendChild(hoverEl);
    return hoverEl;
  }

  function hideHover() {
    if (hoverEl) {
      hoverEl.style.display = 'none';
    }
    if (flowLabelEl) {
      flowLabelEl.style.display = 'none';
    }
  }
${buildFlowBridgeHelpers()}
${buildInspectBridgeHelpers()}

  function escapeIdent(val) {
    if (window.CSS && typeof window.CSS.escape === 'function') {
      return window.CSS.escape(val);
    }
    return String(val).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  }

  function computeSelector(el) {
    if (!(el instanceof Element)) {
      return '';
    }
    var flowAttr = el.getAttribute('data-flow');
    if (flowAttr) {
      var byFlow = '[data-flow="' + flowAttr.replace(/"/g, '\\\\"') + '"]';
      try {
        if (document.querySelectorAll(byFlow).length === 1) {
          return byFlow;
        }
      } catch (_err) {}
    }
    if (el.id) {
      var byId = '#' + escapeIdent(el.id);
      try {
        if (document.querySelectorAll(byId).length === 1) {
          return byId;
        }
      } catch (_err) {}
    }
    var testId = el.getAttribute('data-testid');
    if (testId) {
      var byTestId = '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
      try {
        if (document.querySelectorAll(byTestId).length === 1) {
          return byTestId;
        }
      } catch (_err) {}
    }
    var parts = [];
    var curr = el;
    while (curr && curr.nodeType === 1 && curr !== document.documentElement) {
      if (curr === document.body) {
        parts.unshift('body');
        break;
      }
      var tag = curr.tagName.toLowerCase();
      if (curr.id) {
        parts.unshift('#' + escapeIdent(curr.id));
        break;
      }
      var parent = curr.parentElement;
      if (parent) {
        var sameTag = [];
        for (var i = 0; i < parent.children.length; i += 1) {
          if (parent.children[i].tagName === curr.tagName) {
            sameTag.push(parent.children[i]);
          }
        }
        if (sameTag.length > 1) {
          var idx = sameTag.indexOf(curr) + 1;
          tag += ':nth-of-type(' + idx + ')';
        }
      }
      parts.unshift(tag);
      curr = parent;
    }
    return parts.join(' > ');
  }

  function computeNodePath(el) {
    var path = [];
    var curr = el;
    while (curr && curr !== document.body && curr.parentElement) {
      var parent = curr.parentElement;
      var index = -1;
      for (var i = 0; i < parent.children.length; i += 1) {
        if (parent.children[i] === curr) {
          index = i;
          break;
        }
      }
      if (index === -1) {
        return [];
      }
      path.unshift(index);
      curr = parent;
    }
    return curr === document.body ? path : [];
  }

  function getDocBox() {
    var docEl = document.documentElement;
    var w = Math.max(docEl ? docEl.scrollWidth : 0, window.innerWidth || 0, 1);
    var h = Math.max(docEl ? docEl.scrollHeight : 0, window.innerHeight || 0, 1);
    return { width: w, height: h };
  }

  function resolvePins() {
    if (!pendingPins || pendingPins.length === 0) {
      post({ type: 'oc:pin-positions', artboardId: artboardId, positions: [] });
      return;
    }
    var docBox = getDocBox();
    var positions = [];
    for (var i = 0; i < pendingPins.length; i += 1) {
      var pin = pendingPins[i];
      var resolved = null;
      var hasRegion = typeof pin.wPct === 'number' && typeof pin.hPct === 'number';
      if (hasRegion) {
        resolved = {
          id: pin.id,
          left: (pin.xPct / 100) * docBox.width - window.scrollX,
          top: (pin.yPct / 100) * docBox.height - window.scrollY,
          width: (pin.wPct / 100) * docBox.width,
          height: (pin.hPct / 100) * docBox.height,
          resolvedBy: 'fallback'
        };
      } else if (pin.selector) {
        try {
          var el = document.querySelector(pin.selector);
          if (el) {
            var rect = el.getBoundingClientRect();
            if (rect.width > 0 || rect.height > 0) {
              resolved = {
                id: pin.id,
                left: rect.left + rect.width / 2,
                top: rect.top + rect.height / 2,
                resolvedBy: 'selector'
              };
            }
          }
        } catch (_err) {}
      }
      if (!resolved) {
        resolved = {
          id: pin.id,
          left: (pin.xPct / 100) * docBox.width - window.scrollX,
          top: (pin.yPct / 100) * docBox.height - window.scrollY,
          resolvedBy: 'fallback'
        };
      }
      positions.push(resolved);
    }
    post({ type: 'oc:pin-positions', artboardId: artboardId, positions: positions });
  }

  function isIgnoredTag(el) {
    var tag = el.tagName ? el.tagName.toUpperCase() : '';
    return tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'BR' || tag === 'HR' || tag === 'IMG';
  }

  function getDirectNonEmptyTextNodes(el) {
    var out = [];
    for (var i = 0; i < el.childNodes.length; i += 1) {
      var child = el.childNodes[i];
      if (child.nodeType === 3 && (child.nodeValue || '').trim().length > 0) {
        out.push(child);
      }
    }
    return out;
  }

  function findEditableTarget(rawTarget) {
    var curr = rawTarget instanceof Element
      ? rawTarget
      : (rawTarget && rawTarget.parentElement ? rawTarget.parentElement : null);
    while (curr && curr !== document.body && curr !== document.documentElement) {
      if (curr.hasAttribute('data-open-canvas-overlay') || curr.hasAttribute('data-oc-inline-edit')) {
        return null;
      }
      var tag = curr.tagName ? curr.tagName.toUpperCase() : '';
      if (tag === 'SVG' || (curr.closest && curr.closest('svg')) || (tag === 'I' && curr.hasAttribute('data-lucide'))) {
        curr = curr.parentElement;
        continue;
      }
      if (isIgnoredTag(curr)) {
        return null;
      }
      if (curr.children.length === 0) {
        if ((curr.textContent || '').trim().length === 0) {
          return null;
        }
        return { element: curr, textNode: null };
      }
      var textNodes = getDirectNonEmptyTextNodes(curr);
      if (textNodes.length === 1) {
        return { element: curr, textNode: textNodes[0] };
      }
      return null;
    }
    return null;
  }

  function startInlineEdit(match) {
    var target = match.element;
    var textNode = match.textNode;
    if (activeEditEl) {
      if (activeEditEl === target || activeEditEl.contains(target) || target.contains(activeEditEl)) {
        return;
      }
      if (activeEditCleanup) {
        activeEditCleanup(true);
      }
    }

    hideHover();
    var selector = computeSelector(target);
    var nodePath = computeNodePath(target);
    var editHost = target;
    var rawOld = textNode ? (textNode.nodeValue || '') : (target.textContent || '');
    var leadingWsMatch = /^(\\s*)/.exec(rawOld);
    var trailingWsMatch = /(\\s*)$/.exec(rawOld);
    var leadingWs = textNode && leadingWsMatch ? leadingWsMatch[1] : '';
    var trailingWs = textNode && trailingWsMatch ? trailingWsMatch[1] : '';
    var oldText = textNode ? rawOld.trim() : rawOld;
    var spanWrapper = null;

    if (textNode && textNode.parentNode === target) {
      spanWrapper = document.createElement('span');
      spanWrapper.setAttribute('data-oc-inline-edit', 'true');
      spanWrapper.textContent = oldText;
      var frag = document.createDocumentFragment();
      if (leadingWs) {
        frag.appendChild(document.createTextNode(leadingWs));
      }
      frag.appendChild(spanWrapper);
      if (trailingWs) {
        frag.appendChild(document.createTextNode(trailingWs));
      }
      target.replaceChild(frag, textNode);
      editHost = spanWrapper;
    }

    var finished = false;
    activeEditEl = editHost;
    editHost.setAttribute('contenteditable', 'true');
    editHost.style.outline = '2px solid #6ea8ff';
    editHost.style.outlineOffset = '2px';
    editHost.focus();

    function cleanup(commit) {
      if (finished) {
        return;
      }
      finished = true;
      editHost.removeEventListener('keydown', onKeyDown, true);
      editHost.removeEventListener('blur', onBlur, true);
      editHost.removeAttribute('contenteditable');
      editHost.style.outline = '';
      editHost.style.outlineOffset = '';
      if (activeEditEl === editHost) {
        activeEditEl = null;
        activeEditCleanup = null;
      }

      if (!commit) {
        if (spanWrapper && spanWrapper.parentNode) {
          spanWrapper.parentNode.replaceChild(document.createTextNode(oldText), spanWrapper);
          target.normalize();
        } else {
          editHost.textContent = oldText;
        }
        return;
      }

      var newText = editHost.textContent || '';
      if (spanWrapper && spanWrapper.parentNode) {
        spanWrapper.parentNode.replaceChild(document.createTextNode(newText), spanWrapper);
        target.normalize();
      }
      if (newText !== oldText) {
        post({
          type: 'oc:inline-text-commit',
          artboardId: artboardId,
          selector: selector,
          nodePath: nodePath,
          oldText: oldText,
          newText: newText
        });
      }
    }

    activeEditCleanup = cleanup;

    function onKeyDown(ev) {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        cleanup(true);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        cleanup(false);
      }
    }

    function onBlur() {
      cleanup(true);
    }

    editHost.addEventListener('keydown', onKeyDown, true);
    editHost.addEventListener('blur', onBlur, true);
  }

  document.addEventListener('mousemove', function (e) {
${buildInspectBridgeMousemoveBranch()}
    if ((mode !== 'comment' && mode !== 'edit' && mode !== 'flow') || activeEditEl) {
      hideHover();
      return;
    }
    var hoverTarget = e.target;
    if (mode === 'edit') {
      var editMatch = findEditableTarget(e.target);
      if (!editMatch) {
        hideHover();
        return;
      }
      hoverTarget = editMatch.element;
    } else if (mode === 'flow') {
      var flowTarget = findFlowTriggerTarget(e.target);
      if (!flowTarget) {
        hideHover();
        return;
      }
      hoverTarget = flowTarget;
    } else if (!(hoverTarget instanceof Element) || hoverTarget === document.body || hoverTarget === document.documentElement || hoverTarget.hasAttribute('data-open-canvas-overlay')) {
      hideHover();
      return;
    }
    var overlay = ensureHoverOverlay();
    if (!overlay) {
      return;
    }
    var rect = hoverTarget.getBoundingClientRect();
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    overlay.style.width = rect.width + 'px';
    overlay.style.height = rect.height + 'px';
    overlay.style.display = 'block';
    if (mode === 'flow') {
      var labelPill = ensureFlowLabelEl();
      if (labelPill) {
        var preview = extractSuggestedLabel(hoverTarget) || hoverTarget.tagName.toLowerCase();
        labelPill.textContent = 'Click to wire: ' + preview;
        labelPill.style.left = Math.max(4, rect.left) + 'px';
        labelPill.style.top = Math.max(4, rect.top - 24) + 'px';
        labelPill.style.display = 'block';
      }
    } else if (flowLabelEl) {
      flowLabelEl.style.display = 'none';
    }
  }, true);

  document.addEventListener('mouseleave', hideHover, true);

  var regionDrag = null;
  var regionBoxEl = null;
  var suppressNextCommentClick = false;

  function ensureRegionBox() {
    if (regionBoxEl && regionBoxEl.isConnected) {
      return regionBoxEl;
    }
    if (!document.body) {
      return null;
    }
    regionBoxEl = document.createElement('div');
    regionBoxEl.setAttribute('data-open-canvas-overlay', 'region');
    regionBoxEl.style.cssText = 'position:fixed;pointer-events:none;border:1.5px solid #6ea8ff;background:rgba(110,168,255,0.12);border-radius:4px;z-index:2147483647;display:none;';
    document.body.appendChild(regionBoxEl);
    return regionBoxEl;
  }

  function isInsideIframeViewport(clientX, clientY) {
    var vw = window.innerWidth || (document.documentElement ? document.documentElement.clientWidth : 0);
    var vh = window.innerHeight || (document.documentElement ? document.documentElement.clientHeight : 0);
    return clientX >= 0 && clientY >= 0 && clientX <= vw && clientY <= vh;
  }

  document.addEventListener('pointerdown', function (e) {
    if (mode !== 'comment' || e.button !== 0) {
      return;
    }
    var target = e.target;
    if (!(target instanceof Element) || target.hasAttribute('data-open-canvas-overlay')) {
      return;
    }
    e.preventDefault();
    regionDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      target: target,
      dragging: false
    };
  }, true);

  document.addEventListener('pointermove', function (e) {
    if (!regionDrag) {
      return;
    }
    regionDrag.curX = e.clientX;
    regionDrag.curY = e.clientY;
    var dx = Math.abs(regionDrag.curX - regionDrag.startX);
    var dy = Math.abs(regionDrag.curY - regionDrag.startY);
    if (dx >= 8 && dy >= 8) {
      if (!regionDrag.dragging && document.documentElement && typeof regionDrag.pointerId === 'number') {
        try {
          document.documentElement.setPointerCapture(regionDrag.pointerId);
        } catch (_err) {}
      }
      regionDrag.dragging = true;
      hideHover();
      var box = ensureRegionBox();
      if (box) {
        var vw = window.innerWidth || (document.documentElement ? document.documentElement.clientWidth : 0);
        var vh = window.innerHeight || (document.documentElement ? document.documentElement.clientHeight : 0);
        var clampedLeft = Math.max(0, Math.min(regionDrag.startX, regionDrag.curX));
        var clampedTop = Math.max(0, Math.min(regionDrag.startY, regionDrag.curY));
        var clampedRight = Math.min(vw, Math.max(regionDrag.startX, regionDrag.curX));
        var clampedBottom = Math.min(vh, Math.max(regionDrag.startY, regionDrag.curY));
        var inside = isInsideIframeViewport(e.clientX, e.clientY);
        box.style.left = clampedLeft + 'px';
        box.style.top = clampedTop + 'px';
        box.style.width = Math.max(0, clampedRight - clampedLeft) + 'px';
        box.style.height = Math.max(0, clampedBottom - clampedTop) + 'px';
        box.style.opacity = inside ? '1' : '0.35';
        box.style.borderStyle = inside ? 'solid' : 'dashed';
        box.style.display = 'block';
      }
    } else if (regionBoxEl) {
      regionBoxEl.style.display = 'none';
    }
  }, true);

  document.addEventListener('pointerup', function (e) {
    if (!regionDrag) {
      return;
    }
    var drag = regionDrag;
    cancelRegionDrag();
    if (mode !== 'comment') {
      return;
    }
    var dx = Math.abs(e.clientX - drag.startX);
    var dy = Math.abs(e.clientY - drag.startY);
    if (dx < 8 || dy < 8) {
      return;
    }
    suppressNextCommentClick = true;
    setTimeout(function () { suppressNextCommentClick = false; }, 120);
    e.preventDefault();
    e.stopPropagation();

    // Cancel cleanly if the user dragged outside the artboard frame and released outside
    if (!isInsideIframeViewport(e.clientX, e.clientY)) {
      return;
    }

    var docBox = getDocBox();
    var leftPx = Math.max(0, Math.min(drag.startX, e.clientX) + window.scrollX);
    var topPx = Math.max(0, Math.min(drag.startY, e.clientY) + window.scrollY);
    var rightPx = Math.min(docBox.width, Math.max(drag.startX, e.clientX) + window.scrollX);
    var bottomPx = Math.min(docBox.height, Math.max(drag.startY, e.clientY) + window.scrollY);
    var xPct = Math.max(0, Math.min(99.9, (leftPx / docBox.width) * 100));
    var yPct = Math.max(0, Math.min(99.9, (topPx / docBox.height) * 100));
    var wPct = Math.max(0.1, Math.min(100 - xPct, ((rightPx - leftPx) / docBox.width) * 100));
    var hPct = Math.max(0.1, Math.min(100 - yPct, ((bottomPx - topPx) / docBox.height) * 100));
    var target = drag.target;
    var snippet = (target.textContent || target.tagName || '').replace(/\\s+/g, ' ').trim().slice(0, 80);

    post({
      type: 'oc:region-picked',
      artboardId: artboardId,
      selector: computeSelector(target),
      elementSnippet: snippet,
      xPct: xPct,
      yPct: yPct,
      wPct: wPct,
      hPct: hPct
    });
  }, true);

  function cancelRegionDrag() {
    var activeDrag = regionDrag;
    regionDrag = null;
    if (activeDrag && document.documentElement && typeof activeDrag.pointerId === 'number') {
      try {
        if (document.documentElement.hasPointerCapture(activeDrag.pointerId)) {
          document.documentElement.releasePointerCapture(activeDrag.pointerId);
        }
      } catch (_err) {}
    }
    if (regionBoxEl) {
      regionBoxEl.style.display = 'none';
      regionBoxEl.style.opacity = '1';
      regionBoxEl.style.borderStyle = 'solid';
    }
  }
  document.addEventListener('pointercancel', cancelRegionDrag, true);
  window.addEventListener('blur', cancelRegionDrag);

  document.addEventListener('click', function (e) {
${buildInspectBridgeClickBranch()}
${buildFlowBridgeClickBranch()}
    if (mode === 'edit') {
      if (activeEditEl && (e.target === activeEditEl || (e.target instanceof Node && activeEditEl.contains(e.target)))) {
        return;
      }
      var editMatch = findEditableTarget(e.target);
      if (!editMatch) {
        if (activeEditCleanup) {
          activeEditCleanup(true);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      startInlineEdit(editMatch);
      return;
    }
    if (mode !== 'comment') {
      return;
    }
    if (suppressNextCommentClick) {
      suppressNextCommentClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    var target = e.target;
    if (!(target instanceof Element) || target === document.body || target === document.documentElement || target.hasAttribute('data-open-canvas-overlay')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    var rect = target.getBoundingClientRect();
    var docBox = getDocBox();
    var xPct = ((rect.left + rect.width / 2 + window.scrollX) / docBox.width) * 100;
    var yPct = ((rect.top + rect.height / 2 + window.scrollY) / docBox.height) * 100;
    var snippet = (target.textContent || target.tagName || '').replace(/\\s+/g, ' ').trim().slice(0, 80);

    post({
      type: 'oc:element-picked',
      artboardId: artboardId,
      selector: computeSelector(target),
      elementSnippet: snippet,
      xPct: Math.max(0, Math.min(100, xPct)),
      yPct: Math.max(0, Math.min(100, yPct))
    });
  }, true);

  document.addEventListener('dblclick', function (e) {
    if (mode !== 'edit' || activeEditEl) {
      return;
    }
    var editMatch = findEditableTarget(e.target);
    if (!editMatch) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    startInlineEdit(editMatch);
  }, true);

  window.addEventListener('wheel', function (e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      post({
        type: 'oc:wheel-zoom',
        artboardId: artboardId,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        clientX: e.clientX,
        clientY: e.clientY
      });
    }
  }, { passive: false });

  window.addEventListener('gesturestart', function (e) { e.preventDefault(); }, { passive: false });
  window.addEventListener('gesturechange', function (e) { e.preventDefault(); }, { passive: false });

  function isTypingTarget(t) {
    if (!t || !(t instanceof HTMLElement)) {
      return false;
    }
    var tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  document.addEventListener('submit', function (e) {
    if (mode === 'prototype') {
      e.preventDefault();
    }
  }, true);

  window.addEventListener('keydown', function (e) {
    if (mode === 'comment' && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      post({ type: 'oc:comment-escape', artboardId: artboardId });
      return;
    }
${buildFlowBridgeKeydownBranch()}
${buildInspectBridgeKeydownBranch()}
    if (e.code === 'Space' && !isTypingTarget(e.target)) {
      post({ type: 'oc:space-key', artboardId: artboardId, pressed: true });
    }
  });
  window.addEventListener('keyup', function (e) {
    if (e.code === 'Space') {
      post({ type: 'oc:space-key', artboardId: artboardId, pressed: false });
    }
  });

  function renderCanvasSnapshot(resultType, requestId, width, height, scale, mimeType, quality) {
    try {
      var w = Math.max(1, Math.round(width || window.innerWidth || 1280));
      var h = Math.max(1, Math.round(height || window.innerHeight || 800));
      var styleBlocks = document.querySelectorAll('style');
      var cssText = '';
      for (var i = 0; i < styleBlocks.length; i += 1) {
        cssText += (styleBlocks[i].textContent || '') + '\\n';
      }
      var cloned = document.body.cloneNode(true);
      var unwanted = cloned.querySelectorAll('script, [data-open-canvas-overlay]');
      for (var j = 0; j < unwanted.length; j += 1) {
        if (unwanted[j].parentNode) {
          unwanted[j].parentNode.removeChild(unwanted[j]);
        }
      }
      var serializer = new XMLSerializer();
      var bodyChildrenXml = '';
      for (var k = 0; k < cloned.childNodes.length; k += 1) {
        bodyChildrenXml += serializer.serializeToString(cloned.childNodes[k]);
      }
      var bodyClass = (document.body.getAttribute('class') || '').replace(/"/g, '&quot;');
      var bodyStyle = (document.body.getAttribute('style') || '').replace(/"/g, '&quot;');
      var safeCss = cssText.replace(/]]>/g, ']]]]><![CDATA[>');
      var svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
        '<foreignObject width="100%" height="100%">' +
        '<div xmlns="http://www.w3.org/1999/xhtml" class="' + bodyClass + '" style="width:' + w + 'px;min-height:' + h + 'px;background:#ffffff;' + bodyStyle + '">' +
        '<style><![CDATA[' + safeCss + ']]></style>' +
        bodyChildrenXml +
        '</div></foreignObject></svg>';

      var img = new Image();
      img.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(w * scale);
          canvas.height = Math.round(h * scale);
          var ctx = canvas.getContext('2d');
          if (!ctx) {
            post({ type: resultType, artboardId: artboardId, requestId: requestId, error: 'Canvas context unavailable' });
            return;
          }
          ctx.scale(scale, scale);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          var dataUrl = quality !== undefined ? canvas.toDataURL(mimeType, quality) : canvas.toDataURL(mimeType);
          post({ type: resultType, artboardId: artboardId, requestId: requestId, dataUrl: dataUrl });
        } catch (err) {
          post({ type: resultType, artboardId: artboardId, requestId: requestId, error: err && err.message ? err.message : 'Snapshot failed' });
        }
      };
      img.onerror = function () {
        post({ type: resultType, artboardId: artboardId, requestId: requestId, error: 'Failed to rasterize SVG snapshot' });
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgMarkup);
    } catch (err) {
      post({ type: resultType, artboardId: artboardId, requestId: requestId, error: err && err.message ? err.message : 'Snapshot failed' });
    }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) {
      return;
    }
    var msg = event.data;
    if (!msg || typeof msg !== 'object') {
      return;
    }
    if (msg.type === 'oc:set-mode' && typeof msg.mode === 'string') {
      mode = msg.mode;
      if (document.documentElement) {
        document.documentElement.style.cursor =
          mode === 'comment'
            ? "url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2224%22 viewBox=%220 0 24 24%22%3E%3Cpath d=%22M7 16h9a4 4 0 0 0 .5-7.97A5 5 0 0 0 6.8 6.8 3.5 3.5 0 0 0 7 16Z%22 fill=%22%230ea5e9%22 stroke=%22%23ffffff%22 stroke-width=%221.5%22/%3E%3Ccircle cx=%226%22 cy=%2219.5%22 r=%221.5%22 fill=%22%230ea5e9%22 stroke=%22%23ffffff%22 stroke-width=%221%22/%3E%3C/svg%3E') 6 20, crosshair"
            : '';
      }
      if (mode !== 'edit' && activeEditCleanup) {
        activeEditCleanup(true);
      }
      if (mode !== 'comment' && mode !== 'edit' && mode !== 'flow') {
        hideHover();
      }
      if (mode !== 'prototype') {
        clearHotspots();
      }
    } ${buildFlowBridgeMessageBranch()} ${buildInspectBridgeMessageBranch()} else if (msg.type === 'oc:set-animations') {
      var animStyle = document.querySelector('style[data-open-canvas-layer="animation-control"]');
      if (animStyle) {
        animStyle.textContent = msg.playing ? '' : ANIMATION_PAUSE_CSS;
      }
      if (typeof window.__ocSetAnimationsPaused === 'function') {
        window.__ocSetAnimationsPaused(!msg.playing);
      }
    } else if (msg.type === 'oc:preview-tokens') {
      var layerName = msg.layer === 'artboard' ? 'artboard-tokens' : 'board-tokens';
      var styleEl = document.querySelector('style[data-open-canvas-layer="' + layerName + '"]');
      if (styleEl) {
        styleEl.textContent = typeof msg.css === 'string' ? msg.css : '';
      }
    } else if (msg.type === 'oc:preview-tweaks') {
      if (typeof msg.css === 'string') {
        var tweakLayerName = msg.layer === 'board' ? 'board-tokens' : 'artboard-tokens';
        var tweakStyleEl = document.querySelector('style[data-open-canvas-layer="' + tweakLayerName + '"]');
        if (tweakStyleEl) {
          tweakStyleEl.textContent = msg.css;
        }
      }
      if (msg.dataAttrs && typeof msg.dataAttrs === 'object' && document.documentElement) {
        var attrKeys = Object.keys(msg.dataAttrs);
        for (var aIdx = 0; aIdx < attrKeys.length; aIdx += 1) {
          var attrName = attrKeys[aIdx];
          if (attrName.indexOf('data-') !== 0 || attrName.indexOf('data-open-canvas-') === 0) {
            continue;
          }
          var attrVal = msg.dataAttrs[attrName];
          if (attrVal === null || attrVal === undefined) {
            document.documentElement.removeAttribute(attrName);
          } else {
            document.documentElement.setAttribute(attrName, String(attrVal));
          }
        }
      }
    } else if (msg.type === 'oc:resolve-pins') {
      pendingPins = Array.isArray(msg.pins) ? msg.pins : [];
      resolvePins();
    } else if (msg.type === 'oc:export-png' && typeof msg.requestId === 'string') {
      renderCanvasSnapshot('oc:export-png-result', msg.requestId, msg.width, msg.height, 2, 'image/png');
    }
  });

  function handleViewportChange() {
    resolvePins();
    if (mode === 'prototype' && showHotspots) {
      renderHotspots(true);
    }
  }

  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('scroll', handleViewportChange);

  function notifyReady() {
    post({
      type: 'oc:ready',
      artboardId: artboardId
    });
    resolvePins();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', notifyReady);
  } else {
    notifyReady();
  }
})();`;
}
