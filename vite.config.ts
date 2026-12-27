import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `base: './'` keeps the build relocatable: it can be served from any folder.
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // Finds its worker and WebAssembly next to itself.
  optimizeDeps: { exclude: ['phonon-tts'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
});
