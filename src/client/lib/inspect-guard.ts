import type { RightDrawerKind } from './canvas-menus.js';

export type InspectTab = 'tweaks' | 'code' | 'audit';

export type InspectDiscardIntent =
  | { kind: 'close' }
  | { kind: 'switch-artboard'; artboardId: string | null }
  | { kind: 'switch-drawer'; drawer: RightDrawerKind }
  | { kind: 'switch-tab'; tab: InspectTab }
  | { kind: 'switch-board'; boardId: string };

/**
 * Pure state-transition predicate for Inspect's inline `DiscardGuard` (AC-4).
 * Exempts `tweaks` <-> `audit` tab switches so unsaved Tweaks drafts survive
 * while inspecting contrast audit fixes.
 */
export function requiresInspectDiscardGuard(params: {
  rightDrawer: RightDrawerKind;
  currentTab: InspectTab;
  tweaksDirty: boolean;
  codeDirty: boolean;
  intent: InspectDiscardIntent;
}): boolean {
  const { rightDrawer, currentTab, tweaksDirty, codeDirty, intent } = params;
  if (rightDrawer !== 'artboard-inspect') {
    return false;
  }

  if (intent.kind === 'switch-tab') {
    if (intent.tab === currentTab) {
      return false;
    }
    if (
      (currentTab === 'tweaks' && intent.tab === 'audit') ||
      (currentTab === 'audit' && intent.tab === 'tweaks')
    ) {
      return false;
    }
    if (currentTab === 'code') {
      return codeDirty;
    }
    return false;
  }

  return tweaksDirty || codeDirty;
}
