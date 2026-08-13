import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.js';

export default defineConfig({
  /**
   * Read .env from the repo root, not this package.
   *
   * Vite defaults envDir to the project root — here `packages/extension/` — which
   * has no .env. Every VITE_* variable therefore resolved to undefined at build
   * time, and the failure was silent: the code falls back gracefully, so the
   * built extension simply reported "accounts are not configured" and disabled
   * sign-in entirely.
   */
  envDir: resolve(import.meta.dirname, '../..'),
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
