import { type DomAuditMetrics, MAX_PDF_PREVIEW_PAGES } from '../shared/types.js';
import type { VisionRuntimeConfig } from './runtime-config.js';
import type {
  RenderCaptureInput,
  RenderCaptureResult,
  ScreenshotRenderer,
} from './screenshot-renderer.js';

const MAX_REMOTE_CAPTURE_TIMEOUT_MS = 25_000;
const MIN_REMOTE_CAPTURE_TIMEOUT_MS = 1_000;
const NETWORK_TIMEOUT_PADDING_MS = 3_000;

interface RemoteCaptureHtmlResponse {
  mode?: unknown;
  imageBase64?: unknown;
  mimeType?: unknown;
  domMetrics?: unknown;
  fallbackReason?: unknown;
}

interface RemoteRenderPdfResponse {
  pagesBase64?: unknown;
}

/**
 * ScreenshotRenderer implementation that delegates HTML captures and PDF page rasterization
 * to the isolated `open-canvas-vision` Docker sidecar over a bearer-authenticated HTTP API.
 * Intentionally omits `captureUrl` so Live Compare stays disabled in cloud mode.
 */
export class RemoteVisionRenderer implements ScreenshotRenderer {
  constructor(
    private readonly config: VisionRuntimeConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult> {
    const effectiveTimeoutMs = Math.min(
      MAX_REMOTE_CAPTURE_TIMEOUT_MS,
      Math.max(MIN_REMOTE_CAPTURE_TIMEOUT_MS, input.timeoutMs ?? this.config.timeoutMs),
    );
    const requestTimeoutMs = effectiveTimeoutMs + NETWORK_TIMEOUT_PADDING_MS;

    try {
      const response = await this.fetchImpl(`${this.config.url}/v1/capture-html`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.token}`,
        },
        body: JSON.stringify({
          html: input.html,
          width: input.width,
          height: input.height,
          ...(input.fullPage !== undefined ? { fullPage: input.fullPage } : {}),
          ...(input.maxHeight !== undefined ? { maxHeight: input.maxHeight } : {}),
          timeoutMs: effectiveTimeoutMs,
          ...(input.includeScreenshot !== undefined
            ? { includeScreenshot: input.includeScreenshot }
            : {}),
          ...(input.domAudit !== undefined ? { domAudit: input.domAudit } : {}),
          ...(input.format !== undefined ? { format: input.format } : {}),
          ...(input.quality !== undefined ? { quality: input.quality } : {}),
          ...(input.maxWidth !== undefined ? { maxWidth: input.maxWidth } : {}),
          ...(input.assets !== undefined ? { assets: input.assets } : {}),
        }),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });

      if (!response.ok) {
        return {
          mode: 'static_fallback',
          fallbackReason: `Vision sidecar returned HTTP ${response.status}.`,
        };
      }

      const payload = (await response.json()) as RemoteCaptureHtmlResponse;
      if (payload.mode === 'static_fallback') {
        return {
          mode: 'static_fallback',
          fallbackReason:
            typeof payload.fallbackReason === 'string' && payload.fallbackReason.length > 0
              ? payload.fallbackReason
              : 'Vision sidecar returned static_fallback.',
        };
      }

      if (payload.mode !== 'chromium') {
        return {
          mode: 'static_fallback',
          fallbackReason: 'Vision sidecar returned an invalid capture mode.',
        };
      }

      const mimeType =
        payload.mimeType === 'image/png' ||
        payload.mimeType === 'image/jpeg' ||
        payload.mimeType === 'image/webp'
          ? payload.mimeType
          : undefined;
      const imageBytes =
        typeof payload.imageBase64 === 'string' && payload.imageBase64.length > 0
          ? new Uint8Array(Buffer.from(payload.imageBase64, 'base64'))
          : undefined;
      const domMetrics =
        payload.domMetrics && typeof payload.domMetrics === 'object'
          ? (payload.domMetrics as DomAuditMetrics)
          : undefined;

      return {
        mode: 'chromium',
        ...(imageBytes ? { imageBytes } : {}),
        ...(mimeType ? { mimeType } : {}),
        ...(imageBytes && mimeType === 'image/png' ? { pngBytes: imageBytes } : {}),
        ...(domMetrics ? { domMetrics } : {}),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        mode: 'static_fallback',
        fallbackReason:
          err instanceof TypeError
            ? `Vision sidecar at ${this.config.url} is unreachable (${message}).`
            : message,
      };
    }
  }

  async renderPdfPages(
    pdfBytes: Uint8Array,
    maxPages = MAX_PDF_PREVIEW_PAGES,
  ): Promise<Uint8Array[]> {
    const requestTimeoutMs = this.config.timeoutMs + NETWORK_TIMEOUT_PADDING_MS;
    const response = await this.fetchImpl(`${this.config.url}/v1/render-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.token}`,
      },
      body: JSON.stringify({
        pdfBase64: Buffer.from(pdfBytes).toString('base64'),
        maxPages,
      }),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });

    if (!response.ok) {
      throw new Error(`Vision sidecar PDF render failed with HTTP ${response.status}.`);
    }

    const payload = (await response.json()) as RemoteRenderPdfResponse;
    if (!Array.isArray(payload.pagesBase64)) {
      throw new Error('Vision sidecar PDF render returned an invalid response.');
    }

    return payload.pagesBase64.map((entry) => {
      if (typeof entry !== 'string') {
        throw new Error('Vision sidecar PDF render returned a non-string page payload.');
      }
      return new Uint8Array(Buffer.from(entry, 'base64'));
    });
  }

  async close(): Promise<void> {}
}
