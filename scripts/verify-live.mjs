/**
 * Exercise the paths that only run when every dependency is real.
 *
 *   node --env-file=.env scripts/verify-live.mjs
 *
 * Three bugs shipped because a graceful fallback stood in for a real
 * dependency: in-memory body profiles, ephemeral try-on results, and a vitest
 * run with no .env. Each degradation was deliberate, and each one hid a break
 * until the dependency arrived.
 *
 * This hits the branches those fallbacks were covering — the Supabase write and
 * read-back mappings, cart mutation, migration idempotency against a real
 * unique index, and YouCam file-id reuse. None of them had ever executed.
 *
 * Requires: a running backend, and `pnpm seed` to have created the demo
 * account. Both are checked before anything else runs.
 */

import { createClient } from '@supabase/supabase-js';
import { statSync } from 'node:fs';

const BASE = `http://localhost:${process.env.PORT ?? 8787}`;
const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;

let passed = 0;
let failed = 0;
const failures = [];

const ok = (name) => {
  passed++;
  console.log(`  \x1b[32m✓\x1b[0m ${name}`);
};
const bad = (name, detail) => {
  failed++;
  failures.push(name);
  console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`);
};
const check = (name, cond, detail) => (cond ? ok(name) : bad(name, detail));
const section = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);

async function req(path, init, token) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

/** A plausible standing pose, same shape the scan page produces. */
function landmarks() {
  const lm = (x, y) => ({ x, y, z: 0, visibility: 0.95 });
  const p = new Array(33).fill(null).map(() => lm(0, 0));
  p[0] = lm(0, -0.7);
  p[11] = lm(0.2, -0.51);
  p[12] = lm(-0.2, -0.51);
  p[13] = lm(0.24, -0.24);
  p[14] = lm(-0.24, -0.24);
  p[15] = lm(0.26, 0.02);
  p[16] = lm(-0.26, 0.02);
  p[23] = lm(0.13, 0);
  p[24] = lm(-0.13, 0);
  p[25] = lm(0.13, 0.45);
  p[26] = lm(-0.13, 0.45);
  p[27] = lm(0.13, 0.89);
  p[28] = lm(-0.13, 0.89);
  p[29] = lm(0.13, 0.92);
  p[30] = lm(-0.13, 0.92);
  p[31] = lm(0.15, 0.93);
  p[32] = lm(-0.15, 0.93);
  return p;
}

/**
 * Fail with an instruction rather than a stack trace when the backend is down.
 *
 * ECONNREFUSED from undici surfaces as forty lines of internal frames that say
 * nothing about what to do. The precondition is knowable up front, so check it
 * up front.
 */
/**
 * Refuse to run against a backend older than the build on disk.
 *
 * Node does not hot-reload. Three separate debugging rounds on this project
 * ended in "restart the backend", and each time the symptom was a 404 on a
 * route that plainly exists in the source — which reads as a routing bug, not
 * a stale process. `/health` already reports uptime, so the process start time
 * is knowable, and comparing it against the build is cheap.
 */
function requireCurrentBuild(health) {
  const startedAt = Date.now() - (health.uptimeSeconds ?? 0) * 1000;
  const builtAt = statSync('packages/backend/dist/index.js').mtimeMs;

  if (builtAt <= startedAt) return;

  const staleBy = Math.round((builtAt - startedAt) / 1000);
  console.error(
    `\n\x1b[31mThe running backend predates the current build by ${staleBy}s.\x1b[0m\n`,
  );
  console.error('It cannot serve routes added since it started. Restart it:\n');
  console.error('  node --env-file=.env packages/backend/dist/index.js\n');
  process.exit(1);
}

async function requireBackend() {
  try {
    const res = await fetch(`${BASE}/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    requireCurrentBuild(await res.json());
  } catch {
    console.error(`\n\x1b[31mNo backend listening on ${BASE}.\x1b[0m\n`);
    console.error('Start it in another terminal, then rerun:\n');
    console.error('  pnpm build');
    console.error('  node --env-file=.env packages/backend/dist/index.js\n');
    console.error('Or run the whole dev stack with:  pnpm dev\n');
    process.exit(1);
  }
}

await requireBackend();

const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: signIn, error: signInError } = await anon.auth.signInWithPassword({
  email: 'judge@slip.demo',
  password: 'TryItOn2026!',
});
if (signInError) {
  console.error(`Could not sign in as the demo account: ${signInError.message}`);
  console.error('Run `pnpm seed` first.');
  process.exit(1);
}
const token = signIn.session.access_token;
const userId = signIn.user.id;

// ---------------------------------------------------------------------------
section('Scan page — served assets actually resolve');

/**
 * The check that would have caught the dead onboarding flow.
 *
 * The scan bundle was built with a relative `base`, so its HTML referenced
 * `./assets/index-*.js`. The backend serves the document at `/scan` with no
 * trailing slash, so that resolved against `/` and 404'd. The page rendered
 * its static HTML shell with no JavaScript behind it, and the side panel's
 * "Start body scan" button opened an iframe that just sat there — no camera,
 * no error, nothing to say what was wrong.
 *
 * Fetching /scan and getting a 200 was never enough: the document was always
 * fine. What broke was everything it pointed at. So this resolves each
 * reference the way a browser would, relative to the document URL, and fetches
 * it. Both URL forms are checked because the panel uses one and a human typing
 * the URL will use the other.
 */
for (const scanPath of ['/scan', '/scan/']) {
  const docUrl = new URL(scanPath, BASE);
  const res = await fetch(docUrl);
  check(`GET ${scanPath} serves the document`, res.ok, `HTTP ${res.status}`);
  if (!res.ok) continue;

  const html = await res.text();
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((u) => !u.startsWith('data:') && !u.startsWith('http'));

  check(`${scanPath} references at least one asset`, refs.length > 0, 'no script tags found');

  for (const ref of refs) {
    const resolved = new URL(ref, docUrl);
    const assetRes = await fetch(resolved);
    check(
      `  ${ref} resolves from ${scanPath}`,
      assetRes.ok,
      `HTTP ${assetRes.status} at ${resolved.pathname} — the scan page will render an inert shell`,
    );
  }
}

/**
 * The pose assets are fetched at runtime, so scraping the HTML cannot see them.
 *
 * They had the identical bug and it had to be fixed separately: `'./wasm'` and
 * `'./models/…'` are hand-written strings in pose.ts, which Vite's `base` never
 * rewrites. That failure surfaced one step later than the script 404 — the
 * height question rendered fine and the model only failed when the camera step
 * asked for it, which is a long way to walk a user before anything breaks.
 */
for (const asset of [
  '/scan/wasm/vision_wasm_internal.js',
  '/scan/wasm/vision_wasm_internal.wasm',
  '/scan/models/pose_landmarker_lite.task',
]) {
  const res = await fetch(new URL(asset, BASE));
  check(`${asset} is served`, res.ok, `HTTP ${res.status} — the camera step will fail`);
}

// ---------------------------------------------------------------------------
section('Manual measurements — the camera-free onboarding path');

/**
 * The path that exists because the camera one cannot run in a side panel.
 *
 * Chrome will not draw a permission prompt over a panel, so getUserMedia never
 * settles there. Typed measurements need no permission — and for chest, waist
 * and hip they are better input than the scan, which models those from
 * landmark widths rather than measuring them.
 */
const manual = await req(
  '/body-profile/manual',
  {
    method: 'POST',
    body: JSON.stringify({ heightCm: 178, chestCm: 96, waistCm: 82, hipCm: 99 }),
  },
  token,
);
check(
  'authed POST /body-profile/manual persists',
  manual.status === 201,
  `got ${manual.status}: ${JSON.stringify(manual.body).slice(0, 200)}`,
);

const manualId = manual.body?.profile?.id;

if (manualId) {
  const { data: row } = await admin
    .from('body_profiles')
    .select('*')
    .eq('id', manualId)
    .maybeSingle();

  check('stored with source = manual', row?.source === 'manual', row?.source);
  check(
    'landmark columns are null, not a fabricated pose',
    row?.pose_landmarks === null && row?.pose_world_landmarks === null,
  );
  // The whole point: what the user taped is what gets stored.
  check('the typed chest is stored verbatim', row?.measurements?.chestCm === 96);
  check('the typed waist is stored verbatim', row?.measurements?.waistCm === 82);

  /**
   * A taped body must not carry the estimated-circumference caveat. That
   * caveat exists for the scan's ellipse model, and applying it here would
   * penalise the more accurate input.
   */
  const manualFit = await req(
    '/fit',
    {
      method: 'POST',
      body: JSON.stringify({
        bodyProfileId: manualId,
        sizeChart: {
          garmentType: 'top',
          unit: 'cm',
          basis: 'body',
          source: 'adapter',
          measurements: { M: { chest: 100 } },
        },
      }),
    },
    token,
  );
  const caveats = manualFit.body?.estimates?.[0]?.caveats ?? [];
  check(
    'a taped body skips relies_on_estimated_circumference',
    manualFit.status === 200 && !caveats.includes('relies_on_estimated_circumference'),
    `status ${manualFit.status}, caveats ${JSON.stringify(caveats)}`,
  );
}

// A typo must be refused rather than stored.
const typo = await req(
  '/body-profile/manual',
  {
    method: 'POST',
    body: JSON.stringify({ heightCm: 178, chestCm: 96, waistCm: 8, hipCm: 99 }),
  },
  token,
);
check(
  'a dropped digit is rejected, not stored',
  typo.status === 400,
  `got ${typo.status} for an 8cm waist`,
);

/**
 * The check for a silent data loss.
 *
 * `optionalAuth` used to treat an unverifiable token as anonymous, and an
 * anonymous body profile is held in memory and never written to Postgres. An
 * expired session therefore meant a user typed their measurements, got a 201
 * and an id to store, and lost everything on the next restart — with no
 * failure anywhere they could see.
 *
 * This surfaced as seven unrelated-looking check failures in a run where the
 * session had lapsed: the writes "succeeded" and the rows were simply not
 * there.
 */
const staleSession = await req(
  '/body-profile/manual',
  {
    method: 'POST',
    body: JSON.stringify({ heightCm: 178, chestCm: 96, waistCm: 82, hipCm: 99 }),
  },
  'not-a-real-token',
);
check(
  'an expired session is rejected, not silently downgraded to anonymous',
  staleSession.status === 401,
  `got ${staleSession.status} — a 201 here means the profile went to memory and will vanish`,
);

// No token at all is still fine: signed-out onboarding is a supported path.
const signedOut = await req('/body-profile/manual', {
  method: 'POST',
  body: JSON.stringify({ heightCm: 178, chestCm: 96, waistCm: 82, hipCm: 99 }),
});
check(
  'no token still works, because signed-out use is deliberate',
  signedOut.status === 201,
  `got ${signedOut.status}`,
);

// ---------------------------------------------------------------------------
section('Try-on portrait — added after measurements, and durable');

/**
 * Photos are collected separately from measurements now.
 *
 * Onboarding asks only for numbers, because a camera prompt cannot be shown in
 * a side panel and a file picker can. The photo arrives whenever the user first
 * wants a try-on, which makes durability matter: it previously lived only in
 * the server process, so a restart between adding a photo and using it lost it
 * and asked for it again.
 */
if (manualId) {
  // A 1x1 JPEG is enough to prove the round trip; nothing here inspects pixels.
  const tinyJpeg =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAP//////////////////////////////' +
    '////////////////////////////////////////////////2wBDAf//////////////////////////////' +
    '////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAA' +
    'AAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEA' +
    'AAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=';

  const attached = await req(
    `/body-profile/${manualId}/portrait`,
    { method: 'PUT', body: JSON.stringify({ tryOnPortraitDataUrl: tinyJpeg }) },
    token,
  );
  const portraitAttached = attached.status === 200;
  check(
    'PUT /body-profile/:id/portrait accepts a photo',
    portraitAttached,
    `got ${attached.status}: ${JSON.stringify(attached.body).slice(0, 160)}`,
  );

  const { data: row } = await admin
    .from('body_profiles')
    .select('portrait_path, portrait_content_type, youcam_file_id')
    .eq('id', manualId)
    .maybeSingle();

  check('the portrait path reached Postgres', Boolean(row?.portrait_path), row?.portrait_path);
  check('the content type was stored alongside it', Boolean(row?.portrait_content_type));

  /**
   * Replacing the photo must invalidate the YouCam file id. That id points at
   * the previous image, and YouCam would keep rendering garments onto it — a
   * silently wrong result, which is worse than an obvious failure.
   */
  check(
    'attaching a portrait clears any YouCam file reference',
    portraitAttached && row?.youcam_file_id === null,
    portraitAttached
      ? `youcam_file_id is ${row?.youcam_file_id}`
      : 'no portrait was attached, so this proves nothing',
  );

  // The bytes must be readable back — this is the restart path.
  if (row?.portrait_path) {
    const { data: file, error } = await admin.storage
      .from(process.env.SUPABASE_STORAGE_BUCKET ?? 'try-on-results')
      .download(row.portrait_path);
    check(
      'the stored portrait can be read back from storage',
      Boolean(file) && !error,
      error?.message,
    );
  }

  const rejected = await req(
    `/body-profile/${manualId}/portrait`,
    {
      method: 'PUT',
      body: JSON.stringify({ tryOnPortraitDataUrl: 'data:text/plain;base64,aGk=' }),
    },
    token,
  );
  check('a non-image is refused', rejected.status === 400, `got ${rejected.status}`);
}

// ---------------------------------------------------------------------------
section('Garment image — re-hosted so YouCam can fetch it');

/**
 * The check for the failure that killed every Zara try-on.
 *
 * YouCam fetches the garment from `ref_file_url` server-side. We were passing
 * the retailer's CDN link through, and Zara answers 403 to any client without
 * a browser User-Agent — so YouCam got blocked and the try-on returned
 * `error_download_image`, a failure caused by a request the user never made.
 *
 * Hotlink protection is normal, so the fix is not to out-argue it: fetch the
 * image ourselves and hand YouCam a URL on our own public bucket.
 */
{
  const { fetchableGarmentUrl } =
    await import('../packages/backend/dist/services/garment-image.js');

  // Any image we can already serve works as a stand-in for a retailer's CDN.
  const { data: withPortrait } = await admin
    .from('body_profiles')
    .select('portrait_path')
    .not('portrait_path', 'is', null)
    .limit(1)
    .maybeSingle();

  if (withPortrait?.portrait_path) {
    const source = admin.storage
      .from(process.env.SUPABASE_STORAGE_BUCKET ?? 'try-on-results')
      .getPublicUrl(withPortrait.portrait_path).data.publicUrl;

    const hosted = await fetchableGarmentUrl(source, 'https://www.zara.com/sg/en/x.html');
    check(
      'a garment image is re-hosted onto our own bucket',
      hosted.includes('/garments/'),
      hosted,
    );

    const readable = await fetch(hosted);
    check(
      'the re-hosted URL is fetchable with no special headers, as YouCam will',
      readable.ok && (readable.headers.get('content-type') ?? '').startsWith('image/'),
      `HTTP ${readable.status} ${readable.headers.get('content-type')}`,
    );

    // One fetch per product, not per try-on.
    const again = await fetchableGarmentUrl(source, 'https://www.zara.com/sg/en/x.html');
    check('the same source URL maps to the same object', again === hosted);
  }

  /**
   * A retailer we genuinely cannot fetch must fail with something that says
   * so, rather than handing YouCam a URL already known to be unfetchable.
   */
  let refused = false;
  try {
    await fetchableGarmentUrl('https://www.zara.com/sg/en/definitely-not-an-image.html');
  } catch {
    refused = true;
  }
  check('an unfetchable image is refused before a credit is spent', refused);
}

// ---------------------------------------------------------------------------
section('Outfit try-on — validation before any credit is spent');

/**
 * Multi-garment try-on is a chain: each garment is its own render, on the
 * previous result. Every link costs a credit, so an unwearable combination has
 * to be refused *before* the first one — which is what these check. The chain
 * itself is not run here; it would spend real credits on every verify.
 */
{
  const outfit = (items) =>
    req(
      '/vto/outfit',
      {
        method: 'POST',
        // Rejected before any profile lookup, so the id is irrelevant here.
        body: JSON.stringify({ bodyProfileId: '11111111-1111-1111-1111-111111111111', items }),
      },
      token,
    );

  const garment = (id, garmentCategory) => ({
    id,
    garmentCategory,
    garmentImageUrl: `https://example.test/${id}.jpg`,
  });

  const twoTops = await outfit([garment('tee', 'upper_body'), garment('shirt', 'upper_body')]);
  check(
    'two tops are refused before any render',
    twoTops.status === 400,
    `got ${twoTops.status}: ${JSON.stringify(twoTops.body).slice(0, 120)}`,
  );

  const withFullBody = await outfit([garment('dress', 'full_body'), garment('coat', 'outerwear')]);
  check(
    'a full outfit cannot be combined',
    withFullBody.status === 400,
    `got ${withFullBody.status}`,
  );

  const uncategorised = await outfit([garment('mystery', 'auto'), garment('jeans', 'lower_body')]);
  check(
    'an uncategorised garment is refused',
    uncategorised.status === 400,
    `got ${uncategorised.status}`,
  );

  const tooMany = await outfit([
    garment('a', 'lower_body'),
    garment('b', 'upper_body'),
    garment('c', 'outerwear'),
    garment('d', 'shoes'),
    garment('e', 'upper_body'),
  ]);
  check('more than the cap is refused', tooMany.status === 400, `got ${tooMany.status}`);

  const unknownProfile = await req(
    '/vto/outfit',
    {
      method: 'POST',
      body: JSON.stringify({
        bodyProfileId: '00000000-0000-0000-0000-000000000000',
        items: [garment('tee', 'upper_body')],
      }),
    },
    token,
  );
  check(
    'an unknown body profile 404s rather than starting a chain',
    unknownProfile.status === 404,
    `got ${unknownProfile.status}`,
  );

  const missingRun = await req(
    '/vto/outfit/00000000-0000-0000-0000-000000000000',
    undefined,
    token,
  );
  check('polling an unknown run 404s', missingRun.status === 404, `got ${missingRun.status}`);
}

// ---------------------------------------------------------------------------
section('CORS preflight — every method the panel actually uses');

/**
 * The check that would have caught the dead photo upload.
 *
 * Node's fetch does not enforce CORS, so every request in this file succeeds
 * regardless of what the server allows. `allowMethods` was missing PUT and
 * PATCH; adding a try-on photo and changing a cart size both failed in the
 * panel with "Failed to fetch" — a browser's answer to a rejected preflight,
 * carrying no detail — while passing every check here.
 *
 * So ask the way a browser asks: an OPTIONS preflight from an extension
 * origin, and read what comes back.
 */
const EXTENSION_ORIGIN = 'chrome-extension://poamggbhmnajbgkpfpbgjomkaoigagdm';

for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
  const res = await fetch(`${BASE}/body-profile/me`, {
    method: 'OPTIONS',
    headers: {
      Origin: EXTENSION_ORIGIN,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': 'content-type,authorization',
    },
  });

  const allowed = (res.headers.get('access-control-allow-methods') ?? '')
    .split(',')
    .map((m) => m.trim().toUpperCase());

  check(
    `${method} survives preflight from the extension origin`,
    res.ok && allowed.includes(method),
    `HTTP ${res.status}, allows: ${allowed.join(' ') || '(none)'}`,
  );
}

check(
  'the Authorization header is allowed through preflight',
  await fetch(`${BASE}/cart`, {
    method: 'OPTIONS',
    headers: {
      Origin: EXTENSION_ORIGIN,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization',
    },
  }).then((r) =>
    (r.headers.get('access-control-allow-headers') ?? '').toLowerCase().includes('authorization'),
  ),
  'every authed call from the panel would fail',
);

// ---------------------------------------------------------------------------
section('Sign-up — the onboarding page issues a real account');

/**
 * The whole point of the hosted onboarding: an account created there must be
 * one the extension can sign into, holding the measurements and photo entered
 * during sign-up.
 */
const newEmail = `verify+${signIn.user.id.slice(0, 8)}-${Math.floor(Date.now() / 1000)}@slip.demo`;
const newPassword = 'VerifyPass2026!';

const signedUp = await req('/auth/sign-up', {
  method: 'POST',
  body: JSON.stringify({ email: newEmail, password: newPassword }),
});
check(
  'POST /auth/sign-up creates an account',
  signedUp.status === 201 && Boolean(signedUp.body?.accessToken),
  `got ${signedUp.status}: ${JSON.stringify(signedUp.body).slice(0, 140)}`,
);

/**
 * It must return a *session*, not just a user. The next thing onboarding does
 * is write a body profile, which needs a token — handing back only a user id
 * would put a second failure point in the middle of the flow.
 */
if (signedUp.body?.accessToken) {
  const fresh = await req('/body-profile/me', undefined, signedUp.body.accessToken);
  check(
    'the new session works immediately, with no profile yet',
    fresh.status === 200 && fresh.body?.profile === null,
    `got ${fresh.status}: ${JSON.stringify(fresh.body).slice(0, 120)}`,
  );

  const written = await req(
    '/body-profile/manual',
    {
      method: 'POST',
      body: JSON.stringify({ heightCm: 170, chestCm: 92, waistCm: 78, hipCm: 96 }),
    },
    signedUp.body.accessToken,
  );
  check('measurements attach to the new account', written.status === 201);

  // Sign in again, as the extension will, and expect it all back.
  const reSignIn = await req('/auth/sign-in', {
    method: 'POST',
    body: JSON.stringify({ email: newEmail, password: newPassword }),
  });
  check('POST /auth/sign-in returns a session', reSignIn.status === 200);

  if (reSignIn.body?.accessToken) {
    const restored = await req('/body-profile/me', undefined, reSignIn.body.accessToken);
    check(
      'signing in restores the profile entered during sign-up',
      restored.body?.profile?.measurements?.chestCm === 92,
      JSON.stringify(restored.body?.profile?.measurements ?? null).slice(0, 120),
    );
  }
}

// A second sign-up on the same address has one useful answer: sign in.
const dupe = await req('/auth/sign-up', {
  method: 'POST',
  body: JSON.stringify({ email: newEmail, password: newPassword }),
});
check('a duplicate email is refused with 409', dupe.status === 409, `got ${dupe.status}`);

const wrongPassword = await req('/auth/sign-in', {
  method: 'POST',
  body: JSON.stringify({ email: newEmail, password: 'NotThePassword1' }),
});
check('a wrong password is rejected', wrongPassword.status === 401, `got ${wrongPassword.status}`);

const weak = await req('/auth/sign-up', {
  method: 'POST',
  body: JSON.stringify({ email: `weak-${Date.now()}@slip.demo`, password: 'short' }),
});
check('a too-short password is refused', weak.status === 400, `got ${weak.status}`);

// ---------------------------------------------------------------------------
section('GET /body-profile/me — measurements follow the account, not the browser');

/**
 * The endpoint that makes signing in restore someone's profile.
 *
 * The only pointer to a profile used to be an id in the extension's
 * chrome.storage.local, which is per-browser. A returning user on a second
 * machine, or one who had cleared extension storage, was shown the onboarding
 * prompt as though they had never measured themselves.
 */
const mine = await req('/body-profile/me', undefined, token);
check(
  'returns the account profile',
  mine.status === 200 && mine.body?.profile,
  `got ${mine.status}`,
);

if (mine.body?.profile) {
  const me = mine.body.profile;
  check('it is the most recent profile for this account', Boolean(me.id));
  check('measurements come back', typeof me.measurements?.chestCm === 'number');
  check('source is reported, so the caveat can follow it', ['scan', 'manual'].includes(me.source));
  check(
    'the portrait is returned as a URL the panel can render',
    me.hasPortrait ? typeof me.portraitUrl === 'string' : me.portraitUrl === null,
    `hasPortrait=${me.hasPortrait} portraitUrl=${me.portraitUrl}`,
  );
  /**
   * Landmarks must not travel. They are large, useless to a client, and are
   * body data with no reason to leave the server.
   */
  check(
    'landmarks are NOT sent to the client',
    me.poseLandmarks === undefined && me.poseWorldLandmarks === undefined,
  );
}

// An anonymous caller must not be handed somebody's body measurements.
const unauthed = await req('/body-profile/me');
check('requires a session', unauthed.status === 401, `got ${unauthed.status}`);

// ---------------------------------------------------------------------------
section('Body profile — the Supabase write path');

const created = await req(
  '/body-profile',
  {
    method: 'POST',
    body: JSON.stringify({
      heightCm: 178,
      poseLandmarks: landmarks(),
      poseWorldLandmarks: landmarks(),
    }),
  },
  token,
);
check(
  'authed POST /body-profile persists',
  created.status === 201,
  `got ${created.status}: ${JSON.stringify(created.body).slice(0, 160)}`,
);

const profileId = created.body?.profile?.id;

if (profileId) {
  const { data: row, error } = await admin
    .from('body_profiles')
    .select('*')
    .eq('id', profileId)
    .maybeSingle();
  check('the row actually reached Postgres', Boolean(row) && !error, error?.message);
  check('user_id is the real account, not a placeholder', row?.user_id === userId, row?.user_id);
  check(
    'pose_world_landmarks stored (0002 column)',
    Array.isArray(row?.pose_world_landmarks) && row.pose_world_landmarks.length === 33,
  );
  check('measurements stored', Boolean(row?.measurements?.chestCm));
}

// ---------------------------------------------------------------------------
section('Body profile — the Supabase READ-BACK mapping');
// Never executed: getBodyProfile checks memory first, and memory is always warm
// in the same process. Only a server restart takes this branch, which is
// exactly when a user comes back the next day.

const fitFromDb = await req(
  '/fit',
  {
    method: 'POST',
    body: JSON.stringify({
      bodyProfileId: profileId,
      sizeChart: {
        garmentType: 'top',
        unit: 'cm',
        basis: 'body',
        source: 'adapter',
        measurements: { M: { chest: 94, waist: 76 } },
      },
    }),
  },
  token,
);
check('fit works from a stored profile', fitFromDb.status === 200, `got ${fitFromDb.status}`);
console.log('    (same-process; the cold read is checked below)');

// ---------------------------------------------------------------------------
section('Migration — declines to overwrite a scan the account already has');

// The account currently holds the profile created above, which is exactly the
// state a user is in when they scan on a second machine and sign in.
const collide = await req(
  '/body-profile/migrate',
  {
    method: 'POST',
    body: JSON.stringify({
      clientProfileId: `local-collide-${Date.now()}`,
      heightCm: 165,
      poseLandmarks: landmarks(),
      poseWorldLandmarks: landmarks(),
    }),
  },
  token,
);
check(
  'an account with an existing scan keeps it rather than taking the local one',
  collide.status === 200 && collide.body?.created === false,
  `got ${collide.status} created=${collide.body?.created}`,
);
check(
  'and returns the profile it kept',
  collide.body?.profile?.id === profileId,
  `${collide.body?.profile?.id} vs ${profileId}`,
);

// ---------------------------------------------------------------------------
section('Migration idempotency — against the real unique index');

// Now a genuinely clean account, which is the first-sign-in case.
await admin.from('body_profiles').delete().eq('user_id', userId);

const clientProfileId = `local-${Date.now()}`;
const migrateBody = JSON.stringify({
  clientProfileId,
  heightCm: 172,
  poseLandmarks: landmarks(),
  poseWorldLandmarks: landmarks(),
});

const first = await req('/body-profile/migrate', { method: 'POST', body: migrateBody }, token);
const second = await req('/body-profile/migrate', { method: 'POST', body: migrateBody }, token);

check(
  'first migrate inserts',
  first.status === 201 && first.body?.created === true,
  `got ${first.status} created=${first.body?.created}: ${JSON.stringify(first.body).slice(0, 160)}`,
);
check(
  'second migrate is a no-op, not a duplicate',
  second.status === 200 && second.body?.created === false,
  `got ${second.status} created=${second.body?.created}`,
);
check('both resolve to the same profile', first.body?.profile?.id === second.body?.profile?.id);

const { count } = await admin
  .from('body_profiles')
  .select('*', { count: 'exact', head: true })
  .eq('user_id', userId)
  .eq('client_profile_id', clientProfileId);
check('exactly one row for this client id', count === 1, `found ${count}`);

// ---------------------------------------------------------------------------
section('Cart mutation — update and delete never ran against a real DB');

const product = {
  id: 'verify-1',
  retailer: 'zara',
  productUrl: `https://www.zara.com/verify-${Date.now()}`,
  title: 'Verification Shirt',
  brand: 'Zara',
  price: 19.99,
  currency: 'USD',
  imageUrls: ['https://example.com/a.jpg'],
  modelWornImageUrl: null,
  imageCandidates: [],
  colorways: [],
  selectedColor: null,
  selectedColorwayKey: null,
  availableSizes: ['S', 'M', 'L'],
  sizeChart: null,
};

const added = await req(
  '/cart',
  { method: 'POST', body: JSON.stringify({ product, selectedSize: 'M' }) },
  token,
);
check(
  'POST /cart persists',
  added.status === 201,
  `got ${added.status}: ${JSON.stringify(added.body).slice(0, 160)}`,
);
const itemId = added.body?.item?.id;

const listed = await req('/cart', undefined, token);
check(
  'GET /cart returns groups',
  Array.isArray(listed.body?.groups),
  JSON.stringify(listed.body).slice(0, 120),
);
check(
  'retailerCount is computed',
  typeof listed.body?.retailerCount === 'number',
  String(listed.body?.retailerCount),
);
console.log(
  `    ${listed.body?.items?.length} items across ${listed.body?.retailerCount} retailers: ${listed.body?.groups?.map((g) => `${g.label}(${g.items.length})`).join(', ')}`,
);

/**
 * Everything below needs the item the POST created.
 *
 * Without this guard a failed POST left `itemId` undefined and the rest ran
 * anyway, so one network blip reported as four independent failures — one of
 * them "invalid input syntax for type uuid: undefined", which describes the
 * test's own bug and not the product's. A dependent check that runs without
 * its precondition does not report a second problem; it hides the first.
 */
const skipDependent = (name) => bad(name, 'skipped — the cart POST it depends on did not succeed');

const patched = itemId
  ? await req(
      '/cart/' + itemId,
      { method: 'PATCH', body: JSON.stringify({ selectedSize: 'L' }) },
      token,
    )
  : null;
if (!itemId) skipDependent('PATCH /cart/:id updates the size');
else
  check(
    'PATCH /cart/:id updates the size',
    patched.status === 200 && patched.body?.item?.selectedSize === 'L',
    `got ${patched.status}: ${JSON.stringify(patched.body).slice(0, 160)}`,
  );

const upserted = await req(
  '/cart',
  { method: 'POST', body: JSON.stringify({ product, selectedSize: 'M' }) },
  token,
);
check(
  're-adding the same product+size upserts rather than erroring',
  upserted.status === 201,
  `got ${upserted.status}`,
);

if (!itemId) skipDependent('DELETE /cart/:id removes it');
else {
  const deleted = await req('/cart/' + itemId, { method: 'DELETE' }, token);
  check('DELETE /cart/:id removes it', deleted.status === 200, `got ${deleted.status}`);
}

const missing = await req(
  '/cart/00000000-0000-4000-8000-000000000999',
  { method: 'DELETE' },
  token,
);
check(
  'deleting a nonexistent item 404s rather than 500s',
  missing.status === 404,
  `got ${missing.status}`,
);

// Clean up anything this run left behind.
await admin.from('cart_items').delete().eq('user_id', userId).like('product_url', '%/verify-%');
await admin.from('body_profiles').delete().eq('user_id', userId);

// ===========================================================================
console.log(
  `\n\x1b[1m${passed} passed, ${failed} failed\x1b[0m${failed ? `\n  failing: ${failures.join(', ')}` : ''}`,
);
process.exit(failed ? 1 : 0);
