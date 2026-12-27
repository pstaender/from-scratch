import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot, useApp, vm } from './store/store';
import './styles.css';

if (import.meta.env.DEV) Object.assign(window, { fromScratch: { vm, useApp } });

createRoot(document.getElementById('root')!).render(<App />);
void boot();

if (import.meta.env.PROD && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register('./sw.js').then(async () => {
    const { active } = await navigator.serviceWorker.ready;
    // The first visit loads files before the worker is in charge, so hand it the list.
    const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
    active?.postMessage({ type: 'precache', urls: [location.href, ...urls] });
  });
