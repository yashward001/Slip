import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * The scan page builds to a static bundle served by the backend at /scan.
 */
export default defineConfig({
  /**
   * Read .env from the repo root, not this package.
   *
   * Vite defaults envDir to the project root — here `packages/scan/` — which
   * has no .env. Every VITE_* variable therefore resolved to undefined at build
   * time, and the failure was silent: the code falls back gracefully, so the
   * built extension simply reported "accounts are not configured" and disabled
   * sign-in entirely.
   */
  envDir: resolve(import.meta.dirname, '../..'),

  /**
   * Absolute, matching where the backend mounts this bundle.
   *
   * This was `'./'`, which broke the whole onboarding flow. The backend serves
   * the document at `/scan` with no trailing slash, so a relative `./assets/…`
   * reference resolves against `/` — the script 404'd and the page rendered its
   * static HTML shell with no JavaScript behind it. Clicking "Start body scan"
   * in the side panel opened an iframe that just sat there: no camera, no
   * error, nothing to indicate what was wrong.
   *
   * `/scan/` resolves correctly whether the page is reached as `/scan` or
   * `/scan/`. It is origin-independent, which is all the relative base was
   * really buying; it is only path-dependent, and the mount path is ours.
   */
  base: '/scan/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // MediaPipe's WASM glue does not survive aggressive mangling in some
    // builds, and this bundle is loaded once per user at onboarding.
    minify: false,
  },
  server: {
    port: 5174,
    strictPort: true,
  },
  // Keep the .wasm and .task assets as files rather than inlining them —
  // the pose model alone is several megabytes.
  assetsInclude: ['**/*.task'],
});
