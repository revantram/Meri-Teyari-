import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initConfettiBridge } from './confettiEffect';

initConfettiBridge();

// Register PWA Service Worker on web (HTTPS / localhost) while skipping Android file:// WebView
if (
  typeof window !== 'undefined' &&
  window.location.protocol !== 'file:' &&
  'serviceWorker' in navigator
) {
  registerSW({
    immediate: true,
    onRegisterError(error) {
      console.warn('PWA SW registration skipped:', error);
    },
  });
}

const mountEl = document.getElementById('mt-cloud-root') || document.getElementById('root');
if (mountEl) {
  createRoot(mountEl).render(<App />);
}
