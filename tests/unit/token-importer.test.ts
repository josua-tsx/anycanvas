import { afterEach, describe, expect, it } from 'vitest';
import {
  mergeImportedTokens,
  parseDesignTokens,
  TokenImportError,
} from '../../src/shared/token-importer.js';

describe('token-importer (browser-safe)', () => {
  const originalBuffer = globalThis.Buffer;

  afterEach(() => {
    globalThis.Buffer = originalBuffer;
  });

  it('parses CSS, Tailwind @theme, and W3C/Figma JSON tokens without Node Buffer', () => {
    // Simulate a browser runtime where globalThis.Buffer is undefined.
    (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer = undefined;

    const cssTokens = parseDesignTokens(':root { --oc-brand: #0369a1; --space-unit: 8px; }');
    expect(cssTokens).toEqual({ '--oc-brand': '#0369a1', '--space-unit': '8px' });

    const twTokens = parseDesignTokens('@theme { --color-ink: #142033; }');
    expect(twTokens).toEqual({ '--color-ink': '#142033' });

    const jsonTokens = parseDesignTokens(
      JSON.stringify({ color: { primary: { $value: '#183a30' } } }),
    );
    expect(jsonTokens).toEqual({ '--color-primary': '#183a30' });

    const merged = mergeImportedTokens(':root { --oc-bg: #ffffff; }', cssTokens);
    expect(merged).toContain('--oc-bg: #ffffff;');
    expect(merged).toContain('--oc-brand: #0369a1;');
  });

  it('rejects executable JS configs and empty token payloads', () => {
    expect(() => parseDesignTokens('export default { theme: {} }')).toThrowError(TokenImportError);
    expect(() => parseDesignTokens('body { color: red; }')).toThrowError(TokenImportError);
  });
});
