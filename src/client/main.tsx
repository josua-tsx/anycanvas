import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CloudAuthGate } from './components/CloudAuthGate.js';
import { isSharePathname, loadSharedTheme } from './lib/shared-theme.js';
import { applyThemeToDocument, loadUiPrefs } from './lib/ui-prefs.js';
import './styles.css';

applyThemeToDocument(
  isSharePathname(window.location.pathname) ? loadSharedTheme() : loadUiPrefs().theme,
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CloudAuthGate />
  </StrictMode>,
);
