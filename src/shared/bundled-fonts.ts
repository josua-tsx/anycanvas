export interface BundledFontFaceDef {
  family: string;
  weight: string;
  style: 'normal' | 'italic';
  filename: string;
  packageRelativePath: string;
}

export const BUNDLED_FONT_FACES: readonly BundledFontFaceDef[] = [
  {
    family: 'Plus Jakarta Sans',
    weight: '400',
    style: 'normal',
    filename: 'plus-jakarta-sans-latin-400-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-400-normal.woff2',
  },
  {
    family: 'Plus Jakarta Sans',
    weight: '500',
    style: 'normal',
    filename: 'plus-jakarta-sans-latin-500-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-500-normal.woff2',
  },
  {
    family: 'Plus Jakarta Sans',
    weight: '600',
    style: 'normal',
    filename: 'plus-jakarta-sans-latin-600-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-600-normal.woff2',
  },
  {
    family: 'Plus Jakarta Sans',
    weight: '700',
    style: 'normal',
    filename: 'plus-jakarta-sans-latin-700-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-700-normal.woff2',
  },
  {
    family: 'Instrument Serif',
    weight: '400',
    style: 'normal',
    filename: 'instrument-serif-latin-400-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
  },
  {
    family: 'Instrument Serif',
    weight: '400',
    style: 'italic',
    filename: 'instrument-serif-latin-400-italic.woff2',
    packageRelativePath:
      'node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2',
  },
  {
    family: 'JetBrains Mono',
    weight: '400',
    style: 'normal',
    filename: 'jetbrains-mono-latin-400-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2',
  },
  {
    family: 'JetBrains Mono',
    weight: '500',
    style: 'normal',
    filename: 'jetbrains-mono-latin-500-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2',
  },
  {
    family: 'JetBrains Mono',
    weight: '700',
    style: 'normal',
    filename: 'jetbrains-mono-latin-700-normal.woff2',
    packageRelativePath:
      'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2',
  },
] as const;
