/**
 * Dev Inspect & Asset Inventory script fragments composed into `buildIframeBridgeScript`.
 */

export interface InspectedElementRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface InspectedElementPayload {
  selector: string;
  tagName: string;
  textSnippet: string;
  rect: InspectedElementRect;
  styles: {
    fontFamily: string;
    fontSize: string;
    fontWeight: string;
    lineHeight: string;
    letterSpacing: string;
    color: string;
    backgroundColor: string;
    padding: string;
    borderRadius: string;
  };
}

export interface InspectedAssetEntry {
  kind: 'svg' | 'img';
  id: string;
  label: string;
  width: number;
  height: number;
  markup?: string;
  src?: string;
}

export function buildInspectBridgeHelpers(): string {
  return `
  function clearInspectSelected() {
    if (inspectSelectedEl && inspectSelectedEl.parentNode) {
      inspectSelectedEl.parentNode.removeChild(inspectSelectedEl);
    }
    inspectSelectedEl = null;
  }

  function showInspectSelectedRect(rect) {
    if (!document.body || !rect) {
      return;
    }
    if (!inspectSelectedEl || !inspectSelectedEl.isConnected) {
      inspectSelectedEl = document.createElement('div');
      inspectSelectedEl.setAttribute('data-open-canvas-overlay', 'inspect-selected');
      inspectSelectedEl.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #0ea5e9;background:rgba(14,165,233,0.08);border-radius:4px;z-index:2147483647;';
      document.body.appendChild(inspectSelectedEl);
    }
    inspectSelectedEl.style.left = rect.left + 'px';
    inspectSelectedEl.style.top = rect.top + 'px';
    inspectSelectedEl.style.width = rect.width + 'px';
    inspectSelectedEl.style.height = rect.height + 'px';
    inspectSelectedEl.style.display = 'block';
  }

  function buildInspectedElementPayload(el) {
    var rect = el.getBoundingClientRect();
    var cs = window.getComputedStyle(el);
    var snippet = (el.textContent || el.tagName || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    return {
      selector: computeSelector(el),
      tagName: el.tagName ? el.tagName.toLowerCase() : 'div',
      textSnippet: snippet,
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      styles: {
        fontFamily: cs.fontFamily || '',
        fontSize: cs.fontSize || '',
        fontWeight: cs.fontWeight || '',
        lineHeight: cs.lineHeight || '',
        letterSpacing: cs.letterSpacing || '',
        color: cs.color || '',
        backgroundColor: cs.backgroundColor || '',
        padding: cs.padding || '',
        borderRadius: cs.borderRadius || ''
      }
    };
  }

  function collectInspectAssets(requestId) {
    var assets = [];
    var nodes = document.querySelectorAll('svg, img');
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (!node || (node.closest && node.closest('[data-open-canvas-overlay]'))) {
        continue;
      }
      var rect = node.getBoundingClientRect();
      var tag = node.tagName ? node.tagName.toLowerCase() : '';
      if (tag === 'svg') {
        var label = node.getAttribute('aria-label') || node.getAttribute('id') || 'Inline SVG #' + (assets.length + 1);
        assets.push({
          kind: 'svg',
          id: 'svg-' + i,
          label: label,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          markup: node.outerHTML
        });
      } else if (tag === 'img') {
        var src = node.getAttribute('src') || '';
        var alt = node.getAttribute('alt') || '';
        assets.push({
          kind: 'img',
          id: 'img-' + i,
          label: alt || src.split('/').pop() || 'Image #' + (assets.length + 1),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          src: src
        });
      }
    }
    post({
      type: 'oc:inspect-assets-list',
      artboardId: artboardId,
      requestId: requestId || undefined,
      assets: assets
    });
  }`;
}

export function buildInspectBridgeMousemoveBranch(): string {
  return `
    if (inspectMode) {
      var inspectHover = e.target;
      if (!(inspectHover instanceof Element) || inspectHover === document.body || inspectHover === document.documentElement || inspectHover.hasAttribute('data-open-canvas-overlay')) {
        hideHover();
        return;
      }
      var inspectOverlay = ensureHoverOverlay();
      if (!inspectOverlay) {
        return;
      }
      var inspectRect = inspectHover.getBoundingClientRect();
      inspectOverlay.style.left = inspectRect.left + 'px';
      inspectOverlay.style.top = inspectRect.top + 'px';
      inspectOverlay.style.width = inspectRect.width + 'px';
      inspectOverlay.style.height = inspectRect.height + 'px';
      inspectOverlay.style.display = 'block';
      return;
    }`;
}

export function buildInspectBridgeClickBranch(): string {
  return `
    if (inspectMode) {
      var inspectTarget = e.target instanceof Element
        ? e.target
        : (e.target && e.target.parentElement ? e.target.parentElement : null);
      e.preventDefault();
      e.stopPropagation();
      if (!inspectTarget || inspectTarget === document.body || inspectTarget === document.documentElement || inspectTarget.hasAttribute('data-open-canvas-overlay')) {
        clearInspectSelected();
        post({
          type: 'oc:inspect-element-picked',
          artboardId: artboardId,
          element: null
        });
        return;
      }
      var pickedRect = inspectTarget.getBoundingClientRect();
      showInspectSelectedRect(pickedRect);
      post({
        type: 'oc:inspect-element-picked',
        artboardId: artboardId,
        element: buildInspectedElementPayload(inspectTarget)
      });
      return;
    }`;
}

export function buildInspectBridgeKeydownBranch(): string {
  return `
    if (inspectMode && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      clearInspectSelected();
      hideHover();
      post({ type: 'oc:inspect-escape', artboardId: artboardId });
      return;
    }`;
}

export function buildInspectBridgeMessageBranch(): string {
  return `else if (msg.type === 'oc:inspect-mode') {
      inspectMode = Boolean(msg.enabled);
      if (document.documentElement) {
        document.documentElement.style.cursor = inspectMode ? 'crosshair' : '';
      }
      if (!inspectMode) {
        clearInspectSelected();
        hideHover();
      }
    } else if (msg.type === 'oc:inspect-collect-assets') {
      collectInspectAssets(typeof msg.requestId === 'string' ? msg.requestId : '');
    }`;
}
