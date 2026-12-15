import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { BUNDLED_FONT_FACES } from '../../src/shared/bundled-fonts.js';

describe('GET /vendor/fonts/:filename (AC-6)', () => {
  let tempDir: string | undefined;
  let handle: CanvasServerHandle | undefined;

  afterEach(async () => {
    await handle?.close();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it('serves every bundled face as immutable font/woff2', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-fonts-'));
    handle = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });

    for (const face of BUNDLED_FONT_FACES) {
      const res = await fetch(`http://127.0.0.1:${handle.port}/vendor/fonts/${face.filename}`);
      expect(res.status, face.filename).toBe(200);
      expect(res.headers.get('content-type')).toBe('font/woff2');
      expect(res.headers.get('cache-control')).toContain('immutable');
      expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    }
  });
});
