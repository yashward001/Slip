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

  /**
   * Force one React into the bundle.
   *
   * The side panel rendered as a black void with this and nothing else:
   *
   *   TypeError: Cannot read properties of null (reading 'useCallback')
   *     at useStore → useBoundStore → App
   *
   * Two copies of React were being bundled. `.npmrc` sets
   * `node-linker=hoisted` — required because Expo's Metro cannot resolve
   * pnpm's symlinked store — which flattens the tree npm-style. react-native
   * needs React 19.2.3, which claimed the single root slot, so every other
   * dependent had to nest its own directory:
   *
   *   node_modules/react                      19.2.3  (react-native)
   *   packages/extension/node_modules/react   19.2.8  (the panel)
   *   node_modules/zustand/node_modules/react 19.2.8  (zustand)
   *
   * Note the last two are the *same version*. This was never version skew —
   * it is module identity. Hooks dispatch through module-level mutable state,
   * so two instances means two `ReactSharedInternals` objects. The panel's
   * copy was mid-render with its dispatcher set; zustand called `useCallback`
   * on its own copy, whose dispatcher was still null. Hence a null read on an
   * API that plainly exists.
   *
   * This is why react-dom's built-in version guard never fired: it compares
   * itself only against the React *it* imported, and both were 19.2.8.
   *
   * `dedupe` resolves every bare `react` / `react-dom` import to this
   * package's copy no matter who imports it. Fixing it here rather than by
   * dropping `node-linker=hoisted` keeps the mobile toolchain working — the
   * .npmrc comment warns against removing hoisting untested, and mobile is
   * descoped, so it cannot be tested.
   *
   * `verify:extension` counts React copies in the built bundle, because this
   * failure is invisible until something calls a hook from a dependency.
   */
  resolve: {
    dedupe: ['react', 'react-dom'],
  },

  plugins: [react(), crx({ manifest })],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        /**
         * The design gallery: every component in every state, fixture data
         * only. Ships in dist (it weighs a few KB) so it can be opened as an
         * extension page or served statically for screenshots — but it is not
         * referenced by the manifest and never loads in normal use.
         */
        design: resolve(import.meta.dirname, 'src/design/index.html'),
      },
    },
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
