export type IframeBridgeEvent =
  | {
      type: 'oc:ready';
      artboardId: string;
    }
  | {
      type: 'oc:runtime-error';
      artboardId: string;
      message: string;
    };

/**
 * Generates the runtime bridge script injected inside each sandboxed artboard iframe.
 * Captures runtime JS errors and notifies the parent once mounted.
 */
export function buildIframeBridgeScript(artboardId: string): string {
  return `(function () {
  var artboardId = ${JSON.stringify(artboardId)};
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

  function notifyReady() {
    post({
      type: 'oc:ready',
      artboardId: artboardId
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', notifyReady);
  } else {
    notifyReady();
  }
})();`;
}
