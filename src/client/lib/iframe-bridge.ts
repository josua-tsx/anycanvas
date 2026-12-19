import { ROOT_VAR_BLOCK_SOURCE } from '../../shared/html-runtime.js';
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
import {
  buildPatchBridgeHelpers,
  buildPatchBridgeMessageBranch,
  type PatchAppliedEvent,
  type PatchDocumentMessage,
  type PatchStyleLayerName,
  type PatchStyleTag,
} from './iframe-bridge-patch.js';

export type {
  InspectedAssetEntry,
  InspectedElementPayload,
  InspectedElementRect,
  PatchAppliedEvent,
  PatchDocumentMessage,
  PatchStyleLayerName,
  PatchStyleTag,
};

export type ToolMode =
  | 'select'
  | 'hand'
  | 'artboard'
  | 'comment'
  | 'edit'
  | 'interact'
  | 'flow'
  | 'prototype';

export const COMMENT_CURSOR =
  "url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2224%22 viewBox=%220 0 24 24%22%3E%3Cpath d=%22M7 16h9a4 4 0 0 0 .5-7.97A5 5 0 0 0 6.8 6.8 3.5 3.5 0 0 0 7 16Z%22 fill=%22%230ea5e9%22 stroke=%22%23ffffff%22 stroke-width=%221.5%22/%3E%3Ccircle cx=%226%22 cy=%2219.5%22 r=%221.5%22 fill=%22%230ea5e9%22 stroke=%22%23ffffff%22 stroke-width=%221%22/%3E%3C/svg%3E') 6 20, crosshair";

export function syncCommentToolCursor(active: boolean): void {
  document.body.classList.toggle('oc-comment-tool', active);
}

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
      type: 'oc:content-height';
      artboardId: string;
      scrollHeight: number;
      viewportHeight: number;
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
    }
  | PatchAppliedEvent;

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
    }
  | PatchDocumentMessage;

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
const BRIDGE_TEMPLATE_CACHE = new Map<ToolMode, readonly [string, string]>();
const BRIDGE_ARTBOARD_ID_PREFIX = '(function () {\nvar artboardId = ';

function compactBridgeScript(raw: string): string {
  const lines = raw.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    out.push(trimmed);
  }
  return out.join('\n');
}

function serializeJsStringLiteral(value: string): string {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

function getBridgeTemplateParts(initialMode: ToolMode): readonly [string, string] {
  const cached = BRIDGE_TEMPLATE_CACHE.get(initialMode);
  if (cached) {
    return cached;
  }
  const suffix = compactBridgeScript(`;
  var mode = ${JSON.stringify(initialMode)};
  var OC_ROOT_VAR_BLOCK_RE = new RegExp(${JSON.stringify(ROOT_VAR_BLOCK_SOURCE)}, 'g');
  function ocLayerBoardCss(css) {
    if (!css || !css.trim()) return css;
    var roots = css.match(OC_ROOT_VAR_BLOCK_RE) || [];
    return '@layer oc-board {\\n' + css + '\\n}\\n' + roots.join('\\n');
  }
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
  var COMMENT_CURSOR = ${JSON.stringify(COMMENT_CURSOR)};

  function applyModeCursor() {
    if (!document.documentElement) {
      return;
    }
    document.documentElement.style.cursor = mode === 'comment' ? COMMENT_CURSOR : '';
  }
  applyModeCursor();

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
    hoverEl.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #0ea5e9;background:transparent;border-radius:4px;z-index:2147483647;display:none;';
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
${buildPatchBridgeHelpers()}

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

  var selectedTarget = null;
  var selectedBoxEl = null;

  function ensureSelectedBox() {
    if (selectedBoxEl && selectedBoxEl.isConnected) {
      return selectedBoxEl;
    }
    if (!document.body) {
      return null;
    }
    selectedBoxEl = document.createElement('div');
    selectedBoxEl.setAttribute('data-open-canvas-overlay', 'selected');
    selectedBoxEl.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #0369a1;background:transparent;border-radius:4px;z-index:2147483647;display:none;';
    document.body.appendChild(selectedBoxEl);
    return selectedBoxEl;
  }

  function positionOverlayOn(el, overlay) {
    if (!el || !overlay) {
      return;
    }
    var rect = el.getBoundingClientRect();
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    overlay.style.width = rect.width + 'px';
    overlay.style.height = rect.height + 'px';
    overlay.style.display = 'block';
  }

  function showSelectedOn(el) {
    selectedTarget = el;
    positionOverlayOn(el, ensureSelectedBox());
  }

  function hideSelected() {
    selectedTarget = null;
    if (selectedBoxEl) {
      selectedBoxEl.style.display = 'none';
    }
  }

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
    var target = e.target;
    if (!(target instanceof Element) || target === document.body || target === document.documentElement || target.hasAttribute('data-open-canvas-overlay')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    showSelectedOn(target);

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
      hideSelected();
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
      applyModeCursor();
      if (mode !== 'edit' && activeEditCleanup) {
        activeEditCleanup(true);
      }
      if (mode !== 'comment' && mode !== 'edit' && mode !== 'flow') {
        hideHover();
      }
      if (mode !== 'comment') {
        hideSelected();
      }
      if (mode !== 'prototype') {
        clearHotspots();
      }
    } ${buildFlowBridgeMessageBranch()} ${buildInspectBridgeMessageBranch()} ${buildPatchBridgeMessageBranch()} else if (msg.type === 'oc:set-animations') {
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
        var previewCss = typeof msg.css === 'string' ? msg.css : '';
        styleEl.textContent = layerName === 'board-tokens' ? ocLayerBoardCss(previewCss) : previewCss;
      }
    } else if (msg.type === 'oc:preview-tweaks') {
      if (typeof msg.css === 'string') {
        var tweakLayerName = msg.layer === 'board' ? 'board-tokens' : 'artboard-tokens';
        var tweakStyleEl = document.querySelector('style[data-open-canvas-layer="' + tweakLayerName + '"]');
        if (tweakStyleEl) {
          tweakStyleEl.textContent = tweakLayerName === 'board-tokens' ? ocLayerBoardCss(msg.css) : msg.css;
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

  var lastReportedSig = '';
  var heightDebounceTimer = 0;

  function isSkippedHeightTag(tag) {
    return (
      tag === 'script' ||
      tag === 'style' ||
      tag === 'meta' ||
      tag === 'link' ||
      tag === 'title' ||
      tag === 'template' ||
      tag === 'noscript' ||
      tag === 'defs' ||
      tag === 'clippath' ||
      tag === 'mask'
    );
  }

  function hasVisibleBoxDecoration(style) {
    if (!style) return false;
    var bg = style.backgroundColor;
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
      return true;
    }
    if (style.backgroundImage && style.backgroundImage !== 'none') {
      return true;
    }
    return (
      parseFloat(style.borderTopWidth || '0') > 0 ||
      parseFloat(style.borderBottomWidth || '0') > 0 ||
      parseFloat(style.borderLeftWidth || '0') > 0 ||
      parseFloat(style.borderRightWidth || '0') > 0
    );
  }

  function hasDirectText(el) {
    for (var i = 0; i < el.childNodes.length; i += 1) {
      var child = el.childNodes[i];
      if (child && child.nodeType === 3 && child.nodeValue && child.nodeValue.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function isDecorativeLayer(el, style, tag) {
    if (el.getAttribute('aria-hidden') === 'true') {
      return true;
    }
    if (
      style.position === 'absolute' &&
      style.pointerEvents === 'none' &&
      !hasDirectText(el) &&
      tag !== 'img'
    ) {
      return true;
    }
    return false;
  }

  function measureContentHeight(viewH) {
    var docEl = document.documentElement;
    var body = document.body;
    if (!body || viewH <= 0) {
      return 0;
    }
    var docStyle = docEl ? window.getComputedStyle(docEl) : null;
    var bodyStyle = window.getComputedStyle(body);
    var docOverflowHidden =
      docStyle && (docStyle.overflowY === 'hidden' || docStyle.overflowY === 'clip');
    var bodyOverflowHidden =
      bodyStyle && (bodyStyle.overflowY === 'hidden' || bodyStyle.overflowY === 'clip');
    if (docOverflowHidden || bodyOverflowHidden) {
      return viewH;
    }

    var scrollY = window.scrollY || window.pageYOffset || 0;
    var maxBottom = 0;
    var stack = [];
    for (var c = body.children.length - 1; c >= 0; c -= 1) {
      stack.push({ el: body.children[c], clipBottom: Infinity });
    }

    var visited = 0;
    var MAX_NODES = 1500;
    while (stack.length > 0 && visited < MAX_NODES) {
      var item = stack.pop();
      var el = item.el;
      if (!el || el.nodeType !== 1) continue;
      visited += 1;

      var tag = (el.tagName || '').toLowerCase();
      if (isSkippedHeightTag(tag)) continue;
      if (el.hasAttribute('data-open-canvas-overlay')) continue;

      var style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (style.position === 'fixed') continue;
      if (parseFloat(style.opacity || '1') === 0) continue;
      if (isDecorativeLayer(el, style, tag)) continue;

      var rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) continue;
      var elBottom = rect.bottom + scrollY;
      var clampedBottom = Math.min(elBottom, item.clipBottom);

      var oy = style.overflowY;
      var clipsChildren = oy === 'hidden' || oy === 'clip' || oy === 'scroll' || oy === 'auto';
      var nextClipBottom = clipsChildren ? clampedBottom : item.clipBottom;

      var hasChildren = el.children && el.children.length > 0;
      var isMediaLeaf =
        tag === 'img' ||
        tag === 'svg' ||
        tag === 'canvas' ||
        tag === 'video' ||
        tag === 'iframe' ||
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        tag === 'button';

      var padBottom = parseFloat(style.paddingBottom || '0') || 0;
      var borderBottom = parseFloat(style.borderBottomWidth || '0') || 0;
      var contentBoxBottom = clampedBottom - padBottom - borderBottom;
      var isViewportPaddingOverhang =
        hasChildren && !isMediaLeaf && !clipsChildren && contentBoxBottom <= viewH + 2;

      if (
        !hasChildren ||
        isMediaLeaf ||
        hasDirectText(el) ||
        (hasVisibleBoxDecoration(style) && !isViewportPaddingOverhang)
      ) {
        if (clampedBottom > maxBottom) {
          maxBottom = clampedBottom;
        }
      }

      if (clipsChildren || isMediaLeaf) {
        continue;
      }
      for (var k = el.children.length - 1; k >= 0; k -= 1) {
        stack.push({ el: el.children[k], clipBottom: nextClipBottom });
      }
    }

    if (maxBottom <= 0) {
      return 0;
    }
    return Math.ceil(maxBottom);
  }

  function reportContentHeight() {
    var viewH = window.innerHeight || 0;
    var scrollH = measureContentHeight(viewH);
    if (scrollH <= 0 || viewH <= 0) {
      return;
    }
    var rounded = Math.ceil(scrollH);
    var sig = rounded + ':' + viewH;
    if (sig === lastReportedSig) {
      return;
    }
    lastReportedSig = sig;
    post({
      type: 'oc:content-height',
      artboardId: artboardId,
      scrollHeight: rounded,
      viewportHeight: viewH
    });
  }

  function scheduleContentHeightReport(delayMs) {
    if (heightDebounceTimer) {
      window.clearTimeout(heightDebounceTimer);
    }
    heightDebounceTimer = window.setTimeout(function () {
      heightDebounceTimer = 0;
      window.requestAnimationFrame(reportContentHeight);
    }, delayMs);
  }

  function handleViewportChange() {
    resolvePins();
    if (selectedTarget && selectedTarget.isConnected) {
      positionOverlayOn(selectedTarget, ensureSelectedBox());
    } else {
      hideSelected();
    }
    if (mode === 'prototype' && showHotspots) {
      renderHotspots(true);
    }
  }

  window.addEventListener('resize', function () {
    handleViewportChange();
    scheduleContentHeightReport(120);
  });
  window.addEventListener('scroll', handleViewportChange);

  function notifyReady() {
    post({
      type: 'oc:ready',
      artboardId: artboardId
    });
    resolvePins();
    scheduleContentHeightReport(60);
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function () {
        scheduleContentHeightReport(40);
      });
    }
  }

  window.addEventListener('load', function () {
    scheduleContentHeightReport(40);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', notifyReady);
  } else {
    notifyReady();
  }
})();`);
  const parts: readonly [string, string] = [BRIDGE_ARTBOARD_ID_PREFIX, suffix];
  BRIDGE_TEMPLATE_CACHE.set(initialMode, parts);
  return parts;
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
  const [prefix, suffix] = getBridgeTemplateParts(initialMode);
  return prefix + serializeJsStringLiteral(artboardId) + suffix;
}
