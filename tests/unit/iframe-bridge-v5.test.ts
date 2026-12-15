import { describe, expect, it } from 'vitest';
import { buildIframeBridgeScript } from '../../src/client/lib/iframe-bridge.js';

describe('iframe-bridge v5 extensions (AC-7, AC-10)', () => {
  it('compiles generated script as valid JavaScript', () => {
    const script = buildIframeBridgeScript('art-1');
    expect(() => new Function(script)).not.toThrow();
  });

  it('includes oc:flow-measure-trigger and oc:flow-trigger-rect handlers for Watch flow', () => {
    const script = buildIframeBridgeScript('art-1', { initialMode: 'prototype' });
    expect(script).toContain('oc:flow-measure-trigger');
    expect(script).toContain('oc:flow-trigger-rect');
    expect(script).toContain('measureFlowTrigger');
  });

  it('includes oc:inspect-mode, oc:inspect-element-picked, oc:inspect-collect-assets, oc:inspect-assets-list, and oc:inspect-escape', () => {
    const script = buildIframeBridgeScript('art-1');
    expect(script).toContain('oc:inspect-mode');
    expect(script).toContain('oc:inspect-element-picked');
    expect(script).toContain('oc:inspect-collect-assets');
    expect(script).toContain('oc:inspect-assets-list');
    expect(script).toContain('oc:inspect-escape');
    expect(script).toContain('fontFamily');
    expect(script).toContain('fontSize');
    expect(script).toContain('fontWeight');
    expect(script).toContain('lineHeight');
    expect(script).toContain('letterSpacing');
    expect(script).toContain('backgroundColor');
    expect(script).toContain('svg, img');
  });

  it('pins comments on click without drag-region overlays', () => {
    const script = buildIframeBridgeScript('art-1');
    expect(script).toContain('oc:element-picked');
    expect(script).not.toContain('oc:region-picked');
    expect(script).toContain("data-open-canvas-overlay', 'selected'");
    expect(script).toContain('applyModeCursor');
  });
});
