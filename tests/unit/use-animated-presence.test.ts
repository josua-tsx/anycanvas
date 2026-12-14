import { afterEach, describe, expect, it, vi } from 'vitest';
import { isReducedMotionActive } from '../../src/client/hooks/useAnimatedPresence.js';

describe('useAnimatedPresence reduced-motion detection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns false when window/document are unavailable (SSR/Node)', () => {
    expect(isReducedMotionActive()).toBe(false);
  });

  it('returns true when document data-reduce-motion is true', () => {
    vi.stubGlobal('document', {
      documentElement: { dataset: { reduceMotion: 'true' } },
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
    });
    expect(isReducedMotionActive()).toBe(true);
  });

  it('returns true when prefers-reduced-motion media query matches', () => {
    vi.stubGlobal('document', {
      documentElement: { dataset: { reduceMotion: 'false' } },
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: true }),
    });
    expect(isReducedMotionActive()).toBe(true);
  });

  it('returns false when neither reduced-motion preference is active', () => {
    vi.stubGlobal('document', {
      documentElement: { dataset: { reduceMotion: 'false' } },
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
    });
    expect(isReducedMotionActive()).toBe(false);
  });
});
