import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { applyThemeToDocument, loadUiPrefs } from './lib/ui-prefs.js';
import './styles.css';

applyThemeToDocument(loadUiPrefs().theme);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
