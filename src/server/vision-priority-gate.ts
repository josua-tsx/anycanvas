import type { ScreenshotRenderer } from './screenshot-renderer.js';

/**
 * Coordinates interactive Vision QA captures against background thumbnail work.
 * While one or more interactive captures are in flight, background thumbnail
 * dispatch pauses and resumes automatically once all interactive work finishes.
 */
export class VisionPriorityGate {
  private activeCount = 0;
  private readonly idleListeners = new Set<() => void>();

  get activeInteractiveCount(): number {
    return this.activeCount;
  }

  isInteractiveBusy(): boolean {
    return this.activeCount > 0;
  }

  async runInteractive<T>(fn: () => Promise<T>): Promise<T> {
    this.activeCount += 1;
    try {
      return await fn();
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      if (this.activeCount === 0) {
        for (const listener of [...this.idleListeners]) {
          listener();
        }
      }
    }
  }

  onIdle(listener: () => void): () => void {
    this.idleListeners.add(listener);
    return () => {
      this.idleListeners.delete(listener);
    };
  }
}

/**
 * Wraps a ScreenshotRenderer so interactive captures (`captureHtml`, optional
 * `captureUrl`, and `renderPdfPages`) acquire the given `VisionPriorityGate`.
 * Metadata/lifecycle methods (`isAvailable`, `checkExecutable`, `close`) pass
 * straight through to the underlying renderer.
 */
export function wrapInteractiveScreenshotRenderer(
  renderer: ScreenshotRenderer,
  gate: VisionPriorityGate,
): ScreenshotRenderer {
  const wrapped: ScreenshotRenderer = {
    isAvailable: () => renderer.isAvailable(),
    captureHtml: (input) => gate.runInteractive(() => renderer.captureHtml(input)),
    renderPdfPages: (pdfBytes, maxPages) =>
      gate.runInteractive(() => renderer.renderPdfPages(pdfBytes, maxPages)),
    close: () => renderer.close(),
  };

  if (typeof renderer.checkExecutable === 'function') {
    const checkExecutable = renderer.checkExecutable.bind(renderer);
    wrapped.checkExecutable = () => checkExecutable();
  }

  if (typeof renderer.captureUrl === 'function') {
    const captureUrl = renderer.captureUrl.bind(renderer);
    wrapped.captureUrl = (input) => gate.runInteractive(() => captureUrl(input));
  }

  return wrapped;
}
