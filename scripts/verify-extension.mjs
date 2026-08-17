/**
 * Static checks on the built extension.
 *
 *   pnpm build && pnpm verify:extension
 *
 * The extension is the one artifact nothing else exercises: no test loads it,
 * and the backend suites never touch it. It shipped with every `VITE_*`
 * variable undefined — Vite's `envDir` defaults to the package directory, which
 * has no `.env` — so sign-in was silently disabled in the actual product while
 * every backend check stayed green.
 *
 * That failure was invisible precisely because the code degrades politely.
 * These assertions are the opposite: they fail loudly on the things a graceful
 * fallback would otherwise hide.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIST = resolve(import.meta.dirname, '../packages/extension/dist');

let passed = 0;
let failed = 0;
const failures = [];

const check = (name, cond, detail) => {
  if (cond) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`);
  }
};
const section = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);

if (!existsSync(join(DIST, 'manifest.json'))) {
  console.error(`\n\x1b[31mNo build at ${DIST}.\x1b[0m\n\nRun:  pnpm build\n`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'));

/** Every JS asset in the bundle, concatenated, for substitution checks. */
const bundle = readdirSync(join(DIST, 'assets'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(join(DIST, 'assets', f), 'utf8'))
  .join('\n');

// ---------------------------------------------------------------------------
section('Manifest references resolve');

const refs = [
  ['side_panel.default_path', manifest.side_panel?.default_path],
  ['background.service_worker', manifest.background?.service_worker],
  ...(manifest.content_scripts ?? []).flatMap((c, i) =>
    (c.js ?? []).map((j) => [`content_scripts[${i}].js`, j]),
  ),
  ...(manifest.web_accessible_resources ?? []).flatMap((w, i) =>
    (w.resources ?? []).map((r) => [`web_accessible_resources[${i}]`, r]),
  ),
];

for (const [label, path] of refs) {
  check(`${label} → ${path}`, Boolean(path) && existsSync(join(DIST, path)), 'FILE MISSING');
}

// ---------------------------------------------------------------------------
section('MV3 requirements');

check('manifest_version is 3', manifest.manifest_version === 3);
check('sidePanel permission', manifest.permissions?.includes('sidePanel'));
check('storage permission (session persistence)', manifest.permissions?.includes('storage'));
check('identity permission (launchWebAuthFlow)', manifest.permissions?.includes('identity'));
check(
  'host permissions generated from the adapter registry',
  (manifest.host_permissions?.length ?? 0) > 0,
);
check(
  'optional_host_permissions for unclaimed retailers',
  Array.isArray(manifest.optional_host_permissions),
);
check(
  'no CSP frame-src that would block the /scan iframe',
  !manifest.content_security_policy?.extension_pages?.includes('frame-src'),
);

// ---------------------------------------------------------------------------
section('Entry points resolve to distinct code');

/**
 * The check that would have caught the dead service worker.
 *
 * Both entries were named `index.ts`. Rollup names chunks after the entry
 * basename, so they collided and crxjs wired the content script into the
 * service-worker loader — the background code went to an orphan chunk nothing
 * imported. The manifest still looked perfectly valid: every path resolved,
 * every permission was present. Only the *contents* were wrong, so clicking
 * the toolbar icon silently did nothing.
 */
function resolveLoader(relPath) {
  const source = readFileSync(join(DIST, relPath), 'utf8');
  const match = /["'](\.?\/?assets\/[^"']+\.js)["']/.exec(source);
  return match?.[1]?.replace(/^\.?\//, '') ?? relPath;
}

const swChunk = resolveLoader(manifest.background.service_worker);
const csChunk = resolveLoader(manifest.content_scripts[0].js[0]);

check(
  'service worker and content script are different chunks',
  swChunk !== csChunk,
  `both resolve to ${swChunk}`,
);

const swSource = readFileSync(join(DIST, swChunk), 'utf8');
check(
  'service worker actually contains the background code',
  swSource.includes('setPanelBehavior'),
  'setPanelBehavior missing — the toolbar icon will do nothing',
);
check(
  'service worker registers the auth message handler',
  swSource.includes('AUTH_'),
  'auth messages will never be answered',
);

const csSource = readFileSync(join(DIST, csChunk), 'utf8');
check(
  'content script actually contains the extraction code',
  csSource.includes('PRODUCT_DETECTED'),
  'product detection will never fire',
);

// ---------------------------------------------------------------------------
section('Page globals are reachable from the isolated world');

/**
 * The checks that would have caught the wrong-region size charts.
 *
 * A content script shares the DOM with the page but gets its own JavaScript
 * context, so `window.zara` — where Zara publishes the store id — reads as
 * undefined. The adapter fell back to the US store on every locale and
 * returned measurements for the wrong region. Nothing failed; the numbers were
 * just quietly wrong, which is the worst kind of wrong for a fit product.
 *
 * The fix is a second content script declared `world: 'MAIN'`. These checks
 * pin all three things that have to hold for the relay to work.
 */
const bridge = manifest.content_scripts.find((cs) => cs.world === 'MAIN');

check(
  'a MAIN-world bridge is registered',
  Boolean(bridge),
  'page globals are unreadable — Zara falls back to the US store id',
);

if (bridge) {
  check(
    'bridge covers the same hosts as the content script',
    JSON.stringify(bridge.matches) === JSON.stringify(manifest.content_scripts[0].matches),
    'the relay is missing on some retailers the content script runs on',
  );

  const bridgeChunk = resolveLoader(bridge.js[0]);
  const bridgeSource = readFileSync(join(DIST, bridgeChunk), 'utf8');

  check(
    'bridge is a different chunk from the content script',
    bridgeChunk !== csChunk,
    `both resolve to ${bridgeChunk}`,
  );

  /**
   * MAIN-world content scripts are classic scripts, not modules. A chunk that
   * kept top-level `import`/`export` would fail to *parse* — the page would log
   * a syntax error we would never see, and the relay would go silently dead.
   */
  check(
    'bridge is self-contained (no top-level ESM syntax)',
    !/^\s*(import|export)[\s{*]/m.test(bridgeSource),
    'a MAIN-world script with import/export will not parse',
  );

  check(
    'bridge answers the relay request',
    bridgeSource.includes('SLIP_REQUEST_PAGE_GLOBALS') &&
      bridgeSource.includes('SLIP_PAGE_GLOBALS'),
    'the bridge will never reply',
  );

  check(
    'content script asks for the relay',
    csSource.includes('SLIP_REQUEST_PAGE_GLOBALS'),
    'the bridge is registered but nothing consumes it',
  );

  /**
   * This script runs with the retailer's own privileges. It reads two ids and
   * posts them; it must never touch an extension API or carry a credential.
   */
  check(
    'bridge touches no extension API',
    !/\bchrome\s*\.\s*(runtime|storage|identity|tabs)\b/.test(bridgeSource),
    'a MAIN-world script must not use extension APIs',
  );
}

// ---------------------------------------------------------------------------
section('Exactly one React in the side panel');

/**
 * The check that would have caught the black side panel.
 *
 * The panel rendered as an empty void, and the only clue was
 * `Cannot read properties of null (reading 'useCallback')` from inside
 * zustand. Two copies of React were bundled: `.npmrc` sets
 * `node-linker=hoisted` for Expo's Metro, react-native's React claimed the one
 * root slot, and zustand nested a copy of its own. Hooks dispatch through
 * module-level mutable state, so the copy zustand called had a null dispatcher.
 *
 * Both copies were the same version. The duplication is about module identity,
 * not version skew — which is also why react-dom's own version guard stayed
 * quiet, since it compares itself only against the React it imported.
 */
/**
 * Scans EVERY chunk, not just the panel entry. A second HTML entry (the design
 * gallery) made Rollup hoist React into a shared chunk, at which point a
 * panel-only scan reported "react not found" on a perfectly healthy build.
 * The invariant was never "react lives in the panel chunk" — it is "exactly
 * one physical copy of react exists anywhere the build can load", and that is
 * chunking-proof: the zustand-nested duplicate that caused the black panel
 * would show up as a second distinct module path in whichever chunk it landed.
 */
const allChunks = readdirSync(join(DIST, 'assets'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(join(DIST, 'assets', f), 'utf8'))
  .join('\n');

const regions = [...allChunks.matchAll(/\/\/#region (\S+)/g)].map((m) => m[1]);

check(
  'module boundary markers are present (this check can see them)',
  regions.length > 0,
  'no //#region markers — minify may now be on, so the copy count below is blind',
);

for (const pkg of ['react', 'react-dom']) {
  const copies = [
    ...new Set(regions.filter((p) => new RegExp(`(^|/)${pkg}/cjs/${pkg}\\.[^/]+\\.js$`).test(p))),
  ];
  check(
    `one copy of ${pkg}`,
    copies.length === 1,
    copies.length === 0
      ? `not found in any chunk`
      : `${copies.length} copies bundled: ${copies.join(', ')}`,
  );
}

/**
 * A weaker supplementary signal, kept only because it survives minification.
 *
 * It catches duplicates that differ in *version*, which is the easier case —
 * it did NOT catch the bug above, where both copies were 19.2.8. The region
 * markers are the real check; this is a backstop for the day someone turns
 * minification on and those markers disappear, at which point the marker
 * presence check fails loudly rather than passing blind.
 */
const versions = [
  ...new Set([...allChunks.matchAll(/exports\.version = "(\d+\.\d+\.\d+)"/g)].map((m) => m[1])),
];
check(
  'a single React version is stamped into the bundle',
  versions.length <= 1,
  `${versions.length} versions found: ${versions.join(', ')}`,
);

// ---------------------------------------------------------------------------
section('Toolbar click can actually open the panel');

/**
 * A dead toolbar icon has no error surface — the click just does nothing, which
 * is indistinguishable from a broken extension.
 *
 * These read the *source*, not the bundle. Both properties are structural
 * ("this call is at module scope", "nothing disables the panel"), and the
 * bundle interleaves CRXJS's injected reload plumbing and Supabase's code —
 * grepping it for `onInstalled` or `enabled: false` matches theirs, not ours.
 */
const workerSource = readFileSync(
  resolve(import.meta.dirname, '../packages/extension/src/background/service-worker.ts'),
  'utf8',
);

// Strip block comments so prose about the old behaviour doesn't trip the scan.
const workerCode = workerSource.replace(/\/\*[\s\S]*?\*\//g, '');

check(
  'source calls setPanelBehavior',
  /setPanelBehavior/.test(workerCode),
  'without it the toolbar icon opens nothing',
);

check(
  'setPanelBehavior is at module scope, not inside onInstalled',
  // MV3 restarts the worker constantly; an onInstalled-only call runs once
  // and leaves no way to recover if it failed.
  !/onInstalled/.test(workerCode),
  'move it to module scope so it re-runs on every worker start',
);

check(
  'nothing disables the panel per-tab',
  // `enabled: false` on a tab makes the icon silently dead on that tab.
  !/enabled\s*:\s*false/.test(workerCode) && !/enabled\s*:\s*supported/.test(workerCode),
  'a setOptions call can disable the panel — the icon will do nothing there',
);

check(
  'the built worker carries the call through',
  /setPanelBehavior/.test(swSource),
  'source has it but the bundle does not',
);

// ---------------------------------------------------------------------------
section('Build-time env substitution');
// The check that would have caught the silent auth outage.

/**
 * Assert each variable has a non-empty VALUE, not merely that its name appears.
 *
 * Vite inlines `import.meta.env` as an object literal when the code uses
 * bracket access, so `"VITE_SUPABASE_URL"` shows up in the bundle either way —
 * next to its value when substitution worked, and next to nothing when it did
 * not. Only the value distinguishes the two.
 */
const REQUIRED_VARS = ['VITE_API_BASE_URL', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];

for (const name of REQUIRED_VARS) {
  const withValue = new RegExp(`"${name}"\\s*:\\s*"[^"]+"`).test(bundle);
  check(
    `${name} has a value in the bundle`,
    withValue,
    'undefined at build time — check envDir in vite.config.ts',
  );
}

// ---------------------------------------------------------------------------
section('No secrets in the shipped bundle');
// The architecture rule, asserted against the artifact rather than trusted.

const forbidden = [
  ['YouCam API key', /sk-[A-Za-z0-9_-]{30,}/],
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['webhook signing secret', /whsec_[A-Za-z0-9+/=]{10,}/],
];

for (const [label, pattern] of forbidden) {
  const hit = pattern.exec(bundle);
  check(`no ${label}`, !hit, hit ? `FOUND: ${hit[0].slice(0, 24)}…` : undefined);
}

/**
 * Decode every JWT in the bundle and check its claimed role.
 *
 * Grepping for the string `service_role` is useless — supabase-js mentions it
 * in its own source. What matters is whether a *token* carrying that role got
 * shipped, and the only way to know is to decode the payload. The anon key is
 * expected and fine; anything else is a live credential in a public artifact.
 */
const jwts = [...new Set(bundle.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) ?? [])];
const roles = jwts.map((token) => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).role;
  } catch {
    return null;
  }
});

check(
  `every shipped JWT is anon-role (${jwts.length} found)`,
  roles.every((r) => r === 'anon'),
  roles.filter((r) => r !== 'anon').join(', '),
);

// ===========================================================================
console.log(
  `\n\x1b[1m${passed} passed, ${failed} failed\x1b[0m${failed ? `\n  failing: ${failures.join(', ')}` : ''}`,
);
process.exit(failed ? 1 : 0);
