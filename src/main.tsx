import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initConfettiBridge } from './confettiEffect';

initConfettiBridge();

const mountEl = document.getElementById('mt-cloud-root') || document.getElementById('root');
if (mountEl) {
  createRoot(mountEl).render(<App />);
}
