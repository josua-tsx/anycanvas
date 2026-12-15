import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

describe('Stitch-inspired CSS motion primitives & reduced-motion overrides', () => {
  const css = readFileSync(resolve(import.meta.dirname, '../../src/client/styles.css'), 'utf8');

  it('defines sidebar morph, frosted cascade, and comment expansion classes without dot spotlight', () => {
    for (const selector of [
      '.oc-sidebar-morph',
      '.oc-sidebar-morph-inner',
      '.oc-sidebar-pill-morph',
      '.oc-menu-frosted',
      '.oc-menu-cascade',
      '.oc-comment-expand',
    ]) {
      expect(css).toContain(selector);
    }
    expect(css).not.toContain('.oc-dots-spotlight');
    expect(css).toContain('@keyframes ocMenuRowIn');
  });

  it('disables clip-path morphs under reduced-motion overrides', () => {
    expect(css).toContain(':root[data-reduce-motion="true"] .oc-comment-expand');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
