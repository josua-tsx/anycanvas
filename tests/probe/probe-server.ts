// Day-0 technical probe harness — not shipped as production UI.
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { isAllowedLocalhostHost, mountVendorRoutes } from '../../src/server/vendor.js';

const ARTBOARD_COUNT = 12;

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function buildArtboardSrcdoc(artboardId: string, baseUrl: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="${baseUrl}/vendor/tailwindcss-browser.js"></script>
  <script src="${baseUrl}/vendor/lucide.min.js"></script>
</head>
<body class="p-4 bg-slate-100">
  <div id="card" class="bg-indigo-600 text-white p-6 rounded-xl flex items-center gap-3">
    <i data-lucide="sparkles" class="w-5 h-5"></i>
    <span class="font-semibold">${artboardId}</span>
    <button id="pick-btn" type="button" class="px-3 py-1 bg-white text-indigo-700 rounded">Pick me</button>
    <button id="spoof-btn" type="button" class="px-2 py-1 bg-rose-500 text-white rounded">Spoof</button>
  </div>
  <script>
    (function () {
      const artboardId = ${JSON.stringify(artboardId)};
      function init() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons();
        }
        const card = document.getElementById('card');
        const pickBtn = document.getElementById('pick-btn');
        const spoofBtn = document.getElementById('spoof-btn');

        pickBtn.addEventListener('click', function () {
          window.parent.postMessage({
            type: 'element-picked',
            artboardId: artboardId,
            selector: '#pick-btn',
            text: pickBtn.textContent ? pickBtn.textContent.trim() : ''
          }, '*');
        });

        spoofBtn.addEventListener('click', function () {
          window.parent.postMessage({
            type: 'element-picked',
            artboardId: 'artboard-2',
            selector: '#spoofed',
            text: 'spoofed'
          }, '*');
        });

        const started = Date.now();
        function checkStyles() {
          const style = window.getComputedStyle(card);
          const svgCount = card.querySelectorAll('svg').length;
          if (
            style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            style.backgroundColor !== 'transparent' &&
            style.paddingTop === '24px' &&
            svgCount >= 1
          ) {
            window.parent.postMessage({
              type: 'probe-ready',
              artboardId: artboardId,
              bgColor: style.backgroundColor,
              paddingTop: style.paddingTop,
              svgCount: svgCount
            }, '*');
            return;
          }
          if (Date.now() - started < 5000) {
            setTimeout(checkStyles, 25);
          }
        }
        checkStyles();
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
      } else {
        init();
      }
    })();
  </script>
</body>
</html>`;
}

function buildProbePageHtml(baseUrl: string): string {
  const framesHtml = Array.from({ length: ARTBOARD_COUNT }, (_, idx) => {
    const artboardId = `artboard-${idx + 1}`;
    const srcdoc = escapeHtmlAttr(buildArtboardSrcdoc(artboardId, baseUrl));
    return `<iframe sandbox="allow-scripts" data-artboard-id="${artboardId}" srcdoc="${srcdoc}" width="420" height="160"></iframe>`;
  }).join('\n  ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Open Canvas Day-0 Probe</title>
</head>
<body>
  <h1>Day-0 Technical Probe</h1>
  <div id="frames">
  ${framesHtml}
  </div>
  <script>
    (function () {
      const iframeMap = new Map();
      document.querySelectorAll('iframe[data-artboard-id]').forEach(function (el) {
        iframeMap.set(el.getAttribute('data-artboard-id'), el);
      });

      window.__probeState = {
        readyFrames: {},
        pickedEvents: [],
        rejectedSpoofs: 0
      };

      window.addEventListener('message', function (event) {
        const msg = event.data;
        if (!msg || typeof msg !== 'object' || typeof msg.artboardId !== 'string') {
          return;
        }
        const expectedIframe = iframeMap.get(msg.artboardId);
        if (!expectedIframe || event.source !== expectedIframe.contentWindow) {
          window.__probeState.rejectedSpoofs += 1;
          return;
        }
        if (msg.type === 'probe-ready') {
          window.__probeState.readyFrames[msg.artboardId] = {
            bgColor: msg.bgColor,
            paddingTop: msg.paddingTop,
            svgCount: msg.svgCount
          };
        } else if (msg.type === 'element-picked') {
          window.__probeState.pickedEvents.push({
            artboardId: msg.artboardId,
            selector: msg.selector,
            text: msg.text
          });
        }
      });
    })();
  </script>
</body>
</html>`;
}

export interface ProbeServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

/**
 * Starts the Day-0 technical probe HTTP server bound strictly to 127.0.0.1.
 */
export async function startProbeServer(port = 0): Promise<ProbeServerHandle> {
  const app = new Hono();
  mountVendorRoutes(app);

  let boundUrl = '';

  app.get('/probe', (c) => {
    if (!isAllowedLocalhostHost(c.req.header('host'))) {
      return c.text('Forbidden', 403);
    }
    return c.html(buildProbePageHtml(boundUrl));
  });

  return await new Promise<ProbeServerHandle>((resolvePromise, rejectPromise) => {
    const server = serve(
      {
        fetch: app.fetch,
        hostname: '127.0.0.1',
        port,
      },
      (info) => {
        boundUrl = `http://127.0.0.1:${info.port}`;
        resolvePromise({
          url: boundUrl,
          port: info.port,
          close: () =>
            new Promise<void>((resolveClose, rejectClose) => {
              server.close((err) => {
                if (err) rejectClose(err);
                else resolveClose();
              });
            }),
        });
      },
    );
    server.on('error', rejectPromise);
  });
}
