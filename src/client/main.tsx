import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ValueVisibilityProvider } from './lib/valueVisibility';
import './index.css';

// If a deploy replaces hashed lazy chunks while an older tab is still open, reload once to pick up the new manifest.
window.addEventListener('vite:preloadError', () => {
  try {
    if (sessionStorage.getItem('kopi_chunk_reload')) return;
    sessionStorage.setItem('kopi_chunk_reload', '1');
  } catch {
    // ignore storage limits
  }
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ValueVisibilityProvider>
      <App />
    </ValueVisibilityProvider>
  </React.StrictMode>,
);

// Keep installed copies current without competing with initial render and startup fetches:
// defer SW registration & update checks until right after first paint.
const registerServiceWorker = () => {
  void import('virtual:pwa-register').then(({ registerSW }) => {
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        const check = () => {
          if (navigator.onLine) void registration.update().catch(() => undefined);
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
        window.setInterval(check, 60 * 60 * 1000);
      },
    });
  }).catch(() => undefined);
};

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(registerServiceWorker, { timeout: 1500 });
  } else {
    window.setTimeout(registerServiceWorker, 0);
  }
}
