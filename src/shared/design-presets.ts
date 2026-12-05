import type { DesignPreset } from './types.js';

export const DESIGN_PRESETS: readonly DesignPreset[] = [
  {
    id: 'editorial-print',
    name: 'Editorial Print',
    summary: 'Warm newsprint paper, Instrument Serif headlines, ink rules, and calm column rhythm.',
    designMd: `# Editorial Print Design System

## Direction
High-craft long-form publication and brand storytelling aesthetic inspired by tactile print journals.

## Typography
- Display / Headings: \`Instrument Serif\`, high contrast, tight tracking (\`-0.02em\`).
- Body / UI Controls: \`Plus Jakarta Sans\`, generous \`1.6\` line-height.
- Metadata / Captions / Tabular numbers: \`JetBrains Mono\`.

## Layout & Anti-Slop Rules
- Use asymmetric editorial grids, hairline borders (\`1px solid var(--oc-border)\`), and restrained whitespace instead of floating rounded cards with heavy drop shadows.
- Never use purple/indigo gradients, unprompted glassmorphism, or placeholder lorem ipsum.
- Color everything via semantic \`:root\` CSS variables (\`--surface-canvas\`, \`--ink-primary\`, \`--accent-primary\`).`,
    tokensCss: `:root {
  --font-display: "Instrument Serif", Georgia, serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --surface-canvas: #f7f4ee;
  --surface-elevated: #fffdf9;
  --surface-subtle: #ede8de;
  --ink-primary: #1a1816;
  --ink-muted: #5f5952;
  --oc-border: #d8d0c4;
  --accent-primary: #9f2d20;
  --accent-ink: #fffaf5;
  --radius-sm: 2px;
  --radius-md: 4px;
  --space-unit: 8px;
}`,
  },
  {
    id: 'swiss-technical',
    name: 'Swiss Technical',
    summary: 'Crisp monochrome grid discipline, Plus Jakarta Sans hierarchy, and surgical vermilion accents.',
    designMd: `# Swiss Technical Design System

## Direction
International Typographic Style built for developer tools, hardware dashboards, and technical specs.

## Typography
- Display & UI: \`Plus Jakarta Sans\` with strong weight contrast (400 vs 700).
- Telemetry & IDs: \`JetBrains Mono\` with \`font-variant-numeric: tabular-nums\`.

## Layout & Anti-Slop Rules
- Anchor sections on explicit 12-column grid lines with crisp 1px dividers rather than decorative gradients or blurry blobs.
- Keep radii sharp (\`4px\` max) and reserve \`--accent-primary\` strictly for primary actions and active states.
- Use realistic domain telemetry instead of fake placeholder metrics.`,
    tokensCss: `:root {
  --font-display: "Plus Jakarta Sans", sans-serif;
  --font-sans: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;
  --surface-canvas: #f5f5f3;
  --surface-elevated: #ffffff;
  --surface-subtle: #eaeae6;
  --ink-primary: #111111;
  --ink-muted: #525252;
  --oc-border: #d4d4ce;
  --accent-primary: #d9381e;
  --accent-ink: #ffffff;
  --radius-sm: 2px;
  --radius-md: 4px;
  --space-unit: 8px;
}`,
  },
  {
    id: 'warm-studio-craft',
    name: 'Warm Studio Craft',
    summary: 'Earthy charcoal and sand palette with serif accents and tactile studio warmth.',
    designMd: `# Warm Studio Craft Design System

## Direction
Focused creative workspace aesthetic combining warm neutral surfaces, serif editorial callouts, and clear hierarchy.

## Typography
- Editorial accents & titles: \`Instrument Serif\`.
- Interactive UI & labels: \`Plus Jakarta Sans\`.
- Code, dimensions, & shortcuts: \`JetBrains Mono\`.

## Layout & Anti-Slop Rules
- Prefer subtle tonal surface steps (\`--surface-canvas\` vs \`--surface-elevated\`) over heavy drop shadows.
- Avoid generic SaaS 3-card hero clones and never hardcode hex colors outside \`:root\`.`,
    tokensCss: `:root {
  --font-display: "Instrument Serif", Georgia, serif;
  --font-sans: "Plus Jakarta Sans", sans-serif;
  --font-mono: "JetBrains Mono", monospace;
  --surface-canvas: #161311;
  --surface-elevated: #211c18;
  --surface-subtle: #2b241f;
  --ink-primary: #f2ece4;
  --ink-muted: #b0a496;
  --oc-border: #3a312a;
  --accent-primary: #e06d2b;
  --accent-ink: #ffffff;
  --radius-sm: 6px;
  --radius-md: 10px;
  --space-unit: 8px;
}`,
  },
  {
    id: 'dense-data-terminal',
    name: 'Dense Data Terminal',
    summary: 'High-density dark observability UI with JetBrains Mono numbers and high-contrast status bands.',
    designMd: `# Dense Data Terminal Design System

## Direction
Information-dense trading, observability, and operations console optimized for fast scanning.

## Typography
- Primary UI: \`Plus Jakarta Sans\` at compact sizes (\`13px\`–\`14px\`).
- Tables, timestamps, logs, KPIs: \`JetBrains Mono\`.

## Layout & Anti-Slop Rules
- Pack meaningful tabular rows and sparklines cleanly; never pad screens with empty hero banners.
- Maintain WCAG AA contrast (\`>= 4.5:1\`) on all muted labels and dark-surface badges.`,
    tokensCss: `:root {
  --font-display: "Plus Jakarta Sans", sans-serif;
  --font-sans: "Plus Jakarta Sans", sans-serif;
  --font-mono: "JetBrains Mono", monospace;
  --surface-canvas: #0b0f14;
  --surface-elevated: #121820;
  --surface-subtle: #1a222d;
  --ink-primary: #e6edf5;
  --ink-muted: #93a1b5;
  --oc-border: #25303f;
  --accent-primary: #14b8a6;
  --accent-ink: #042f2e;
  --radius-sm: 4px;
  --radius-md: 6px;
  --space-unit: 6px;
}`,
  },
  {
    id: 'soft-consumer-mobile',
    name: 'Soft Consumer Mobile',
    summary: 'Friendly daylight surfaces, deep forest emerald actions, and approachable touch-first rhythm.',
    designMd: `# Soft Consumer Mobile Design System

## Direction
Calm consumer fintech/wellness experience with generous touch targets (\`>= 44px\`) and clear single-column focus.

## Typography
- Headings & body: \`Plus Jakarta Sans\`.
- Balances & card numbers: \`JetBrains Mono\`.

## Layout & Anti-Slop Rules
- Keep one primary action per viewport; avoid cluttered multi-color gradients or tiny unreadable captions.
- Reference \`:root\` variables for all backgrounds, text, and borders.`,
    tokensCss: `:root {
  --font-display: "Plus Jakarta Sans", sans-serif;
  --font-sans: "Plus Jakarta Sans", sans-serif;
  --font-mono: "JetBrains Mono", monospace;
  --surface-canvas: #f3f7f5;
  --surface-elevated: #ffffff;
  --surface-subtle: #e4ede9;
  --ink-primary: #10211a;
  --ink-muted: #4b6358;
  --oc-border: #cfe0d8;
  --accent-primary: #15803d;
  --accent-ink: #ffffff;
  --radius-sm: 10px;
  --radius-md: 16px;
  --space-unit: 8px;
}`,
  },
  {
    id: 'mono-brutalist',
    name: 'Mono Brutalist',
    summary: 'Zero-radius high-contrast stark black/white surfaces, 1.5px solid rules, and JetBrains Mono voice.',
    designMd: `# Mono Brutalist Design System

## Direction
Unapologetically direct utilitarian aesthetic with zero gradients, zero blur, and sharp structural borders.

## Typography
- Primary UI & headings: \`JetBrains Mono\` paired with \`Plus Jakarta Sans\` for long copy.

## Layout & Anti-Slop Rules
- Use solid \`1px\`/\`2px\` structural borders and stark ink inversion for active states instead of soft shadows or rounded pills.
- Keep contrast crisp (\`#0d0d0d\` on \`#ffffff\` or \`#f4ff52\` accent highlights).`,
    tokensCss: `:root {
  --font-display: "JetBrains Mono", monospace;
  --font-sans: "Plus Jakarta Sans", sans-serif;
  --font-mono: "JetBrains Mono", monospace;
  --surface-canvas: #fafafa;
  --surface-elevated: #ffffff;
  --surface-subtle: #ececec;
  --ink-primary: #0d0d0d;
  --ink-muted: #4a4a4a;
  --oc-border: #0d0d0d;
  --accent-primary: #111111;
  --accent-ink: #f4ff52;
  --radius-sm: 0px;
  --radius-md: 0px;
  --space-unit: 8px;
}`,
  },
] as const;

export function getDesignPreset(presetId: string): DesignPreset | null {
  return DESIGN_PRESETS.find((p) => p.id === presetId) ?? null;
}
