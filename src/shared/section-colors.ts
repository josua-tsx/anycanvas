export const SECTION_COLOR_IDS = ['sky', 'slate', 'mint', 'amber', 'rose', 'violet'] as const;

export type SectionColorId = (typeof SECTION_COLOR_IDS)[number];

export const DEFAULT_SECTION_COLOR: SectionColorId = 'sky';

export interface SectionColorThemeTokens {
  /** Subtle section container background tint. */
  tint: string;
  /** Section container & pill border color. */
  border: string;
  /** Soft badge/pill accent background. */
  soft: string;
  /** Icon and text accent meeting WCAG AA (>= 4.5:1) against theme surfaces. */
  accent: string;
  /** Solid swatch color for the 6-swatch picker button. */
  swatch: string;
}

export interface SectionColorDefinition {
  id: SectionColorId;
  label: string;
  light: SectionColorThemeTokens;
  dark: SectionColorThemeTokens;
}

export const SECTION_COLOR_PALETTE: readonly SectionColorDefinition[] = [
  {
    id: 'sky',
    label: 'Sky',
    light: {
      tint: 'rgba(14, 165, 233, 0.05)',
      border: 'rgba(3, 105, 161, 0.36)',
      soft: 'rgba(14, 165, 233, 0.12)',
      accent: '#0369a1',
      swatch: '#0284c7',
    },
    dark: {
      tint: 'rgba(14, 165, 233, 0.08)',
      border: 'rgba(56, 189, 248, 0.42)',
      soft: 'rgba(56, 189, 248, 0.15)',
      accent: '#38bdf8',
      swatch: '#38bdf8',
    },
  },
  {
    id: 'slate',
    label: 'Slate',
    light: {
      tint: 'rgba(100, 116, 139, 0.06)',
      border: 'rgba(71, 85, 105, 0.34)',
      soft: 'rgba(100, 116, 139, 0.14)',
      accent: '#334155',
      swatch: '#64748b',
    },
    dark: {
      tint: 'rgba(148, 163, 184, 0.08)',
      border: 'rgba(148, 163, 184, 0.38)',
      soft: 'rgba(148, 163, 184, 0.15)',
      accent: '#cbd5e1',
      swatch: '#94a3b8',
    },
  },
  {
    id: 'mint',
    label: 'Mint',
    light: {
      tint: 'rgba(16, 185, 129, 0.055)',
      border: 'rgba(4, 120, 87, 0.34)',
      soft: 'rgba(16, 185, 129, 0.13)',
      accent: '#047857',
      swatch: '#059669',
    },
    dark: {
      tint: 'rgba(16, 185, 129, 0.08)',
      border: 'rgba(52, 211, 153, 0.38)',
      soft: 'rgba(52, 211, 153, 0.15)',
      accent: '#34d399',
      swatch: '#34d399',
    },
  },
  {
    id: 'amber',
    label: 'Amber',
    light: {
      tint: 'rgba(245, 158, 11, 0.06)',
      border: 'rgba(180, 83, 9, 0.34)',
      soft: 'rgba(245, 158, 11, 0.14)',
      accent: '#b45309',
      swatch: '#d97706',
    },
    dark: {
      tint: 'rgba(245, 158, 11, 0.08)',
      border: 'rgba(251, 191, 36, 0.38)',
      soft: 'rgba(251, 191, 36, 0.15)',
      accent: '#fbbf24',
      swatch: '#fbbf24',
    },
  },
  {
    id: 'rose',
    label: 'Rose',
    light: {
      tint: 'rgba(244, 63, 94, 0.055)',
      border: 'rgba(190, 18, 60, 0.32)',
      soft: 'rgba(244, 63, 94, 0.12)',
      accent: '#be123c',
      swatch: '#e11d48',
    },
    dark: {
      tint: 'rgba(244, 63, 94, 0.08)',
      border: 'rgba(251, 113, 133, 0.38)',
      soft: 'rgba(251, 113, 133, 0.15)',
      accent: '#fb7185',
      swatch: '#fb7185',
    },
  },
  {
    id: 'violet',
    label: 'Violet',
    light: {
      tint: 'rgba(139, 92, 246, 0.055)',
      border: 'rgba(109, 40, 217, 0.32)',
      soft: 'rgba(139, 92, 246, 0.12)',
      accent: '#6d28d9',
      swatch: '#7c3aed',
    },
    dark: {
      tint: 'rgba(139, 92, 246, 0.09)',
      border: 'rgba(167, 139, 250, 0.4)',
      soft: 'rgba(167, 139, 250, 0.16)',
      accent: '#c4b5fd',
      swatch: '#a78bfa',
    },
  },
] as const;

const SECTION_COLOR_BY_ID = new Map<SectionColorId, SectionColorDefinition>(
  SECTION_COLOR_PALETTE.map((entry) => [entry.id, entry]),
);

/**
 * Normalizes a persisted section color string to a valid calm palette ID.
 * Unrecognized, empty, or legacy hex color strings fall back cleanly to `sky`.
 */
export function normalizeSectionColor(value: string | null | undefined): SectionColorId {
  if (typeof value !== 'string') {
    return DEFAULT_SECTION_COLOR;
  }
  const normalized = value.trim().toLowerCase() as SectionColorId;
  return SECTION_COLOR_BY_ID.has(normalized) ? normalized : DEFAULT_SECTION_COLOR;
}

export function getSectionColorDefinition(
  value: string | null | undefined,
): SectionColorDefinition {
  const id = normalizeSectionColor(value);
  return SECTION_COLOR_BY_ID.get(id)!;
}

export function getSectionColorTokens(
  value: string | null | undefined,
  theme: 'light' | 'dark',
): SectionColorThemeTokens & { id: SectionColorId; label: string } {
  const def = getSectionColorDefinition(value);
  return {
    id: def.id,
    label: def.label,
    ...def[theme],
  };
}
