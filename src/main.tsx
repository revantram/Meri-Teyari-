import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { initConfettiBridge } from './confettiEffect';

initConfettiBridge();

// Register native memory-pressure & crash-log bridge handlers WITHOUT clobbering app.js's memory trimmer
if (typeof window !== 'undefined') {
  const win = window as any;
  const prevReleaseFn = typeof win.mtReleaseMemoryPressure === 'function' ? win.mtReleaseMemoryPressure : null;
  win.mtReleaseMemoryPressure = () => {
    try {
      if (prevReleaseFn) prevReleaseFn();
    } catch {}
    try {
      window.dispatchEvent(new CustomEvent('mt-release-memory'));
    } catch {}
  };

  try {
    const lastCrash = win.Android?.getLastCrashLog?.();
    if (lastCrash && typeof lastCrash === 'string' && lastCrash.trim()) {
      console.warn('[NativeCrashLog]', lastCrash);
      try {
        localStorage.setItem('mt_last_native_crash', lastCrash);
      } catch {}
      win.Android?.clearLastCrashLog?.();
    }
  } catch {}
}

// Register PWA Service Worker only in production web builds (HTTPS/localhost),
// and clean up any lingering stale SW in dev preview so old cached index.html never serves stale asset hashes.
if (typeof window !== 'undefined' && window.location.protocol !== 'file:' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    registerSW({
      immediate: false,
      onNeedRefresh() {
        // Never force-reload mid-session on iOS PWA (user gets new version cleanly on next cold open)
      },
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
