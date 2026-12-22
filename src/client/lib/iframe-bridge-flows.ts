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
    flowLabelEl.style.cssText = 'position:fixed;pointer-events:none;background:#0369a1;color:#ffffff;border:1px solid rgba(56,189,248,0.8);font:600 11px/1.2 system-ui,sans-serif;padding:4px 9px;border-radius:9999px;z-index:2147483647;display:none;max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 6px 16px rgba(3,105,161,0.35);';
    document.body.appendChild(flowLabelEl);
    return flowLabelEl;
  }

  function ensureHotspotLabelEl() {
    if (hotspotLabelEl && hotspotLabelEl.isConnected) {
      return hotspotLabelEl;
    }
    if (!document.body) {
      return null;
    }
    hotspotLabelEl = document.createElement('div');
    hotspotLabelEl.setAttribute('data-open-canvas-overlay', 'hotspot-label');
    hotspotLabelEl.style.cssText = 'position:fixed;pointer-events:none;background:#0369a1;color:#ffffff;border:1px solid rgba(56,189,248,0.85);font:600 11px/1.2 system-ui,sans-serif;padding:4px 9px;border-radius:6px;z-index:2147483647;display:none;max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 6px 16px rgba(15,23,42,0.35);';
    document.body.appendChild(hotspotLabelEl);
    return hotspotLabelEl;
  }

  function hideHotspotLabel() {
    if (hotspotLabelEl) {
      hotspotLabelEl.style.display = 'none';
      hotspotLabelEl.removeAttribute('data-flow-id');
    }
    if (hotspotContainerEl) {
      var boxes = hotspotContainerEl.querySelectorAll('[data-open-canvas-hotspot-id]');
      for (var i = 0; i < boxes.length; i += 1) {
        boxes[i].style.background = 'rgba(14,165,233,0.16)';
        boxes[i].style.borderColor = '#38bdf8';
      }
    }
  }

  function updateHotspotHoverLabel(rawTarget) {
    var el = rawTarget instanceof Element
      ? rawTarget
      : (rawTarget && rawTarget.parentElement ? rawTarget.parentElement : null);
    if (!el || el.hasAttribute('data-open-canvas-overlay')) {
      hideHotspotLabel();
      return;
    }
    var matchedFlow = null;
    var matchedTrigger = null;
    for (var i = 0; i < prototypeFlows.length; i += 1) {
      var pf = prototypeFlows[i];
      if (!pf || !pf.triggerSelector) {
        continue;
      }
      try {
        if (el.matches && el.matches(pf.triggerSelector)) {
          matchedFlow = pf;
          matchedTrigger = el;
          break;
        }
        var ancestor = el.closest ? el.closest(pf.triggerSelector) : null;
        if (ancestor) {
          matchedFlow = pf;
          matchedTrigger = ancestor;
          break;
        }
      } catch (_err) {}
    }
    if (!matchedFlow || !matchedTrigger) {
      hideHotspotLabel();
      return;
    }
    var labelEl = ensureHotspotLabelEl();
    if (!labelEl) {
      return;
    }
    var rect = matchedTrigger.getBoundingClientRect();
    var targetName = typeof matchedFlow.targetTitle === 'string' && matchedFlow.targetTitle.trim().length > 0
      ? matchedFlow.targetTitle.trim()
      : 'Next';
    labelEl.textContent = '\\u2192 ' + targetName;
    labelEl.setAttribute('data-flow-id', matchedFlow.id);
    var vw = window.innerWidth || 1280;
    var left = Math.max(4, Math.min(rect.left, vw - 140));
    var top = rect.top >= 32 ? rect.top - 28 : rect.bottom + 6;
    labelEl.style.left = left + 'px';
    labelEl.style.top = top + 'px';
    labelEl.style.display = 'block';
    if (hotspotContainerEl) {
      var boxes = hotspotContainerEl.querySelectorAll('[data-open-canvas-hotspot-id]');
      for (var j = 0; j < boxes.length; j += 1) {
        var isMatch = boxes[j].getAttribute('data-open-canvas-hotspot-id') === matchedFlow.id;
        boxes[j].style.background = isMatch ? 'rgba(3,105,161,0.24)' : 'rgba(14,165,233,0.16)';
        boxes[j].style.borderColor = isMatch ? '#0369a1' : '#38bdf8';
      }
    }
  }

  function clearHotspots() {
    hideHotspotLabel();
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
        box.setAttribute('data-open-canvas-hotspot-id', f.id);
        box.setAttribute('data-target-title', typeof f.targetTitle === 'string' ? f.targetTitle : '');
        box.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #38bdf8;background:rgba(14,165,233,0.16);border-radius:6px;box-shadow:0 0 0 2px rgba(56,189,248,0.22);left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;';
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

  function measureFlowTrigger(requestId, flowId, triggerSelector) {
    var vw = window.innerWidth || 1280;
    var vh = window.innerHeight || 800;
    var found = false;
    var rectPayload = null;
    if (triggerSelector && typeof triggerSelector === 'string') {
      try {
        var el = document.querySelector(triggerSelector);
        if (el) {
          var r = el.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) {
            found = true;
            rectPayload = {
              left: r.left,
              top: r.top,
              width: r.width,
              height: r.height
            };
          }
        }
      } catch (_err) {}
    }
    post({
      type: 'oc:flow-trigger-rect',
      artboardId: artboardId,
      requestId: requestId,
      flowId: flowId || '',
      found: found,
      rect: rectPayload,
      viewport: { width: vw, height: vh }
    });
  }

  function isShellTag(node) {
    if (!node || !node.tagName) {
      return true;
    }
    var tag = node.tagName.toUpperCase();
    return tag === 'HTML' || tag === 'BODY' || tag === 'MAIN' || tag === 'HEADER' || tag === 'FOOTER';
  }

  function findFlowTriggerTarget(rawTarget) {
    var el = rawTarget instanceof Element
      ? rawTarget
      : (rawTarget && rawTarget.parentElement ? rawTarget.parentElement : null);
    if (!el || el === document.body || el === document.documentElement || el.hasAttribute('data-open-canvas-overlay')) {
      return null;
    }
    if (el.closest) {
      var snapped = el.closest('[data-flow], button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"], summary, label[for], [onclick], [tabindex]:not([tabindex="-1"]), input[type="button"], input[type="submit"]');
      if (snapped && snapped !== document.body && snapped !== document.documentElement && !snapped.hasAttribute('data-open-canvas-overlay')) {
        return snapped;
      }
    }
    var vw = window.innerWidth || 1280;
    var vh = window.innerHeight || 800;
    var viewportArea = Math.max(1, vw * vh);
    var cur = el;
    for (var depth = 0; depth < 4 && cur && cur instanceof Element; depth += 1) {
      if (isShellTag(cur) || cur.hasAttribute('data-open-canvas-overlay')) {
        break;
      }
      var r = cur.getBoundingClientRect();
      var areaRatio = (r.width * r.height) / viewportArea;
      var fullBleed = r.width > vw * 0.85 && r.height > vh * 0.65;
      if (r.width >= 24 && r.height >= 24 && areaRatio <= 0.65 && !fullBleed) {
        var cs = window.getComputedStyle(cur);
        var hasPointer = cs && cs.cursor === 'pointer';
        var hasCardSurface = cs && cs.borderRadius !== '0px' && (parseFloat(cs.borderTopWidth || '0') > 0 || cs.boxShadow !== 'none') && cur.children.length > 0 && cur.children.length <= 12;
        if (hasPointer || hasCardSurface) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function extractSuggestedLabel(el) {
    var raw = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-flow') || el.tagName || '').replace(/\\s+/g, ' ').trim();
    return raw.slice(0, 60);
  }`;
}

export function buildFlowBridgeMousemoveBranch(): string {
  return `
    if (mode === 'prototype' && showHotspots && prototypeFlows.length > 0) {
      updateHotspotHoverLabel(e.target);
      return;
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
        var hashAnchor = protoTarget.closest ? protoTarget.closest('a[href^="#"], area[href^="#"]') : null;
        if (hashAnchor) {
          var rawHref = (hashAnchor.getAttribute('href') || '').trim();
          if (rawHref.length > 1) {
            var rawHashId = rawHref.slice(1);
            var decodedHashId = rawHashId;
            try {
              decodedHashId = decodeURIComponent(rawHashId);
            } catch (_err) {}
            if (
              decodedHashId &&
              (document.getElementById(decodedHashId) ||
                (document.getElementsByName(decodedHashId) &&
                  document.getElementsByName(decodedHashId).length > 0))
            ) {
              return;
            }
          }
        }
        if (protoTarget.closest && protoTarget.closest('a[href], area[href]')) {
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
      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        post({
          type: 'oc:flow-screen-picked',
          artboardId: artboardId,
          clientX: e.clientX,
          clientY: e.clientY
        });
        return;
      }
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
    } else if (msg.type === 'oc:flow-measure-trigger' && typeof msg.requestId === 'string') {
      measureFlowTrigger(msg.requestId, msg.flowId || '', msg.triggerSelector || null);
    }`;
}
