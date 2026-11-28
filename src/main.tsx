import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { isCapacitorNative } from './lib/capacitorAuth';
import { registerNotificationServiceWorker } from './lib/notifications';
import './index.css';

function mountApp() {
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error("Élément racine '#root' introuvable dans index.html.");
  }

  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener(
    'load',
    () => {
      if (isCapacitorNative()) {
        if ('serviceWorker' in navigator) {
          void navigator.serviceWorker
            .getRegistrations()
            .then((regs) => Promise.all(regs.map((r) => r.unregister())))
            .catch(() => {});
        }
        if (typeof caches !== 'undefined') {
          void caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter((k) => k.startsWith('prunelle-static-'))
                  .map((k) => caches.delete(k))
              )
            )
            .catch(() => {});
        }
        return;
      }

      const w = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      };
      if (w.requestIdleCallback) {
        w.requestIdleCallback(() => {
          void registerNotificationServiceWorker();
        }, { timeout: 2500 });
      } else {
        window.setTimeout(() => {
          void registerNotificationServiceWorker();
        }, 1500);
      }
    },
    { once: true }
  );
}

if (typeof document !== 'undefined' && document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountApp, { once: true });
} else {
  mountApp();
}
