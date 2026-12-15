export interface ExtractedGoogleFontImports {
  cleanedCss: string;
  googleFontUrls: string[];
}

const IMPORT_RE = /@import\s+(?:url\(\s*(['"]?)([^)'"\s]+)\1\s*\)|(['"])([^'"]+)\3)\s*[^;]*;/gi;
const QUOTE_BREAKING_RE = /['"<>\\\s]/;

export function isAllowedGoogleCss2Url(raw: string): boolean {
  if (!raw || QUOTE_BREAKING_RE.test(raw)) {
    return false;
  }
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'fonts.googleapis.com' &&
      url.pathname === '/css2'
    );
  } catch {
    return false;
  }
}

export function extractGoogleFontImports(css: string): ExtractedGoogleFontImports {
  if (!css) {
    return { cleanedCss: css, googleFontUrls: [] };
  }
  const googleFontUrls: string[] = [];
  const cleanedCss = css.replace(
    IMPORT_RE,
    (full, _q1: string, url1: string, _q2: string, url2: string) => {
      const raw = (url1 ?? url2 ?? '').trim();
      if (isAllowedGoogleCss2Url(raw)) {
        googleFontUrls.push(raw);
        return '';
      }
      return full;
    },
  );
  return { cleanedCss, googleFontUrls };
}

export function prependGoogleFontImports(css: string, urls: readonly string[]): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    if (!isAllowedGoogleCss2Url(url) || seen.has(url)) {
      continue;
    }
    seen.add(url);
    unique.push(url);
  }
  if (unique.length === 0) {
    return css;
  }
  const imports = unique.map((url) => `@import url("${url}");`).join('\n');
  if (!css.trim()) {
    return `${imports}\n`;
  }
  return `${imports}\n${css}`;
}
