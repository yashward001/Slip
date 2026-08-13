import { defineConfig } from 'vite';

/**
 * The scan page builds to a static bundle served by the backend at /scan.
 *
 * `base` is relative so the same build works whether it is served from
 * http://localhost:8787/scan during development or a production origin.
 */
export default defineConfig({
  base: './',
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
