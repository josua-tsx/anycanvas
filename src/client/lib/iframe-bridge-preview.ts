export type PreviewBridgeEvent =
  | { type: 'oc:preview-escape'; artboardId: string }
  | { type: 'oc:preview-step'; artboardId: string; delta: -1 | 1 };

/**
 * Builds a minimal bridge script for Single View iframes that forwards Escape and
 * unmodified ArrowLeft/ArrowRight navigation outside editable inputs to the host window.
 */
export function buildPreviewEscapeBridgeScript(artboardId: string): string {
  const safeId = JSON.stringify(artboardId);
  return `(function() {
  if (typeof window === 'undefined' || window.__ocPreviewBridgeInstalled) return;
  window.__ocPreviewBridgeInstalled = true;
  var artboardId = ${safeId};
  function isEditable(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
  }
  window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      window.parent.postMessage({ type: 'oc:preview-escape', artboardId: artboardId }, '*');
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (isEditable(e.target)) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      window.parent.postMessage({ type: 'oc:preview-step', artboardId: artboardId, delta: -1 }, '*');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      window.parent.postMessage({ type: 'oc:preview-step', artboardId: artboardId, delta: 1 }, '*');
    }
  });
})();`;
}
