import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.js';

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Extension review is easier to reason about with readable output, and the
    // bundle is small enough that minification buys us little.
    minify: false,
  },
  server: {
    // crxjs needs a fixed port for its HMR client inside the extension context.
    port: 5173,
    strictPort: true,
    hmr: { port: 5173 },
  },
});
