import React from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted Inter (variable, unicode-range subsets) and Plus Jakarta Sans, the
// display face for headings and big numerals (L12 so far). Bundled rather than
// pulled from Google Fonts so no visitor IP leaves for a third-party CDN, and
// the face is identical on macOS, Windows and Android. fonts.css is the
// @fontsource-variable faces with ă/ș/ț from a ~3 kB Romanian subset instead of
// the whole latin-ext file.
import './fonts/fonts.css';
import './theme/tokens.css';
import './web/styles.css';
import '../global.css';
// Order matters: palette.css repoints legacy [#hex] utilities at tokens and has
// the same specificity as Tailwind's own rules, so it must load after them.
// dark.css / dark-extras.css are scoped to [data-theme="dark"] (higher
// specificity) and layer on top.
import './theme/palette.css';
import './theme/density.css';
import './theme/dark.css';
import './theme/dark-extras.css';
import { initI18n } from '../i18n';
import { captureInstallPrompt } from './pwa/installApp';
import { capturePushLanding } from './pwa/pushLandingCapture';
import { wakeServer } from '../services/apiClient';
import { installErrorReporter } from '../services/errorReporter';

// First, so a crash while the app boots is reported too (POST /api/client-errors).
installErrorReporter();

// Before render: Chrome can fire beforeinstallprompt as soon as the page loads.
captureInstallPrompt();

// Opened from a push: pick the child it is about and drop the link's extras
// before any screen reads the address.
capturePushLanding();

// Start waking the API (Render free plan sleeps when idle) while Clerk loads
// and the user types their password.
void wakeServer();

// The English dictionary (when chosen) loads before any screen module runs, so
// labels built at module level are translated too.
void initI18n().then(async () => {
  const { default: App } = await import('./App');
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});

if (!import.meta.env.DEV && 'serviceWorker' in navigator && window.location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.warn('BCMS service worker registration failed:', error);
    });
  });
}
