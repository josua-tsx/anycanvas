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
    expect(protoScript).toContain("protoTarget.closest('a[href]')");
  });

  it('defaults showFlowArrows and prototypeSidebarOpen to true in ui-prefs', () => {
    expect(DEFAULT_UI_PREFS.showFlowArrows).toBe(true);
    expect(DEFAULT_UI_PREFS.prototypeSidebarOpen).toBe(true);
    expect(loadUiPrefs().showFlowArrows).toBe(true);
    expect(loadUiPrefs().prototypeSidebarOpen).toBe(true);
  });
});
