import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Adapters take a `Document`, but the units under test here are pure
    // parsers over already-extracted JSON — no DOM needed, so the fast
    // default environment is correct. DOM-dependent paths are covered by
    // the extension's own integration testing.
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
