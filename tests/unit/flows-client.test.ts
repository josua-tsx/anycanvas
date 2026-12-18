import { describe, expect, it } from 'vitest';
import { buildIframeBridgeScript } from '../../src/client/lib/iframe-bridge.js';
import { DEFAULT_UI_PREFS, loadUiPrefs } from '../../src/client/lib/ui-prefs.js';

describe('iframe-bridge flow/prototype mode & ui-prefs (AC-1, AC-4, AC-5)', () => {
  it('initializes mode synchronously via initialMode option and includes flow/prototype handlers', () => {
    const defaultScript = buildIframeBridgeScript('art-1');
    expect(defaultScript).toContain('var mode = "select";');
    expect(defaultScript).toContain('data-flow');
    expect(defaultScript).toContain('Click to wire: ');
    expect(defaultScript).toContain('oc:flow-trigger-picked');
    expect(defaultScript).toContain('oc:flow-non-interactive-click');
    expect(defaultScript).toContain('oc:flow-escape');
    expect(defaultScript).toContain('oc:check-flow-selectors');
    expect(defaultScript).toContain('oc:flow-selector-status');

    const protoScript = buildIframeBridgeScript('art-1', { initialMode: 'prototype' });
    expect(protoScript).toContain('var mode = "prototype";');
    expect(protoScript).toContain('oc:set-flows');
    expect(protoScript).toContain('oc:flow-navigate');
    expect(protoScript).toContain('oc:flow-dead-click');
    expect(protoScript).toContain('oc:prototype-shortcut');
    expect(protoScript).toContain("document.addEventListener('submit'");
    expect(protoScript).toContain("protoTarget.closest('a[href], area[href]')");
  });

  it('expands Flow trigger detection to semantic controls, compact cards, and Shift+Click whole-screen fallback (Spec B: AC-3)', () => {
    const script = buildIframeBridgeScript('art-1');
    expect(script).toContain('[role="link"]');
    expect(script).toContain('[role="tab"]');
    expect(script).toContain('[role="menuitem"]');
    expect(script).toContain('summary');
    expect(script).toContain('label[for]');
    expect(script).toContain('oc:flow-screen-picked');
    expect(script).toContain('0.65');
  });

  it('defaults showFlowArrows to false and prototypeSidebarOpen to true in ui-prefs', () => {
    expect(DEFAULT_UI_PREFS.showFlowArrows).toBe(false);
    expect(DEFAULT_UI_PREFS.prototypeSidebarOpen).toBe(true);
    expect(loadUiPrefs().showFlowArrows).toBe(false);
    expect(loadUiPrefs().prototypeSidebarOpen).toBe(true);
  });
});
