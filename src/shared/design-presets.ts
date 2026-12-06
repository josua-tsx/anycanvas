import type { DesignPreset } from './types.js';

/**
 * Palette-free Output-Type structural blueprints used strictly as a starting-from-scratch fallback
 * when neither a codebase scan, attached/chat references, nor a decided artboard supplies tokens.
 */
export const DESIGN_PRESETS: readonly DesignPreset[] = [
  {
    id: 'web-app',
    name: 'Web App',
    summary:
      'Desktop application shell rhythm, 12-column workspace grid, compact control radii, and tabular data hierarchy.',
    defaultViewport: 'desktop',
    defaultHeight: 800,
    designMd: `# Web App Output-Type Blueprint

## Structure & Viewport
- Target desktop workspace (\`1280x800\`): persistent navigation rail or top utility bar, primary content grid, and clear status/action regions.
- Establish domain colors and brand voice from your codebase, attached references, or prompt direction — this blueprint intentionally ships no canned palette.

## Typography & Scale
- Display & section headings: \`Plus Jakarta Sans\` (or your brand font) at \`>= 1.25x\` scale over \`14px\` body UI.
- Metrics, IDs, and tabular columns: \`JetBrains Mono\` with \`font-variant-numeric: tabular-nums\`.

## Layout Rhythm & Craft
- Keep spacing on the \`--space-unit\` (\`8px\`) scale with crisp \`1px\` structural dividers and balanced viewport fill (\`>= 45%\`).
- Define semantic \`:root\` color variables for surfaces, ink, borders, and primary actions before styling components.`,
    tokensCss: `:root {
  --font-display: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --type-scale-ratio: 1.333;
  --text-body: 14px;
  --text-heading: 24px;
  --space-unit: 8px;
  --space-section: 24px;
  --space-card: 16px;
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --grid-columns: 12;
  --grid-gap: 16px;
}`,
  },
  {
    id: 'mobile-app',
    name: 'Mobile App',
    summary:
      'Single-column 390px touch-first viewport, >= 44px interactive targets, and thumb-zone primary action rhythm.',
    defaultViewport: 'mobile',
    defaultHeight: 844,
    designMd: `# Mobile App Output-Type Blueprint

## Structure & Viewport
- Target mobile viewport (\`390x844\`): single-column stack with generous outer gutters (\`16px\`–\`20px\`), sticky header/tab bar, and thumb-zone primary actions.
- Derive brand colors and contrast directly from your codebase, attached references, or prompt — no canned palette is imposed.

## Typography & Scale
- UI & headings: \`Plus Jakarta Sans\` with \`15px\`–\`16px\` readable body and clear \`>= 1.35x\` screen-title contrast.
- Balances, counts, and timestamps: \`JetBrains Mono\` (\`tabular-nums\`).

## Layout Rhythm & Craft
- Enforce \`>= 44px\` touch target heights and avoid multi-column cramping or horizontal overflow.
- Define semantic \`:root\` surface, ink, and action color variables before building views.`,
    tokensCss: `:root {
  --font-display: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --type-scale-ratio: 1.35;
  --text-body: 15px;
  --text-heading: 26px;
  --space-unit: 8px;
  --space-section: 20px;
  --space-card: 16px;
  --touch-target-min: 44px;
  --radius-sm: 8px;
  --radius-md: 14px;
  --radius-lg: 20px;
  --grid-columns: 4;
  --grid-gap: 12px;
}`,
  },
  {
    id: 'landing-page',
    name: 'Landing Page',
    summary:
      'Editorial hero-to-proof vertical cadence, strong display scale ratio, and generous section breathing room.',
    defaultViewport: 'desktop',
    defaultHeight: 900,
    designMd: `# Landing Page Output-Type Blueprint

## Structure & Viewport
- Target desktop marketing/product canvas (\`1280x900\`): focused hero lockup above the fold, proof/feature band, and conversion CTA without empty vertical voids.
- Supply brand surfaces, ink polarity, and accents from your codebase, references, or prompt direction.

## Typography & Scale
- Pair expressive display headlines (\`Instrument Serif\` or \`Plus Jakarta Sans\`) at \`>= 2.0x\` body size with scannable \`16px\` body copy.
- Keep line lengths comfortable (\`55ch\`–\`68ch\`).

## Layout Rhythm & Craft
- Use deliberate section spacing (\`48px\`–\`72px\`) on the \`8px\` grid, real domain copy (zero lorem ipsum), and descriptive \`alt\` text on every image.
- Declare semantic \`:root\` color variables before authoring sections.`,
    tokensCss: `:root {
  --font-display: "Instrument Serif", Georgia, serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --type-scale-ratio: 1.5;
  --text-body: 16px;
  --text-heading: 48px;
  --space-unit: 8px;
  --space-section: 56px;
  --space-card: 24px;
  --radius-sm: 6px;
  --radius-md: 12px;
  --radius-lg: 18px;
  --grid-columns: 12;
  --grid-gap: 24px;
}`,
  },
  {
    id: 'slide-deck',
    name: 'Slide Deck',
    summary:
      '16:9 presentation frame (1280x720) with high-impact typographic hierarchy, sparse focal density, and crisp margins.',
    defaultViewport: 'desktop',
    defaultHeight: 720,
    designMd: `# Slide Deck Output-Type Blueprint

## Structure & Viewport
- Target 16:9 presentation slide (\`1280x720\`): one clear narrative takeaway per frame, balanced focal anchor, and zero vertical scrolling overflow.
- Apply brand colors and mood from your codebase, attached deck/PDF references, or prompt direction.

## Typography & Scale
- High-contrast presentation hierarchy: bold \`40px+\` slide thesis over \`18px\`–\`20px\` supporting points and \`JetBrains Mono\` callout figures.
- Avoid dense prose paragraphs; favor concise visual comparisons and structured metrics.

## Layout Rhythm & Craft
- Maintain generous perimeter safe margins (\`48px\`) and clean grid alignment across every slide frame.
- Define semantic \`:root\` color tokens for slide canvas, text, and highlight accents.`,
    tokensCss: `:root {
  --font-display: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --type-scale-ratio: 1.6;
  --text-body: 18px;
  --text-heading: 44px;
  --space-unit: 8px;
  --space-section: 48px;
  --space-card: 24px;
  --radius-sm: 4px;
  --radius-md: 10px;
  --radius-lg: 16px;
  --grid-columns: 12;
  --grid-gap: 24px;
}`,
  },
] as const;

export function getDesignPreset(presetId: string): DesignPreset | null {
  return DESIGN_PRESETS.find((p) => p.id === presetId) ?? null;
}
