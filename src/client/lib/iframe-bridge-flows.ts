/**
 * Flow wiring & Prototype Mode script fragments composed into `buildIframeBridgeScript`.
 */

export function buildFlowBridgeHelpers(): string {
  return `
  function ensureFlowLabelEl() {
    if (flowLabelEl && flowLabelEl.isConnected) {
      return flowLabelEl;
    }
    if (!document.body) {
      return null;
    }
    flowLabelEl = document.createElement('div');
    flowLabelEl.setAttribute('data-open-canvas-overlay', 'flow-label');
    flowLabelEl.style.cssText = 'position:fixed;pointer-events:none;background:#18181c;color:#ededf0;border:1px solid rgba(110,168,255,0.6);font:500 11px/1.2 system-ui,sans-serif;padding:3px 7px;border-radius:6px;z-index:2147483647;display:none;max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 12px rgba(0,0,0,0.35);';
    document.body.appendChild(flowLabelEl);
    return flowLabelEl;
  }

  function clearHotspots() {
    if (hotspotContainerEl && hotspotContainerEl.parentNode) {
      hotspotContainerEl.parentNode.removeChild(hotspotContainerEl);
    }
    hotspotContainerEl = null;
  }

  function renderHotspots(visible) {
    clearHotspots();
    if (!visible || mode !== 'prototype' || !document.body || !prototypeFlows.length) {
      return;
    }
    var container = document.createElement('div');
    container.setAttribute('data-open-canvas-overlay', 'hotspots');
    container.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    for (var i = 0; i < prototypeFlows.length; i += 1) {
      var f = prototypeFlows[i];
      if (!f || !f.triggerSelector) {
        continue;
      }
      try {
        var el = document.querySelector(f.triggerSelector);
        if (!el) {
          continue;
        }
        var rect = el.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) {
          continue;
        }
        var box = document.createElement('div');
        box.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #6ea8ff;background:rgba(110,168,255,0.18);border-radius:6px;box-shadow:0 0 0 2px rgba(110,168,255,0.2);left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;';
        container.appendChild(box);
      } catch (_err) {}
    }
    document.body.appendChild(container);
    hotspotContainerEl = container;
  }

  function flashHotspots(durationMs) {
    if (flashHotspotsTimer) {
      clearTimeout(flashHotspotsTimer);
      flashHotspotsTimer = null;
    }
    renderHotspots(true);
    flashHotspotsTimer = setTimeout(function () {
      flashHotspotsTimer = null;
      renderHotspots(showHotspots);
    }, typeof durationMs === 'number' && durationMs > 0 ? durationMs : 600);
  }

  function checkFlowSelectors(flows) {
    var statusByFlowId = {};
    if (Array.isArray(flows)) {
      for (var i = 0; i < flows.length; i += 1) {
        var f = flows[i];
        if (!f || typeof f.id !== 'string') {
          continue;
        }
        if (!f.triggerSelector) {
          statusByFlowId[f.id] = true;
          continue;
        }
        var matched = false;
        try {
          matched = Boolean(document.querySelector(f.triggerSelector));
        } catch (_err) {
          matched = false;
        }
        statusByFlowId[f.id] = matched;
      }
    }
    post({
      type: 'oc:flow-selector-status',
      artboardId: artboardId,
      statusByFlowId: statusByFlowId
    });
  }

  function findFlowTriggerTarget(rawTarget) {
    var el = rawTarget instanceof Element
      ? rawTarget
      : (rawTarget && rawTarget.parentElement ? rawTarget.parentElement : null);
    if (!el || el === document.body || el === document.documentElement || el.hasAttribute('data-open-canvas-overlay')) {
      return null;
    }
    if (el.closest) {
      var snapped = el.closest('[data-flow], button, a, [role="button"], input[type="button"], input[type="submit"]');
      if (snapped && snapped !== document.body && snapped !== document.documentElement && !snapped.hasAttribute('data-open-canvas-overlay')) {
        return snapped;
      }
    }
    return null;
  }

  function extractSuggestedLabel(el) {
    var raw = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-flow') || el.tagName || '').replace(/\\s+/g, ' ').trim();
    return raw.slice(0, 60);
  }`;
}

export function buildFlowBridgeClickBranch(): string {
  return `
    if (mode === 'prototype') {
      var protoTarget = e.target instanceof Element
        ? e.target
        : (e.target && e.target.parentElement ? e.target.parentElement : null);
      if (protoTarget && !protoTarget.hasAttribute('data-open-canvas-overlay')) {
        var matchedFlow = null;
        for (var fi = 0; fi < prototypeFlows.length; fi += 1) {
          var pf = prototypeFlows[fi];
          if (!pf || !pf.triggerSelector) {
            continue;
          }
          try {
            if ((protoTarget.matches && protoTarget.matches(pf.triggerSelector)) || (protoTarget.closest && protoTarget.closest(pf.triggerSelector))) {
              matchedFlow = pf;
              break;
            }
          } catch (_err) {}
        }
        if (matchedFlow) {
          e.preventDefault();
          e.stopPropagation();
          post({
            type: 'oc:flow-navigate',
            artboardId: artboardId,
            flowId: matchedFlow.id
          });
          return;
        }
        if (protoTarget.closest && protoTarget.closest('a[href]')) {
          e.preventDefault();
        }
        post({
          type: 'oc:flow-dead-click',
          artboardId: artboardId
        });
      }
      return;
    }
    if (mode === 'flow') {
      var flowTarget = findFlowTriggerTarget(e.target);
      if (!flowTarget) {
        e.preventDefault();
        e.stopPropagation();
        post({
          type: 'oc:flow-non-interactive-click',
          artboardId: artboardId
        });
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      var suggested = extractSuggestedLabel(flowTarget);
      var flowRect = flowTarget.getBoundingClientRect();
      post({
        type: 'oc:flow-trigger-picked',
        artboardId: artboardId,
        selector: computeSelector(flowTarget),
        elementSnippet: suggested.slice(0, 80),
        suggestedLabel: suggested,
        clientX: flowRect.left + flowRect.width / 2,
        clientY: flowRect.top + flowRect.height / 2
      });
      return;
    }`;
}

export function buildFlowBridgeKeydownBranch(): string {
  return `
    if (mode === 'flow' && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      post({ type: 'oc:flow-escape', artboardId: artboardId });
      return;
    }
    if (mode === 'prototype' && !isTypingTarget(e.target)) {
      var shortcut = null;
      if (e.key === 'Escape') {
        shortcut = 'escape';
      } else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
        shortcut = 'back';
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
        shortcut = 'restart';
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
        shortcut = 'hotspots';
      }
      if (shortcut) {
        e.preventDefault();
        post({ type: 'oc:prototype-shortcut', artboardId: artboardId, shortcut: shortcut });
        return;
      }
    }`;
}

export function buildFlowBridgeMessageBranch(): string {
  return `else if (msg.type === 'oc:set-flows') {
      prototypeFlows = Array.isArray(msg.flows) ? msg.flows : [];
      if (mode === 'prototype' && showHotspots) {
        renderHotspots(true);
      }
    } else if (msg.type === 'oc:set-show-hotspots') {
      showHotspots = Boolean(msg.show);
      renderHotspots(showHotspots);
    } else if (msg.type === 'oc:flash-hotspots') {
      flashHotspots(msg.durationMs);
    } else if (msg.type === 'oc:check-flow-selectors') {
      checkFlowSelectors(msg.flows);
    }`;
}
