import type { CssTokenEntry } from '../../shared/types.js';

export type TweakTokenCategory = 'Typography' | 'Colors' | 'Spacing & Radius' | 'Other';

export const TWEAK_CATEGORY_ORDER: readonly TweakTokenCategory[] = [
  'Typography',
  'Colors',
  'Spacing & Radius',
  'Other',
];

export interface HumanizedTokenMeta {
  title: string;
  description: string;
  category: TweakTokenCategory;
  isFont: boolean;
}

export interface FontPresetOption {
  label: string;
  value: string;
}

export const COMMON_FONT_PRESETS: readonly FontPresetOption[] = [
  { label: 'Plus Jakarta Sans', value: '"Plus Jakarta Sans", -apple-system, sans-serif' },
  { label: 'Inter', value: '"Inter", -apple-system, sans-serif' },
  { label: 'DM Sans', value: '"DM Sans", -apple-system, sans-serif' },
  { label: 'Space Grotesk', value: '"Space Grotesk", -apple-system, sans-serif' },
  { label: 'Instrument Serif', value: '"Instrument Serif", Georgia, serif' },
  { label: 'Newsreader', value: '"Newsreader", Georgia, serif' },
  { label: 'Playfair Display', value: '"Playfair Display", Georgia, serif' },
  { label: 'JetBrains Mono', value: '"JetBrains Mono", ui-monospace, monospace' },
  { label: 'System UI', value: 'system-ui, -apple-system, sans-serif' },
];

const KNOWN_TOKENS: Record<
  string,
  { title: string; description: string; category?: TweakTokenCategory }
> = {
  '--font-display': {
    title: 'Heading font',
    description: 'Typeface for hero headlines and display titles.',
    category: 'Typography',
  },
  '--font-heading': {
    title: 'Heading font',
    description: 'Typeface for section titles and headings.',
    category: 'Typography',
  },
  '--font-serif': {
    title: 'Editorial serif',
    description: 'Serif typeface for feature headlines and pull quotes.',
    category: 'Typography',
  },
  '--font-body': {
    title: 'Body font',
    description: 'Primary typeface for paragraphs and UI copy.',
    category: 'Typography',
  },
  '--font-sans': {
    title: 'Interface font',
    description: 'Clean sans-serif typeface for labels and copy.',
    category: 'Typography',
  },
  '--font-mono': {
    title: 'Monospace font',
    description: 'Fixed-width typeface for code, shortcuts, and metrics.',
    category: 'Typography',
  },
  '--font-scale': {
    title: 'Type scale',
    description: 'Global multiplier for text sizes across the screen.',
    category: 'Typography',
  },
  '--brand': {
    title: 'Brand color',
    description: 'Primary accent for buttons, links, and active states.',
    category: 'Colors',
  },
  '--accent': {
    title: 'Accent color',
    description: 'Highlight color for interactive emphasis and badges.',
    category: 'Colors',
  },
  '--primary': {
    title: 'Primary color',
    description: 'Main interactive color for key calls to action.',
    category: 'Colors',
  },
  '--bg': {
    title: 'Page background',
    description: 'Base canvas backdrop behind cards and sections.',
    category: 'Colors',
  },
  '--surface': {
    title: 'Card surface',
    description: 'Elevated background for cards, sheets, and panels.',
    category: 'Colors',
  },
  '--surface-2': {
    title: 'Secondary surface',
    description: 'Subtle inset background for inputs and tracks.',
    category: 'Colors',
  },
  '--ink': {
    title: 'Primary text',
    description: 'Main foreground ink for headings and body text.',
    category: 'Colors',
  },
  '--text': {
    title: 'Primary text',
    description: 'Main foreground color for headings and copy.',
    category: 'Colors',
  },
  '--ink-muted': {
    title: 'Muted text',
    description: 'Secondary color for captions and helper copy.',
    category: 'Colors',
  },
  '--text-muted': {
    title: 'Muted text',
    description: 'Secondary color for metadata and descriptions.',
    category: 'Colors',
  },
  '--border': {
    title: 'Border stroke',
    description: 'Subtle divider and card outline color.',
    category: 'Colors',
  },
  '--radius': {
    title: 'Corner radius',
    description: 'Roundness applied to cards, inputs, and buttons.',
    category: 'Spacing & Radius',
  },
  '--radius-sm': {
    title: 'Small radius',
    description: 'Corner roundness for chips, tags, and compact buttons.',
    category: 'Spacing & Radius',
  },
  '--radius-lg': {
    title: 'Large radius',
    description: 'Corner roundness for modals and large containers.',
    category: 'Spacing & Radius',
  },
  '--gap': {
    title: 'Layout gap',
    description: 'Spacing rhythm between adjacent cards and blocks.',
    category: 'Spacing & Radius',
  },
  '--spacing': {
    title: 'Base spacing',
    description: 'Core spacing unit for padding and layout rhythm.',
    category: 'Spacing & Radius',
  },
};

function toTitleCase(slug: string): string {
  return slug
    .replace(/^--+/, '')
    .replace(/^(oc|ds|ui|theme|color)-/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      if (word.toLowerCase() === 'bg') return 'Background';
      if (word.toLowerCase() === 'fg') return 'Foreground';
      if (word.toLowerCase() === 'sm') return 'Small';
      if (word.toLowerCase() === 'md') return 'Medium';
      if (word.toLowerCase() === 'lg') return 'Large';
      if (word.toLowerCase() === 'xl') return 'Extra Large';
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function isFontFamilyToken(token: Pick<CssTokenEntry, 'name' | 'value' | 'kind'>): boolean {
  const lowerName = token.name.toLowerCase();
  if (/(size|scale|weight|line|height|tracking|spacing)/.test(lowerName)) {
    return false;
  }
  if (
    /(font|typeface|family)/.test(lowerName) &&
    token.kind !== 'length' &&
    token.kind !== 'number'
  ) {
    return true;
  }
  const lowerVal = token.value.toLowerCase();
  return (
    token.kind === 'string' &&
    /(sans-serif|serif|monospace|system-ui|ui-sans-serif|ui-monospace)/.test(lowerVal)
  );
}

export function extractPrimaryFontName(value: string): string {
  const first = value.split(',')[0]?.trim() ?? '';
  return first.replace(/^["']|["']$/g, '').trim() || value.trim();
}

export function humanizeCssToken(token: CssTokenEntry): HumanizedTokenMeta {
  const lowerName = token.name.toLowerCase();
  const isFont = isFontFamilyToken(token);
  const exact = KNOWN_TOKENS[lowerName];
  if (exact) {
    return {
      title: exact.title,
      description: exact.description,
      category: exact.category ?? inferCategory(token, isFont),
      isFont,
    };
  }

  const category = inferCategory(token, isFont);
  const title = toTitleCase(token.name) || token.name;

  let description = 'Custom CSS variable controlling this screen.';
  if (isFont) {
    description = `Font stack currently using ${extractPrimaryFontName(token.value)}.`;
  } else if (category === 'Typography') {
    description = 'Controls typography sizing, scale, or rhythm.';
  } else if (category === 'Colors') {
    description = 'Color swatch applied wherever this token is referenced.';
  } else if (category === 'Spacing & Radius') {
    description = /(radius|round)/.test(lowerName)
      ? 'Controls corner roundness on surfaces and controls.'
      : 'Controls padding, gap, or layout spacing.';
  }

  return { title, description, category, isFont };
}

function inferCategory(token: CssTokenEntry, isFont: boolean): TweakTokenCategory {
  const lower = token.name.toLowerCase();
  if (isFont || /(font|text-size|type|leading|tracking|line-height)/.test(lower)) {
    return 'Typography';
  }
  if (
    token.kind === 'color' ||
    /(color|bg|surface|ink|brand|accent|border|stroke|fill|shadow)/.test(lower)
  ) {
    return 'Colors';
  }
  if (
    token.kind === 'length' ||
    /(radius|round|space|spacing|gap|pad|padding|margin|width|height|gutter)/.test(lower)
  ) {
    return 'Spacing & Radius';
  }
  return 'Other';
}

export function groupTokensByCategory(tokens: readonly CssTokenEntry[]): Array<{
  category: TweakTokenCategory;
  items: Array<{ token: CssTokenEntry; meta: HumanizedTokenMeta }>;
}> {
  const buckets = new Map<
    TweakTokenCategory,
    Array<{ token: CssTokenEntry; meta: HumanizedTokenMeta }>
  >();
  for (const cat of TWEAK_CATEGORY_ORDER) {
    buckets.set(cat, []);
  }
  for (const token of tokens) {
    const meta = humanizeCssToken(token);
    buckets.get(meta.category)!.push({ token, meta });
  }
  return TWEAK_CATEGORY_ORDER.map((category) => ({
    category,
    items: buckets.get(category) ?? [],
  })).filter((group) => group.items.length > 0);
}
