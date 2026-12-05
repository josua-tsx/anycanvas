export type ToolMode = 'select' | 'comment' | 'edit';

export interface ResolvedPinPosition {
  id: string;
  left: number;
  top: number;
  resolvedBy: 'selector' | 'fallback';
}

export type IframeBridgeEvent =
  | {
      type: 'oc:ready';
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
    };

/**
 * Generates the runtime bridge script injected inside each sandboxed artboard iframe.
 * Handles error reporting, comment picking, inline text editing, live token preview,
 * and pin position resolution.
 */
export function buildIframeBridgeScript(artboardId: string): string {
  return `(function () {
  var artboardId = ${JSON.stringify(artboardId)};
  var mode = 'select';
  var pendingPins = [];
  var hoverEl = null;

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
  }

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
      if (pin.selector) {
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

  document.addEventListener('mousemove', function (e) {
    if (mode === 'select') {
      hideHover();
      return;
    }
    var target = e.target;
    if (!(target instanceof Element) || target === document.body || target === document.documentElement || target.hasAttribute('data-open-canvas-overlay')) {
      hideHover();
      return;
    }
    if (mode === 'edit' && target.children.length > 0) {
      hideHover();
      return;
    }
    var overlay = ensureHoverOverlay();
    if (!overlay) {
      return;
    }
    var rect = target.getBoundingClientRect();
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    overlay.style.width = rect.width + 'px';
    overlay.style.height = rect.height + 'px';
    overlay.style.display = 'block';
  }, true);

  document.addEventListener('mouseleave', hideHover, true);

  document.addEventListener('click', function (e) {
    if (mode !== 'comment') {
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
    if (mode !== 'edit') {
      return;
    }
    var target = e.target;
    if (!(target instanceof Element) || target === document.body || target === document.documentElement || target.hasAttribute('data-open-canvas-overlay')) {
      return;
    }
    if (target.children.length > 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    hideHover();

    var oldText = target.textContent || '';
    var selector = computeSelector(target);
    var nodePath = computeNodePath(target);
    var finished = false;

    target.setAttribute('contenteditable', 'true');
    target.focus();

    function cleanup(commit) {
      if (finished) {
        return;
      }
      finished = true;
      target.removeEventListener('keydown', onKeyDown, true);
      target.removeEventListener('blur', onBlur, true);
      target.removeAttribute('contenteditable');

      if (!commit) {
        target.textContent = oldText;
        return;
      }
      var newText = target.textContent || '';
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

    target.addEventListener('keydown', onKeyDown, true);
    target.addEventListener('blur', onBlur, true);
  }, true);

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
      if (mode === 'select') {
        hideHover();
      }
    } else if (msg.type === 'oc:preview-tokens') {
      var layerName = msg.layer === 'artboard' ? 'artboard-tokens' : 'board-tokens';
      var styleEl = document.querySelector('style[data-open-canvas-layer="' + layerName + '"]');
      if (styleEl) {
        styleEl.textContent = typeof msg.css === 'string' ? msg.css : '';
      }
    } else if (msg.type === 'oc:resolve-pins') {
      pendingPins = Array.isArray(msg.pins) ? msg.pins : [];
      resolvePins();
    }
  });

  window.addEventListener('resize', resolvePins);
  window.addEventListener('scroll', resolvePins);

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
