import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initConfettiBridge } from './confettiEffect';

initConfettiBridge();

// Register PWA Service Worker only in production web builds (HTTPS/localhost),
// and clean up any lingering stale SW in dev preview so old cached index.html never serves stale asset hashes.
if (typeof window !== 'undefined' && window.location.protocol !== 'file:' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    registerSW({
      immediate: true,
      onRegisterError(error) {
        console.warn('PWA SW registration skipped:', error);
      },
    });
  } else {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => {
          reg.unregister().catch(() => {});
        });
      })
      .catch(() => {});
  }
}

const mountEl = document.getElementById('mt-cloud-root') || document.getElementById('root');
if (mountEl) {
  createRoot(mountEl).render(<App />);
}
