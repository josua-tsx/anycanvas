import type { DesignSkill, DesignSkillId } from './types.js';

const SKILL_IDS: readonly DesignSkillId[] = [
  'neutral',
  'apple-hig',
  'precision-saas',
  'editorial-swiss',
  'warm-craft',
  'bold-brutalist',
  'mobile-native',
];

export function isDesignSkillId(value: string): value is DesignSkillId {
  return (SKILL_IDS as readonly string[]).includes(value);
}

function skill(
  partial: Omit<DesignSkill, 'skillMode'> & { skillMode?: DesignSkill['skillMode'] },
): DesignSkill {
  return {
    skillMode: partial.id === 'neutral' ? 'neutral' : 'curated',
    ...partial,
  };
}

export const DESIGN_SKILLS: readonly DesignSkill[] = [
  skill({
    id: 'neutral',
    name: 'Neutral (Use My Own Skill)',
    summary:
      'Keep your own tokens, DESIGN.md, and agent skill. Open Canvas adds no aesthetic rules.',
    palettePreview: ['#111318', '#f7f8fa', '#0369a1'],
    fontPairing: 'Your fonts',
    defaultViewport: 'desktop',
    defaultHeight: 800,
    designMd: '',
    tokensCss: '',
  }),
  skill({
    id: 'apple-hig',
    name: 'Apple HIG / Liquid Craft',
    summary: 'Translucent surfaces, SF-like geometry, and restrained system chrome.',
    palettePreview: ['#f5f5f7', '#1d1d1f', '#0071e3', '#d2d2d7'],
    fontPairing: 'Plus Jakarta Sans / JetBrains Mono',
    defaultViewport: 'desktop',
    defaultHeight: 800,
    designMd: `# Apple HIG / Liquid Craft

## Structure & Viewport
- Desktop or iOS-native chrome: grouped insets, large titles, and hairline separators.
- Prefer translucent bars over heavy boxes. Subtle \`backdrop-filter\` is allowed; neon glow is not.

## Typography & Color
- UI: \`Plus Jakarta Sans\`. Numerals: \`JetBrains Mono\` with tabular numbers.
- Surfaces stay near-white or near-black. Accent is system blue, used sparingly for primary actions.

## Craft
- Corner radii 10–14px. Spacing on an 8px grid. No decorative mini-dots or purple gradients.`,
    tokensCss: `:root {
  --surface: #f5f5f7;
  --surface-2: #ffffff;
  --ink: #1d1d1f;
  --ink-muted: #6e6e73;
  --accent: #0071e3;
  --border: #d2d2d7;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-display: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --radius-md: 12px;
  --space-unit: 8px;
}`,
  }),
  skill({
    id: 'precision-saas',
    name: 'Precision SaaS',
    summary: 'Dense product UI, tabular metrics, and calm enterprise surfaces.',
    palettePreview: ['#0f172a', '#f8fafc', '#0369a1', '#e2e8f0'],
    fontPairing: 'DM Sans / IBM Plex Mono',
    defaultViewport: 'desktop',
    defaultHeight: 800,
    designMd: `# Precision SaaS

## Structure & Viewport
- Desktop workspace: left nav or top utility bar, data tables, and clear page titles.
- Prioritize scanability. Metrics sit in cards with labels above tabular values.

## Typography & Color
- UI: \`DM Sans\`. Metrics: \`IBM Plex Mono\` tabular-nums.
- Ink on cool gray. Primary action is sky \`#0369a1\`. No marketing gradients.

## Craft
- 8px grid, 6–8px radii on controls, 12px on cards. Keep density high without crowding.`,
    tokensCss: `:root {
  --surface: #f8fafc;
  --surface-2: #ffffff;
  --ink: #0f172a;
  --ink-muted: #475569;
  --accent: #0369a1;
  --border: #e2e8f0;
  --font-sans: "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-display: "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --radius-md: 8px;
  --space-unit: 8px;
}`,
  }),
  skill({
    id: 'editorial-swiss',
    name: 'Editorial / Swiss Print',
    summary: 'Asymmetric type hierarchy, generous whitespace, and print-led contrast.',
    palettePreview: ['#111111', '#f4f1ea', '#b42318', '#d6d0c4'],
    fontPairing: 'Newsreader / Plus Jakarta Sans',
    defaultViewport: 'desktop',
    defaultHeight: 900,
    designMd: `# Editorial / Swiss Print

## Structure & Viewport
- Magazine or article canvas: strong column rhythm, oversized display type, sparse chrome.
- Let whitespace carry hierarchy. Avoid card grids of equal tiles.

## Typography & Color
- Display: \`Newsreader\`. UI and captions: \`Plus Jakarta Sans\`.
- Warm paper ground, near-black ink, a single red accent for rules and links.

## Craft
- Hairline rules, flush-left type, little or no drop shadow. No rounded marketing pills.`,
    tokensCss: `:root {
  --surface: #f4f1ea;
  --surface-2: #fffdf8;
  --ink: #111111;
  --ink-muted: #5c574e;
  --accent: #b42318;
  --border: #d6d0c4;
  --font-display: "Newsreader", "Instrument Serif", Georgia, serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --radius-md: 2px;
  --space-unit: 8px;
}`,
  }),
  skill({
    id: 'warm-craft',
    name: 'Warm Craft',
    summary: 'Tactile materials, serif display, and handmade product warmth.',
    palettePreview: ['#3f2a1d', '#f6efe6', '#c45c26', '#e6d5c3'],
    fontPairing: 'Fraunces / Plus Jakarta Sans',
    defaultViewport: 'desktop',
    defaultHeight: 800,
    designMd: `# Warm Craft

## Structure & Viewport
- Product or studio site: generous imagery, tactile cards, and unhurried pacing.
- Surfaces feel paper or ceramic, not glass.

## Typography & Color
- Display: \`Fraunces\`. Body: \`Plus Jakarta Sans\`.
- Cream ground, cocoa ink, clay accent. Avoid neon and icy blues.

## Craft
- Soft 16px radii, visible grain only if referenced. No decorative mini-dots.`,
    tokensCss: `:root {
  --surface: #f6efe6;
  --surface-2: #fff8f0;
  --ink: #3f2a1d;
  --ink-muted: #7a5c49;
  --accent: #c45c26;
  --border: #e6d5c3;
  --font-display: "Fraunces", "Instrument Serif", Georgia, serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --radius-md: 16px;
  --space-unit: 8px;
}`,
  }),
  skill({
    id: 'bold-brutalist',
    name: 'Bold Brutalist',
    summary: 'Hard edges, oversized type, and high-contrast poster layouts.',
    palettePreview: ['#111111', '#f4f4f0', '#111111', '#111111'],
    fontPairing: 'Space Grotesk / IBM Plex Mono',
    defaultViewport: 'desktop',
    defaultHeight: 800,
    designMd: `# Bold Brutalist

## Structure & Viewport
- Poster and landing layouts: huge type, hard columns, and visible structure.
- Use thick rules and full-bleed blocks. Avoid soft glass cards.

## Typography & Color
- Display and UI: \`Space Grotesk\`. Meta: \`IBM Plex Mono\`.
- Near-black and off-white only. Accent is the same ink, not a brand rainbow.

## Craft
- 0–2px radii. High contrast. No gradients, glows, or decorative dots.`,
    tokensCss: `:root {
  --surface: #f4f4f0;
  --surface-2: #ffffff;
  --ink: #111111;
  --ink-muted: #444444;
  --accent: #111111;
  --border: #111111;
  --font-display: "Space Grotesk", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-sans: "Space Grotesk", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --radius-md: 0px;
  --space-unit: 8px;
}`,
  }),
  skill({
    id: 'mobile-native',
    name: 'Mobile Native',
    summary: '390px touch-first stacks, 44px targets, and thumb-zone actions.',
    palettePreview: ['#0b1220', '#f7f8fa', '#2563eb', '#dbe3ef'],
    fontPairing: 'Geist Sans / IBM Plex Mono',
    defaultViewport: 'mobile',
    defaultHeight: 844,
    designMd: `# Mobile Native

## Structure & Viewport
- Target \`390x844\`: single column, sticky header or tab bar, thumb-zone primary actions.
- Keep interactive targets \`>= 44px\`. No multi-column cramping.

## Typography & Color
- UI: \`Geist Sans\`. Counts: \`IBM Plex Mono\` tabular-nums.
- Light system surface with a single blue action color.

## Craft
- 12–20px radii on sheets. 8px grid. No neon glow or desktop table density.`,
    tokensCss: `:root {
  --surface: #f7f8fa;
  --surface-2: #ffffff;
  --ink: #0b1220;
  --ink-muted: #4b5563;
  --accent: #2563eb;
  --border: #dbe3ef;
  --font-sans: "Geist Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-display: "Geist Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --touch-target-min: 44px;
  --radius-md: 14px;
  --space-unit: 8px;
}`,
  }),
];

export function getDesignSkill(skillId: string): DesignSkill | null {
  return DESIGN_SKILLS.find((skillItem) => skillItem.id === skillId) ?? null;
}
