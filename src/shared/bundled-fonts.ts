export interface BundledFontFaceDef {
  family: string;
  weight: string;
  style: 'normal' | 'italic';
  filename: string;
  packageRelativePath: string;
}

function latinFaces(
  family: string,
  pkg: string,
  weights: ReadonlyArray<{ weight: string; style?: 'normal' | 'italic' }>,
): BundledFontFaceDef[] {
  const slug = pkg.replace('@fontsource/', '');
  return weights.map(({ weight, style = 'normal' }) => {
    const filename = `${slug}-latin-${weight}-${style}.woff2`;
    return {
      family,
      weight,
      style,
      filename,
      packageRelativePath: `node_modules/${pkg}/files/${filename}`,
    };
  });
}

export const BUNDLED_FONT_FACES: readonly BundledFontFaceDef[] = [
  ...latinFaces('Plus Jakarta Sans', '@fontsource/plus-jakarta-sans', [
    { weight: '400' },
    { weight: '500' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('DM Sans', '@fontsource/dm-sans', [
    { weight: '400' },
    { weight: '500' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('Geist Sans', '@fontsource/geist-sans', [
    { weight: '400' },
    { weight: '500' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('Space Grotesk', '@fontsource/space-grotesk', [
    { weight: '400' },
    { weight: '500' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('Bricolage Grotesque', '@fontsource/bricolage-grotesque', [
    { weight: '400' },
    { weight: '500' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('Unbounded', '@fontsource/unbounded', [
    { weight: '500' },
    { weight: '700' },
    { weight: '900' },
  ]),
  ...latinFaces('Instrument Serif', '@fontsource/instrument-serif', [
    { weight: '400' },
    { weight: '400', style: 'italic' },
  ]),
  ...latinFaces('Newsreader', '@fontsource/newsreader', [
    { weight: '400' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('Fraunces', '@fontsource/fraunces', [
    { weight: '400' },
    { weight: '600' },
    { weight: '700' },
  ]),
  ...latinFaces('JetBrains Mono', '@fontsource/jetbrains-mono', [
    { weight: '400' },
    { weight: '500' },
    { weight: '700' },
  ]),
  ...latinFaces('IBM Plex Mono', '@fontsource/ibm-plex-mono', [
    { weight: '400' },
    { weight: '500' },
    { weight: '700' },
  ]),
];
