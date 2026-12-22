/**
 * Zero-reload live iframe patching & lightweight keyed DOM morph script fragments
 * composed into `buildIframeBridgeScript`.
 */

export type PatchStyleLayerName =
  | 'tailwind-compiled'
  | 'artboard-tweak-defaults'
  | 'board-tokens'
  | 'artboard-tokens';

export interface PatchStyleTag {
  attrs: Record<string, string>;
  css: string;
}

export type PatchDocumentMessage =
  | {
      type: 'oc:patch-document';
      patchId: string;
      mode: 'styles';
      styles?: Partial<Record<PatchStyleLayerName, string>>;
      dataAttrs?: Record<string, string | null>;
    }
  | {
      type: 'oc:patch-document';
      patchId: string;
      mode: 'body';
      bodyHtml: string;
      bodyAttrs?: Record<string, string>;
      artboardStyles?: PatchStyleTag[];
      prevArtboardStyles?: string[];
      styles?: Partial<Record<PatchStyleLayerName, string>>;
      dataAttrs?: Record<string, string | null>;
    };

export interface PatchAppliedEvent {
  type: 'oc:patch-applied';
  artboardId: string;
  patchId: string;
  ok: boolean;
  reason?: string;
}

export function buildPatchBridgeHelpers(): string {
  return `
  var OC_LAYER_ORDER = [
    'tailwind-compiled',
    'artboard-tweak-defaults',
    'board-tokens',
    'artboard-tokens',
    'animation-control'
  ];

  function ocFindLayerStyle(layerName) {
    if (!document.head) return null;
    return document.head.querySelector('style[data-open-canvas-layer="' + layerName + '"]');
  }

  function ocUpsertLayerStyle(layerName, cssText) {
    if (!document.head) return false;
    var existing = ocFindLayerStyle(layerName);
    if (existing) {
      if (existing.textContent !== cssText) {
        existing.textContent = cssText;
      }
      return true;
    }
    var styleEl = document.createElement('style');
    styleEl.setAttribute('data-open-canvas-layer', layerName);
    styleEl.textContent = cssText;
    var idx = OC_LAYER_ORDER.indexOf(layerName);
    var anchor = null;
    if (idx >= 0) {
      for (var i = idx + 1; i < OC_LAYER_ORDER.length; i += 1) {
        var candidate = ocFindLayerStyle(OC_LAYER_ORDER[i]);
        if (candidate) {
          anchor = candidate;
          break;
        }
      }
    }
    if (anchor) {
      document.head.insertBefore(styleEl, anchor);
    } else {
      document.head.appendChild(styleEl);
    }
    return true;
  }

  function ocApplyHtmlDataAttrs(dataAttrs) {
    if (!dataAttrs || typeof dataAttrs !== 'object' || !document.documentElement) {
      return;
    }
    var keys = Object.keys(dataAttrs);
    for (var i = 0; i < keys.length; i += 1) {
      var attrName = keys[i];
      if (attrName.indexOf('data-') !== 0 || attrName.indexOf('data-open-canvas-') === 0) {
        continue;
      }
      var attrVal = dataAttrs[attrName];
      if (attrVal === null || attrVal === undefined) {
        document.documentElement.removeAttribute(attrName);
      } else if (document.documentElement.getAttribute(attrName) !== String(attrVal)) {
        document.documentElement.setAttribute(attrName, String(attrVal));
      }
    }
  }

  function ocApplyLayerStyles(styles) {
    if (!styles || typeof styles !== 'object') {
      return true;
    }
    var keys = Object.keys(styles);
    for (var i = 0; i < keys.length; i += 1) {
      var layerName = keys[i];
      if (
        layerName !== 'tailwind-compiled' &&
        layerName !== 'artboard-tweak-defaults' &&
        layerName !== 'board-tokens' &&
        layerName !== 'artboard-tokens'
      ) {
        continue;
      }
      var cssText = styles[layerName];
      if (typeof cssText === 'string') {
        if (!ocUpsertLayerStyle(layerName, cssText)) {
          return false;
        }
      }
    }
    return true;
  }

  function ocHasTailwindBrowserScript() {
    if (!document.head) return false;
    return Boolean(document.head.querySelector('script[src*="/vendor/tailwindcss-browser.js"]'));
  }

  function ocNormalizeStyleText(css) {
    return String(css || '').replace(/\\s+/g, ' ').trim();
  }

  function ocSyncArtboardStyles(artboardStyles, prevArtboardStyles) {
    if (!document.head || !Array.isArray(artboardStyles)) {
      return;
    }
    var hasTwBrowser = ocHasTailwindBrowserScript();
    var allStyles = document.head.querySelectorAll('style');
    var removable = [];
    var prevNorms = null;
    if (hasTwBrowser && Array.isArray(prevArtboardStyles)) {
      prevNorms = {};
      for (var p = 0; p < prevArtboardStyles.length; p += 1) {
        var normKey = ocNormalizeStyleText(prevArtboardStyles[p]);
        prevNorms[normKey] = (prevNorms[normKey] || 0) + 1;
      }
    }
    for (var i = 0; i < allStyles.length; i += 1) {
      var st = allStyles[i];
      if (st.hasAttribute('data-open-canvas-layer')) {
        continue;
      }
      if (hasTwBrowser && !st.hasAttribute('data-oc-artboard-style')) {
        var txt = st.textContent || '';
        if (txt.indexOf('tailwindcss v') !== -1 || txt.indexOf('--tw-') !== -1) {
          continue;
        }
        if (prevNorms) {
          var stNorm = ocNormalizeStyleText(txt);
          if (prevNorms[stNorm] > 0) {
            prevNorms[stNorm] -= 1;
          } else {
            continue;
          }
        }
      }
      removable.push(st);
    }

    var anchor =
      ocFindLayerStyle('tailwind-compiled') ||
      ocFindLayerStyle('artboard-tweak-defaults') ||
      ocFindLayerStyle('board-tokens') ||
      ocFindLayerStyle('artboard-tokens') ||
      ocFindLayerStyle('animation-control');

    var reuseCount = Math.min(removable.length, artboardStyles.length);
    for (var r = 0; r < reuseCount; r += 1) {
      var target = removable[r];
      var spec = artboardStyles[r];
      if (!spec || typeof spec.css !== 'string') continue;
      if (target.textContent !== spec.css) {
        target.textContent = spec.css;
      }
      ocSyncPlainAttrs(target, spec.attrs || {}, hasTwBrowser ? 'data-oc-artboard-style' : null);
    }
    for (var d = reuseCount; d < removable.length; d += 1) {
      if (removable[d].parentNode) {
        removable[d].parentNode.removeChild(removable[d]);
      }
    }
    for (var a = reuseCount; a < artboardStyles.length; a += 1) {
      var addSpec = artboardStyles[a];
      if (!addSpec || typeof addSpec.css !== 'string') continue;
      var created = document.createElement('style');
      var attrMap = addSpec.attrs || {};
      var attrKeys = Object.keys(attrMap);
      for (var k = 0; k < attrKeys.length; k += 1) {
        var an = attrKeys[k];
        if (an.indexOf('data-open-canvas-') === 0) continue;
        created.setAttribute(an, String(attrMap[an]));
      }
      if (hasTwBrowser) {
        created.setAttribute('data-oc-artboard-style', '1');
      }
      created.textContent = addSpec.css;
      if (anchor) {
        document.head.insertBefore(created, anchor);
      } else {
        document.head.appendChild(created);
      }
    }
  }

  function ocSyncPlainAttrs(el, nextAttrs, preserveAttr) {
    var existing = el.attributes;
    for (var i = existing.length - 1; i >= 0; i -= 1) {
      var name = existing[i].name;
      if (name === preserveAttr || name.indexOf('data-open-canvas-') === 0) {
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(nextAttrs, name)) {
        el.removeAttribute(name);
      }
    }
    var nextKeys = Object.keys(nextAttrs);
    for (var j = 0; j < nextKeys.length; j += 1) {
      var key = nextKeys[j];
      if (key.indexOf('data-open-canvas-') === 0) {
        continue;
      }
      var val = String(nextAttrs[key]);
      if (el.getAttribute(key) !== val) {
        el.setAttribute(key, val);
      }
    }
  }

  function ocSyncElementAttrs(existingEl, nextEl) {
    var isImg = existingEl.tagName === 'IMG' && nextEl.tagName === 'IMG';
    var existingAttrs = existingEl.attributes;
    for (var i = existingAttrs.length - 1; i >= 0; i -= 1) {
      var name = existingAttrs[i].name;
      if (name.indexOf('data-open-canvas-') === 0 || name === 'data-oc-inline-edit') {
        continue;
      }
      if (!nextEl.hasAttribute(name)) {
        existingEl.removeAttribute(name);
      }
    }
    var nextAttrs = nextEl.attributes;
    for (var j = 0; j < nextAttrs.length; j += 1) {
      var attr = nextAttrs[j];
      if (attr.name.indexOf('data-open-canvas-') === 0 || attr.name === 'data-oc-inline-edit') {
        continue;
      }
      if (isImg && attr.name === 'src' && existingEl.getAttribute('src') === attr.value) {
        continue;
      }
      if (existingEl.getAttribute(attr.name) !== attr.value) {
        existingEl.setAttribute(attr.name, attr.value);
      }
    }
  }

  function ocIsProtectedBodyChild(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.hasAttribute('data-open-canvas-overlay')) return true;
    var tag = node.tagName ? node.tagName.toUpperCase() : '';
    return tag === 'SCRIPT';
  }

  function ocGetMorphableChildren(parent, isBodyRoot) {
    var out = [];
    for (var i = 0; i < parent.childNodes.length; i += 1) {
      var child = parent.childNodes[i];
      if (isBodyRoot && ocIsProtectedBodyChild(child)) {
        continue;
      }
      out.push(child);
    }
    return out;
  }

  function ocGetNodeKey(node) {
    if (!node || node.nodeType !== 1) return null;
    var id = node.getAttribute('id');
    if (id) return 'id:' + id;
    var dk = node.getAttribute('data-key');
    if (dk) return 'dk:' + dk;
    var tid = node.getAttribute('data-testid');
    if (tid) return 'tid:' + tid;
    return null;
  }

  function ocNodeNeedsLucide(node) {
    if (!node || node.nodeType !== 1) return false;
    var tag = node.tagName ? node.tagName.toLowerCase() : '';
    if (tag !== 'svg' && node.hasAttribute('data-lucide')) return true;
    return Boolean(node.querySelector && node.querySelector('[data-lucide]:not(svg)'));
  }

  function ocMergeLucideClasses(svgEl, nextIconEl) {
    var existingCls = (svgEl.getAttribute('class') || '').trim();
    var kept = [];
    if (existingCls) {
      var parts = existingCls.split(/\\s+/);
      for (var i = 0; i < parts.length; i += 1) {
        if (parts[i] === 'lucide' || parts[i].indexOf('lucide-') === 0) {
          kept.push(parts[i]);
        }
      }
    }
    var nextCls = (nextIconEl.getAttribute('class') || '').trim();
    if (nextCls) {
      var nextParts = nextCls.split(/\\s+/);
      for (var j = 0; j < nextParts.length; j += 1) {
        if (kept.indexOf(nextParts[j]) === -1) {
          kept.push(nextParts[j]);
        }
      }
    }
    var merged = kept.join(' ');
    if (svgEl.getAttribute('class') !== merged) {
      if (merged) {
        svgEl.setAttribute('class', merged);
      } else {
        svgEl.removeAttribute('class');
      }
    }
    var nextAttrs = nextIconEl.attributes;
    for (var k = 0; k < nextAttrs.length; k += 1) {
      var an = nextAttrs[k].name;
      if (an === 'class' || an === 'data-lucide' || an.indexOf('data-open-canvas-') === 0) {
        continue;
      }
      if (svgEl.getAttribute(an) !== nextAttrs[k].value) {
        svgEl.setAttribute(an, nextAttrs[k].value);
      }
    }
  }

  function ocIsMatchingLucideIcon(existingNode, nextNode) {
    if (!existingNode || !nextNode || existingNode.nodeType !== 1 || nextNode.nodeType !== 1) {
      return false;
    }
    var existingTag = existingNode.tagName ? existingNode.tagName.toLowerCase() : '';
    var nextTag = nextNode.tagName ? nextNode.tagName.toLowerCase() : '';
    if (existingTag !== 'svg' || nextTag === 'svg') return false;
    var existingIcon = existingNode.getAttribute('data-lucide');
    var nextIcon = nextNode.getAttribute('data-lucide');
    return Boolean(existingIcon && nextIcon && existingIcon === nextIcon);
  }

  function ocMorphNode(existingNode, nextNode, state) {
    if (existingNode.nodeType !== nextNode.nodeType) {
      var importedDiff = document.importNode(nextNode, true);
      if (ocNodeNeedsLucide(importedDiff)) state.needsLucide = true;
      existingNode.parentNode.replaceChild(importedDiff, existingNode);
      return importedDiff;
    }
    if (existingNode.nodeType === 3 || existingNode.nodeType === 8) {
      if (existingNode.nodeValue !== nextNode.nodeValue) {
        existingNode.nodeValue = nextNode.nodeValue;
      }
      return existingNode;
    }
    if (existingNode.nodeType !== 1) {
      return existingNode;
    }
    if (ocIsMatchingLucideIcon(existingNode, nextNode)) {
      ocMergeLucideClasses(existingNode, nextNode);
      return existingNode;
    }
    if (
      existingNode.tagName !== nextNode.tagName ||
      existingNode.namespaceURI !== nextNode.namespaceURI
    ) {
      var replacement = document.importNode(nextNode, true);
      if (ocNodeNeedsLucide(replacement)) state.needsLucide = true;
      existingNode.parentNode.replaceChild(replacement, existingNode);
      return replacement;
    }
    ocSyncElementAttrs(existingNode, nextNode);
    if (
      existingNode.tagName.toLowerCase() !== 'svg' &&
      existingNode.hasAttribute('data-lucide')
    ) {
      state.needsLucide = true;
    }
    ocMorphChildren(existingNode, nextNode, false, state);
    return existingNode;
  }

  function ocMorphChildren(existingParent, nextParent, isBodyRoot, state) {
    var existingChildren = ocGetMorphableChildren(existingParent, isBodyRoot);
    var nextChildren = ocGetMorphableChildren(nextParent, isBodyRoot);

    var keyedExisting = {};
    var hasKeyedNext = false;
    for (var n = 0; n < nextChildren.length; n += 1) {
      if (ocGetNodeKey(nextChildren[n])) {
        hasKeyedNext = true;
        break;
      }
    }
    if (hasKeyedNext) {
      for (var e = 0; e < existingChildren.length; e += 1) {
        var ek = ocGetNodeKey(existingChildren[e]);
        if (ek && !keyedExisting[ek]) {
          keyedExisting[ek] = existingChildren[e];
        }
      }
    }

    var cursor = existingChildren[0] || null;
    var usedKeys = {};

    function advancePastProtected(node) {
      while (node && isBodyRoot && ocIsProtectedBodyChild(node)) {
        node = node.nextSibling;
      }
      return node;
    }

    for (var i = 0; i < nextChildren.length; i += 1) {
      var nextChild = nextChildren[i];
      cursor = advancePastProtected(cursor);
      var key = ocGetNodeKey(nextChild);
      var matched = null;

      if (key && keyedExisting[key] && !usedKeys[key]) {
        var candidate = keyedExisting[key];
        if (candidate.tagName === nextChild.tagName && candidate.namespaceURI === nextChild.namespaceURI) {
          matched = candidate;
          usedKeys[key] = true;
        }
      }

      if (matched) {
        if (matched !== cursor) {
          existingParent.insertBefore(matched, cursor);
        } else {
          cursor = cursor.nextSibling;
        }
        ocMorphNode(matched, nextChild, state);
        continue;
      }

      if (cursor) {
        var cursorKey = ocGetNodeKey(cursor);
        var cursorWillBeReused = cursorKey && keyedExisting[cursorKey] === cursor;
        if (!key && !cursorWillBeReused && cursor.nodeType === nextChild.nodeType) {
          var nextSibling = cursor.nextSibling;
          ocMorphNode(cursor, nextChild, state);
          cursor = nextSibling;
          continue;
        }
        var inserted = document.importNode(nextChild, true);
        if (ocNodeNeedsLucide(inserted)) state.needsLucide = true;
        existingParent.insertBefore(inserted, cursor);
      } else {
        var appended = document.importNode(nextChild, true);
        if (ocNodeNeedsLucide(appended)) state.needsLucide = true;
        var insertAnchor = null;
        if (isBodyRoot) {
          for (var c = existingParent.firstChild; c; c = c.nextSibling) {
            if (ocIsProtectedBodyChild(c)) {
              insertAnchor = c;
              break;
            }
          }
        }
        if (insertAnchor) {
          existingParent.insertBefore(appended, insertAnchor);
        } else {
          existingParent.appendChild(appended);
        }
      }
    }

    while (cursor) {
      cursor = advancePastProtected(cursor);
      if (!cursor) break;
      var toRemove = cursor;
      cursor = cursor.nextSibling;
      if (toRemove.parentNode) {
        toRemove.parentNode.removeChild(toRemove);
      }
    }
  }

  function ocApplyPatchDocument(msg) {
    var patchId = typeof msg.patchId === 'string' ? msg.patchId : '';
    try {
      if (!document.documentElement || !document.head || !document.body) {
        post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: false, reason: 'missing-root' });
        return;
      }
      if (msg.mode === 'styles') {
        if (!ocApplyLayerStyles(msg.styles)) {
          post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: false, reason: 'layer-update-failed' });
          return;
        }
        ocApplyHtmlDataAttrs(msg.dataAttrs);
        resolvePins();
        if (typeof reportContentHeight === 'function') {
          reportContentHeight();
        }
        post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: true });
        return;
      }
      if (msg.mode === 'body' && typeof msg.bodyHtml === 'string') {
        if (activeEditCleanup) {
          activeEditCleanup(false);
        }
        var scrollX = window.scrollX || 0;
        var scrollY = window.scrollY || 0;
        if (!ocApplyLayerStyles(msg.styles)) {
          post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: false, reason: 'layer-update-failed' });
          return;
        }
        ocApplyHtmlDataAttrs(msg.dataAttrs);
        if (Array.isArray(msg.artboardStyles)) {
          ocSyncArtboardStyles(msg.artboardStyles, msg.prevArtboardStyles);
        }
        if (msg.bodyAttrs && typeof msg.bodyAttrs === 'object') {
          ocSyncPlainAttrs(document.body, msg.bodyAttrs, null);
        }
        var parser = new DOMParser();
        var parsed = parser.parseFromString('<!DOCTYPE html><html><body>' + msg.bodyHtml + '</body></html>', 'text/html');
        if (!parsed || !parsed.body) {
          post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: false, reason: 'parse-failed' });
          return;
        }
        var morphState = { needsLucide: false };
        ocMorphChildren(document.body, parsed.body, true, morphState);
        if (morphState.needsLucide && window.lucide && typeof window.lucide.createIcons === 'function') {
          try {
            window.lucide.createIcons();
          } catch (_err) {}
        }
        if (selectedTarget && !selectedTarget.isConnected) {
          hideSelected();
        } else if (selectedTarget) {
          positionOverlayOn(selectedTarget, ensureSelectedBox());
        }
        if (inspectSelectedEl && !inspectSelectedEl.isConnected) {
          clearInspectSelected();
        }
        if (window.scrollX !== scrollX || window.scrollY !== scrollY) {
          window.scrollTo(scrollX, scrollY);
        }
        if (mode === 'prototype' && showHotspots) {
          renderHotspots(true);
        }
        resolvePins();
        if (typeof reportContentHeight === 'function') {
          reportContentHeight();
        }
        post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: true });
        return;
      }
      post({ type: 'oc:patch-applied', artboardId: artboardId, patchId: patchId, ok: false, reason: 'invalid-patch-mode' });
    } catch (err) {
      post({
        type: 'oc:patch-applied',
        artboardId: artboardId,
        patchId: patchId,
        ok: false,
        reason: err && err.message ? err.message : 'patch-exception'
      });
    }
  }`;
}

export function buildPatchBridgeMessageBranch(): string {
  return `else if (msg.type === 'oc:patch-document') {
      ocApplyPatchDocument(msg);
    }`;
}
