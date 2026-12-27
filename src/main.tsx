import '@fontsource-variable/fira-code/wght.css';
import '@fontsource-variable/inter/wght.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { BACKDROP_FILES } from './assets/collections';
import { boot, useApp, vm } from './store/store';
import './styles.css';

if (import.meta.env.DEV) Object.assign(window, { fromScratch: { vm, useApp } });

createRoot(document.getElementById('root')!).render(<App />);
// Blockly measures its text, so the font comes first. The letters fetch the parts for every alphabet we
// need, which also puts them into the offline cache.
const fonts = ['600 11px "Inter Variable"', '14px "Fira Code Variable"'];
void Promise.allSettled(fonts.map((f) => document.fonts.load(f, 'aşЯї'))).then(boot);

if (import.meta.env.PROD && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register('./sw.js').then(async () => {
    const { active } = await navigator.serviceWorker.ready;
    // The first visit loads files before the worker is in charge, so hand it the list.
    const urls = performance
      .getEntriesByType('resource')
      .map((r) => r.name)
      .filter((u) => u.startsWith(location.origin) && !u.includes('/voices/'));
    active?.postMessage({ type: 'precache', urls: [...new Set([location.href, ...urls, ...BACKDROP_FILES])] });
  });
