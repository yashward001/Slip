/**
 * End-to-end smoke test.
 *
 * Exercises the real paths against a running backend. Everything that does not
 * need a vendor key runs unconditionally; the live YouCam try-on runs only when
 * YOUCAM_API_KEY is set, and is skipped loudly otherwise.
 *
 *   pnpm build && pnpm smoke
 *
 * Assumes the backend is already listening on $PORT (default 8787).
 */

import { createHmac } from 'node:crypto';

const BASE = process.env.SMOKE_BASE_URL ?? `http://localhost:${process.env.PORT ?? 8787}`;

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  \x1b[31m✗\x1b[0m ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n\x1b[1m${title}\x1b[0m`);
}

async function req(path, init) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

// ---------------------------------------------------------------------------
// Synthetic pose: a ~175cm adult standing square to the camera.
//
// MediaPipe world landmarks are metres with the origin between the hips and y
// pointing down, so the crown is negative and the feet positive.
// ---------------------------------------------------------------------------
function syntheticWorldLandmarks() {
  const lm = (x, y, z = 0, visibility = 0.95) => ({ x, y, z, visibility });

  const points = new Array(33).fill(null).map(() => lm(0, 0));

  points[0] = lm(0, -0.7); // nose
  points[1] = lm(0.03, -0.72);
  points[2] = lm(0.035, -0.72);
  points[3] = lm(0.04, -0.72);
  points[4] = lm(-0.03, -0.72);
  points[5] = lm(-0.035, -0.72);
  points[6] = lm(-0.04, -0.72);
  points[7] = lm(0.08, -0.71); // left ear
  points[8] = lm(-0.08, -0.71); // right ear
  points[9] = lm(0.03, -0.66);
  points[10] = lm(-0.03, -0.66);
  points[11] = lm(0.2, -0.51); // left shoulder
  points[12] = lm(-0.2, -0.51); // right shoulder
  points[13] = lm(0.24, -0.24); // left elbow
  points[14] = lm(-0.24, -0.24); // right elbow
  points[15] = lm(0.26, 0.02); // left wrist
  points[16] = lm(-0.26, 0.02); // right wrist
  points[17] = lm(0.27, 0.08);
  points[18] = lm(-0.27, 0.08);
  points[19] = lm(0.27, 0.09);
  points[20] = lm(-0.27, 0.09);
  points[21] = lm(0.26, 0.07);
  points[22] = lm(-0.26, 0.07);
  points[23] = lm(0.13, 0.0); // left hip
  points[24] = lm(-0.13, 0.0); // right hip
  points[25] = lm(0.13, 0.45); // left knee
  points[26] = lm(-0.13, 0.45); // right knee
  points[27] = lm(0.13, 0.89); // left ankle
  points[28] = lm(-0.13, 0.89); // right ankle
  points[29] = lm(0.13, 0.92); // left heel
  points[30] = lm(-0.13, 0.92); // right heel
  points[31] = lm(0.15, 0.93); // left foot index
  points[32] = lm(-0.15, 0.93); // right foot index

  return points;
}

const SIZE_CHART = {
  garmentType: 'top',
  unit: 'cm',
  basis: 'body',
  source: 'adapter',
  measurements: {
    XS: { chest: 84, waist: 66, shoulder: 36 },
    S: { chest: 88, waist: 70, shoulder: 37.5 },
    M: { chest: 94, waist: 76, shoulder: 39 },
    L: { chest: 100, waist: 82, shoulder: 40.5 },
    XL: { chest: 108, waist: 90, shoulder: 42 },
  },
};

/**
 * Fail with an instruction rather than a stack trace when the backend is down.
 *
 * ECONNREFUSED from undici surfaces as forty lines of internal frames that say
 * nothing about what to do. The precondition is knowable up front, so check it
 * up front.
 */
async function requireBackend() {
  try {
    const res = await fetch(`${BASE}/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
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

// ===========================================================================

section('Health');
const health = await req('/health');
check('GET /health returns 200', health.status === 200, `got ${health.status}`);
check('reports storage state', typeof health.body?.dependencies?.storage === 'string');
check('reports task resolver mode', Boolean(health.body?.diagnostics?.taskResolver));
console.log(`    deps: ${JSON.stringify(health.body?.dependencies)}`);
console.log(`    diagnostics: ${JSON.stringify(health.body?.diagnostics)}`);

// ---------------------------------------------------------------------------
section('Fit engine — real math, no vendor key needed');

const landmarks = syntheticWorldLandmarks();
const profile = await req('/body-profile', {
  method: 'POST',
  body: JSON.stringify({
    heightCm: 175,
    poseLandmarks: landmarks,
    poseWorldLandmarks: landmarks,
  }),
});

check('POST /body-profile returns 201', profile.status === 201, `got ${profile.status}`);

const measurements = profile.body?.measurements;
if (measurements) {
  console.log(
    `    derived: shoulder ${measurements.shoulderWidthCm?.toFixed(1)}cm, ` +
      `chest ${measurements.chestCm?.toFixed(1)}cm, waist ${measurements.waistCm?.toFixed(1)}cm, ` +
      `hip ${measurements.hipCm?.toFixed(1)}cm, inseam ${measurements.inseamCm?.toFixed(1)}cm`,
  );
  check(
    'shoulder width is anatomically plausible (30–55cm)',
    measurements.shoulderWidthCm > 30 && measurements.shoulderWidthCm < 55,
    `${measurements.shoulderWidthCm?.toFixed(1)}cm`,
  );
  check(
    'chest circumference is plausible (60–140cm)',
    measurements.chestCm > 60 && measurements.chestCm < 140,
    `${measurements.chestCm?.toFixed(1)}cm`,
  );
  check(
    'inseam is plausible for 175cm (60–95cm)',
    measurements.inseamCm > 60 && measurements.inseamCm < 95,
    `${measurements.inseamCm?.toFixed(1)}cm`,
  );
}

// Pose quality gate
const badPose = await req('/body-profile', {
  method: 'POST',
  body: JSON.stringify({
    heightCm: 175,
    poseLandmarks: landmarks,
    poseWorldLandmarks: landmarks.map((p) => ({ ...p, visibility: 0.1 })),
  }),
});
check(
  'rejects an occluded pose rather than guessing',
  badPose.status === 400,
  `got ${badPose.status}`,
);
check('pose rejection is actionable', /visible|frame/i.test(badPose.body?.error?.message ?? ''));

// ---------------------------------------------------------------------------
section('Fit verdicts');

const profileId = profile.body?.profile?.id;
const fit = await req('/fit', {
  method: 'POST',
  body: JSON.stringify({ bodyProfileId: profileId, sizeChart: SIZE_CHART }),
});

check('POST /fit returns 200', fit.status === 200, `got ${fit.status}`);
const estimates = fit.body?.estimates ?? [];
check('scores every size in the chart', estimates.length === 5, `got ${estimates.length}`);
for (const e of estimates) {
  console.log(
    `    ${e.size.padEnd(3)} ${e.verdict.padEnd(10)} conf ${(e.confidence * 100).toFixed(0)}%  ${e.rationale}`,
  );
}
check(
  'verdicts are monotonic from small to large',
  (() => {
    const order = ['too_small', 'snug', 'good', 'loose', 'too_large'];
    const seq = estimates.map((e) => order.indexOf(e.verdict));
    return seq.every((v, i) => i === 0 || v >= seq[i - 1]);
  })(),
  estimates.map((e) => e.verdict).join(' → '),
);
console.log(`    recommended: ${fit.body?.recommendedSize}`);

// basis: unknown must reduce confidence AND say so
const unknownBasis = await req('/fit', {
  method: 'POST',
  body: JSON.stringify({
    bodyProfileId: profileId,
    sizeChart: { ...SIZE_CHART, basis: 'unknown' },
    sizes: ['M'],
  }),
});
const known = estimates.find((e) => e.size === 'M');
const unknown = unknownBasis.body?.estimates?.[0];
check(
  'basis:unknown lowers confidence',
  unknown && known && unknown.confidence < known.confidence,
  `${known?.confidence?.toFixed(2)} → ${unknown?.confidence?.toFixed(2)}`,
);
check(
  'basis:unknown emits an explicit caveat',
  unknown?.caveats?.includes('basis_unknown'),
  JSON.stringify(unknown?.caveats),
);
check(
  'basis:unknown is stated in the rationale, not hidden',
  /didn't say|rough read/i.test(unknown?.rationale ?? ''),
);

// ---------------------------------------------------------------------------
section('Lower-body guard — refuses before spending a credit');

const flatOnly = await req('/vto', {
  method: 'POST',
  body: JSON.stringify({
    bodyProfileId: profileId,
    garmentImageUrl: 'https://example.com/flat-trousers.jpg',
    modelWornImageUrl: null,
    garmentCategory: 'lower_body',
  }),
});
check('lower_body + flat shot only is refused', flatOnly.status === 422, `got ${flatOnly.status}`);
check(
  'refusal uses the specific code',
  flatOnly.body?.error?.code === 'lower_body_requires_worn_image',
  flatOnly.body?.error?.code,
);
check('refusal has honest user-facing copy', /worn/i.test(flatOnly.body?.error?.userMessage ?? ''));
console.log(`    "${flatOnly.body?.error?.userMessage}"`);

// ---------------------------------------------------------------------------
section('Size-chart fallback never fabricates');

// This route shipped returning a hardcoded t-shirt chart, so a jeans page at an
// unsupported retailer got fit verdicts for a different garment entirely.
const bogus = await req('/parse-size-chart', {
  method: 'POST',
  body: JSON.stringify({
    html: '<div>a jeans page from some random store, no chart anywhere</div>',
    productUrl: 'https://uniqlo.example/jeans',
  }),
});

check('POST /parse-size-chart responds', bogus.status === 200, `got ${bogus.status}`);
check(
  'returns null rather than inventing a chart',
  bogus.body?.sizeChart === null,
  JSON.stringify(bogus.body).slice(0, 160),
);
check('and reports zero confidence', bogus.body?.confidence === 0, String(bogus.body?.confidence));

// ---------------------------------------------------------------------------
section('Auth boundary — saving is gated, trying on is not');

// The product decision, asserted: everything except the cart works signed out.
const openRoutes = [
  ['GET', '/health'],
  ['POST', '/body-profile'],
  ['POST', '/vto'],
  ['POST', '/fit'],
];

for (const [method, path] of openRoutes) {
  const res = await req(path, method === 'GET' ? undefined : { method, body: '{}' });
  check(`${method} ${path} is reachable signed out`, res.status !== 401, `got ${res.status}`);
}

const cartUnauthed = await req('/cart');
check('GET /cart requires a session', cartUnauthed.status === 401, `got ${cartUnauthed.status}`);
check(
  'the 401 explains that try-on still works',
  /without an account/i.test(cartUnauthed.body?.error?.message ?? ''),
);
console.log(`    "${cartUnauthed.body?.error?.message}"`);

const cartWriteUnauthed = await req('/cart', { method: 'POST', body: '{}' });
check(
  'POST /cart requires a session',
  cartWriteUnauthed.status === 401,
  `got ${cartWriteUnauthed.status}`,
);

// ---------------------------------------------------------------------------
section('Cart durability rule');

const token = process.env.SMOKE_ACCESS_TOKEN;

if (!token) {
  console.log(
    '    \x1b[33m○ SKIPPED\x1b[0m — needs a signed-in token. Run `pnpm seed`, sign in as the\n' +
      '      demo account, and rerun with SMOKE_ACCESS_TOKEN=<jwt>.\n' +
      '      The rule is still enforced by the type, a unit test, and a DB CHECK constraint.',
  );
} else {
  const ephemeral = await req('/cart', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      product: {
        id: 'p1',
        retailer: 'zara',
        productUrl: 'https://www.zara.com/x',
        title: 'Shirt',
        brand: 'Zara',
        price: 1,
        currency: 'USD',
        imageUrls: ['https://example.com/a.jpg'],
        modelWornImageUrl: null,
        availableSizes: ['M'],
        sizeChart: null,
      },
      selectedSize: 'M',
      tryOnResult: { kind: 'ephemeral', url: 'https://yce.example/x.jpg', expiresAt: 'now' },
    }),
  });

  check(
    'cart refuses an ephemeral try-on URL',
    ephemeral.status === 422,
    `got ${ephemeral.status}`,
  );
  check(
    'refusal explains the 2-hour expiry',
    ephemeral.body?.error?.code === 'storage_required_for_cart',
    ephemeral.body?.error?.code,
  );
}

// ---------------------------------------------------------------------------
section('Webhook signature verification');

const TEST_SECRET = 'whsec_' + Buffer.from('smoke-test-secret-key-material').toString('base64');
const webhookBody = JSON.stringify({
  created_at: 1,
  data: { task_id: 'T', task_status: 'success' },
});
const webhookId = 'msg_smoke';
const timestamp = Math.floor(Date.now() / 1000).toString();
const validSig =
  'v1,' +
  createHmac('sha256', Buffer.from(TEST_SECRET.slice('whsec_'.length), 'base64'))
    .update(`${webhookId}.${timestamp}.${webhookBody}`)
    .digest('base64');

const webhookHeaders = (sig, ts = timestamp) => ({
  'webhook-id': webhookId,
  'webhook-timestamp': ts,
  'webhook-signature': sig,
});

const forged = await req('/webhooks/youcam', {
  method: 'POST',
  headers: webhookHeaders('v1,Zm9yZ2VkCg=='),
  body: webhookBody,
});
check(
  'forged signature is rejected',
  forged.status === 401 || forged.status === 503,
  `got ${forged.status} (503 = no secret configured, also a rejection)`,
);

const unsigned = await req('/webhooks/youcam', { method: 'POST', body: webhookBody });
check(
  'unsigned delivery is rejected',
  unsigned.status === 401 || unsigned.status === 503,
  `got ${unsigned.status}`,
);

if (process.env.YOUCAM_WEBHOOK_SECRET === TEST_SECRET) {
  const stale = await req('/webhooks/youcam', {
    method: 'POST',
    headers: webhookHeaders(validSig, '1000000000'),
    body: webhookBody,
  });
  check('stale timestamp is rejected (replay guard)', stale.status === 401, `got ${stale.status}`);
} else {
  console.log(
    '    \x1b[33m○\x1b[0m valid-signature acceptance not tested — rerun with ' +
      `YOUCAM_WEBHOOK_SECRET='${TEST_SECRET}'`,
  );
}

// ---------------------------------------------------------------------------
section('Live YouCam try-on');

if (!process.env.YOUCAM_API_KEY) {
  console.log(
    '    \x1b[33m○ SKIPPED\x1b[0m — YOUCAM_API_KEY is not set.\n' +
      '      Add it to .env, restart the backend, and rerun: pnpm smoke',
  );
} else {
  // 1x1 px jpeg stand-in; a real run needs a genuine upper-body portrait.
  const portrait =
    process.env.SMOKE_PORTRAIT_DATA_URL ??
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

  const liveProfile = await req('/body-profile', {
    method: 'POST',
    body: JSON.stringify({
      heightCm: 175,
      poseLandmarks: landmarks,
      poseWorldLandmarks: landmarks,
      tryOnPortraitDataUrl: portrait,
    }),
  });
  check(
    'body profile with portrait created',
    liveProfile.status === 201,
    `got ${liveProfile.status}`,
  );

  const garment =
    process.env.SMOKE_GARMENT_URL ??
    'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=1024';

  const started = await req('/vto', {
    method: 'POST',
    body: JSON.stringify({
      bodyProfileId: liveProfile.body?.profile?.id,
      garmentImageUrl: garment,
      garmentCategory: 'upper_body',
    }),
  });

  console.log(`    POST /vto → ${started.status} ${JSON.stringify(started.body).slice(0, 400)}`);
  check(
    'try-on task created or failed with a typed vendor error',
    started.status === 202 || Boolean(started.body?.error?.code),
    `status ${started.status}`,
  );

  if (started.status === 202 && started.body?.taskId) {
    const result = await req(`/vto/${started.body.taskId}`);
    console.log(`    GET /vto/:id → ${result.status} ${JSON.stringify(result.body).slice(0, 400)}`);
    check(
      'poll returns a terminal or in-progress state',
      [200, 202, 422].includes(result.status),
      `got ${result.status}`,
    );
    if (result.body?.result) {
      check(
        'result is tagged persisted or ephemeral',
        ['persisted', 'ephemeral'].includes(result.body.result.kind),
        result.body.result.kind,
      );
      console.log(`    result kind: ${result.body.result.kind}`);
    }
  }
}

// ===========================================================================
console.log(
  `\n\x1b[1m${passed} passed, ${failed} failed\x1b[0m` +
    (failed ? `\n  failing: ${failures.join(', ')}` : ''),
);
process.exit(failed ? 1 : 0);
