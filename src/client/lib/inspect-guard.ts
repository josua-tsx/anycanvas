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
 * Code tab is read-only so only `tweaksDirty` requires guarding on non-tab exits.
 */
export function requiresInspectDiscardGuard(params: {
  rightDrawer: RightDrawerKind;
  currentTab: InspectTab;
  tweaksDirty: boolean;
  intent: InspectDiscardIntent;
}): boolean {
  const { rightDrawer, tweaksDirty, intent } = params;
  if (rightDrawer !== 'artboard-inspect') {
    return false;
  }

  if (intent.kind === 'switch-tab') {
    return false;
  }

  return tweaksDirty;
}
