export const BOARD_CARD_TINT_PALETTE = [
  '#2f6b4f',
  '#2563eb',
  '#c2410c',
  '#4338ca',
  '#be185d',
  '#0d9488',
  '#b45309',
  '#0284c7',
] as const;

export interface BoardPreviewPalette {
  bg: string;
  surface: string;
  accent: string;
  text: string;
  border: string;
}

const DEFAULT_PALETTE: BoardPreviewPalette = {
  bg: 'var(--oc-surface-2)',
  surface: 'var(--oc-surface)',
  accent: 'var(--oc-brand)',
  text: 'var(--oc-text-muted)',
  border: 'var(--oc-border)',
};

function findCssVar(tokensCss: string, names: readonly string[]): string | null {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`${escaped}\\s*:\\s*([^;}{]+)`).exec(tokensCss);
    const val = match?.[1]?.trim();
    if (val) {
      return val;
    }
  }
  return null;
}

/**
 * Extracts deterministic preview swatches from a board's `:root` tokensCss,
 * falling back to studio semantic surface tokens when none are declared.
 */
export function extractBoardPreviewPalette(tokensCss: string): BoardPreviewPalette {
  if (!tokensCss.trim()) {
    return DEFAULT_PALETTE;
  }
  return {
    bg:
      findCssVar(tokensCss, ['--bg', '--oc-bg', '--background', '--surface-bg']) ??
      DEFAULT_PALETTE.bg,
    surface:
      findCssVar(tokensCss, ['--surface', '--oc-surface', '--card', '--panel']) ??
      DEFAULT_PALETTE.surface,
    accent:
      findCssVar(tokensCss, ['--accent', '--primary', '--oc-brand', '--brand']) ??
      DEFAULT_PALETTE.accent,
    text: findCssVar(tokensCss, ['--text', '--fg', '--oc-text']) ?? DEFAULT_PALETTE.text,
    border: findCssVar(tokensCss, ['--border', '--oc-border']) ?? DEFAULT_PALETTE.border,
  };
}
