import { hasControlCharacter } from '../header-safety.js';
import { resolveVendorAsset } from '../vendor.js';
import { ChromiumEngine } from './chromium-engine.js';
import {
  DEFAULT_VISION_MAX_CONCURRENCY,
  DEFAULT_VISION_MAX_RENDERS_BEFORE_RECYCLE,
  DEFAULT_VISION_PORT,
  startVisionServer,
} from './server.js';

function parsePositiveIntEnv(raw: string | undefined, name: string, fallback: number): number {
  if (!raw || raw.trim().length === 0) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${name} must be a positive integer: "${raw}".`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer: "${raw}".`);
  }
  return value;
}

async function main(): Promise<void> {
  const rawToken = process.env.OPEN_CANVAS_VISION_TOKEN;
  if (rawToken !== undefined && hasControlCharacter(rawToken)) {
    throw new Error('OPEN_CANVAS_VISION_TOKEN must not contain line breaks or control characters.');
  }
  const token = rawToken?.trim() ?? '';
  if (token.length === 0) {
    throw new Error('OPEN_CANVAS_VISION_TOKEN is required to start open-canvas-vision.');
  }

  const host = process.env.HOST?.trim() || '0.0.0.0';
  const port = parsePositiveIntEnv(process.env.PORT, 'PORT', DEFAULT_VISION_PORT);
  const maxConcurrency = parsePositiveIntEnv(
    process.env.OPEN_CANVAS_VISION_MAX_CONCURRENCY,
    'OPEN_CANVAS_VISION_MAX_CONCURRENCY',
    DEFAULT_VISION_MAX_CONCURRENCY,
  );
  const maxRendersBeforeRecycle = parsePositiveIntEnv(
    process.env.OPEN_CANVAS_VISION_MAX_RENDERS_BEFORE_RECYCLE,
    'OPEN_CANVAS_VISION_MAX_RENDERS_BEFORE_RECYCLE',
    DEFAULT_VISION_MAX_RENDERS_BEFORE_RECYCLE,
  );

  const engine = new ChromiumEngine({
    maxConcurrency,
    maxRendersBeforeRecycle,
    vendorResolver: resolveVendorAsset,
  });

  const handle = await startVisionServer({
    host,
    port,
    token,
    engine,
  });
  console.log(`open-canvas-vision listening on ${handle.url}`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`open-canvas-vision received ${signal}; shutting down...`);
    await handle.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
