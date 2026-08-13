import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Load the repo-root `.env` into the test process.
 *
 * Every other entry point reads it — `pnpm dev`, `pnpm start`, `pnpm smoke`,
 * `pnpm seed` all pass `--env-file`. Vitest does not, and Vite's own env
 * loading only exposes `VITE_`-prefixed variables to the client bundle.
 *
 * Without this the RLS suite skips even on a fully configured machine, which
 * is the worst possible failure: the whole point of that suite is that a green
 * run must mean the boundary was actually tested.
 */
function loadRootEnv(): Record<string, string> {
  const env: Record<string, string> = {};

  try {
    const contents = readFileSync(resolve(import.meta.dirname, '../../.env'), 'utf8');

    for (const line of contents.split('\n')) {
      const match = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match?.[1]) continue;

      // Strip matching surrounding quotes; leave everything else verbatim,
      // since JWTs and URLs must not be mangled.
      const value = (match[2] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value) env[match[1]] = value;
    }
  } catch {
    // No .env is normal — the suites that need one skip themselves.
  }

  return env;
}

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: loadRootEnv(),
    // The RLS suite creates and deletes real users over the network.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
