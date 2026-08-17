/**
 * Seed the documented demo account.
 *
 *   node --env-file=.env scripts/seed-demo.mjs
 *
 * Creates (or resets) a confirmed email+password user and populates their cart
 * with items from three different retailers, so the cross-retailer view is
 * already populated the moment someone signs in.
 *
 * Why this exists: the hackathon requires a repo judges can run. Google OAuth
 * needs the extension's `chromiumapp.org` callback registered in the Supabase
 * dashboard, which a fresh clone will not have — so an OAuth-only build reads
 * as *broken* rather than as gated. The password path is the way through.
 *
 * Idempotent: safe to run repeatedly.
 */

import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const DEMO_EMAIL = 'judge@slip.demo';
export const DEMO_PASSWORD = 'TryItOn2026!';

if (!url || !serviceKey) {
  console.error(
    '\x1b[31mSUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.\x1b[0m\n' +
      'Run with: node --env-file=.env scripts/seed-demo.mjs',
  );
  process.exit(1);
}

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Cart items spanning three retailers — the whole point of the product. */
const DEMO_ITEMS = [
  {
    retailer: 'zara',
    product_url: 'https://www.zara.com/us/en/regular-fit-boat-neck-t-shirt-p04231305.html',
    selected_size: 'M',
    product: {
      id: '550329804',
      retailer: 'zara',
      productUrl: 'https://www.zara.com/us/en/regular-fit-boat-neck-t-shirt-p04231305.html',
      title: 'Regular Fit Boat Neck T-Shirt',
      brand: 'Zara',
      price: 29.9,
      currency: 'USD',
      colorways: [],
      selectedColor: 'Ecru',
      selectedColorwayKey: '550329804::Ecru',
      imageUrls: [
        'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_1_1_1.jpg',
      ],
      modelWornImageUrl:
        'https://static.zara.net/photos/2024/I/0/1/p/4231/305/422/2/w/1920/4231305422_1_1_1.jpg',
      imageCandidates: [],
      availableSizes: ['S', 'M', 'L', 'XL'],
      sizeChart: null,
    },
  },
  {
    retailer: 'hm',
    product_url: 'https://www2.hm.com/en_us/productpage.1348295003.html',
    selected_size: '32/32',
    product: {
      id: '1348295',
      retailer: 'hm',
      productUrl: 'https://www2.hm.com/en_us/productpage.1348295003.html',
      title: 'Wide-Leg Jeans',
      brand: 'H&M',
      price: 49.99,
      currency: 'USD',
      colorways: [],
      selectedColor: 'Dark denim blue',
      selectedColorwayKey: '1348295003::Dark denim blue',
      imageUrls: [
        'https://image.hm.com/assets/hm/73/db/73dbe07211c0410855b6cb5576f59e1e03adf3f1.jpg?imwidth=768',
      ],
      modelWornImageUrl:
        'https://image.hm.com/assets/hm/73/db/73dbe07211c0410855b6cb5576f59e1e03adf3f1.jpg?imwidth=768',
      imageCandidates: [],
      availableSizes: ['30/32', '31/32', '32/30', '32/32', '33/32', '34/32'],
      sizeChart: null,
    },
  },
  {
    retailer: 'shein',
    product_url: 'https://us.shein.com/demo-oversized-hoodie-p-00000000.html',
    selected_size: 'L',
    product: {
      id: 'demo-shein-1',
      retailer: 'shein',
      productUrl: 'https://us.shein.com/demo-oversized-hoodie-p-00000000.html',
      title: 'Oversized Drop-Shoulder Hoodie',
      brand: 'Shein',
      price: 18.5,
      currency: 'USD',
      colorways: [],
      selectedColor: 'Charcoal',
      selectedColorwayKey: 'demo-shein-1::Charcoal',
      imageUrls: [],
      modelWornImageUrl: null,
      imageCandidates: [],
      availableSizes: ['M', 'L', 'XL'],
      sizeChart: null,
    },
  },
];

async function findOrCreateUser() {
  const { data: list } = await admin.auth.admin.listUsers({ perPage: 200 });
  const existing = list?.users.find((user) => user.email === DEMO_EMAIL);

  if (existing) {
    // Reset the password so the documented credentials always work, even if
    // someone changed them while poking around.
    await admin.auth.admin.updateUserById(existing.id, { password: DEMO_PASSWORD });
    console.log(`Reusing demo user ${existing.id}`);
    return existing.id;
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'Slip Demo' },
  });

  if (error || !data.user) throw new Error(`Could not create demo user: ${error?.message}`);
  console.log(`Created demo user ${data.user.id}`);
  return data.user.id;
}

const userId = await findOrCreateUser();

// The signup trigger normally creates this; do it explicitly in case the
// trigger is missing on a hand-built database.
await admin.from('profiles').upsert({ id: userId, display_name: 'Slip Demo', height_cm: 178 });

// Replace rather than append, so re-running does not accumulate duplicates.
await admin.from('cart_items').delete().eq('user_id', userId);

const { error } = await admin.from('cart_items').insert(
  DEMO_ITEMS.map((item) => ({
    user_id: userId,
    retailer: item.retailer,
    product_url: item.product_url,
    product: item.product,
    selected_size: item.selected_size,
    // Deliberately null: a seeded YouCam URL would be expired on arrival, and
    // the CHECK constraint would reject it anyway.
    try_on_image_url: null,
  })),
);

if (error) throw new Error(`Could not seed cart: ${error.message}`);

console.log(`\nSeeded ${DEMO_ITEMS.length} cart items across 3 retailers.`);
console.log(`\n  Email:    ${DEMO_EMAIL}`);
console.log(`  Password: ${DEMO_PASSWORD}\n`);

// ---------------------------------------------------------------------------
// Body profile + try-on photo, so a judge can render immediately.
//
// Without this, the first thing a judge must do is upload a photograph of
// themselves — a big ask from a stranger with a scoring sheet. The demo
// account instead arrives wearing a stock model as its mannequin: sign in,
// open a product, press "Try it on". Measurements are typed-in (source
// 'manual'), sized to the model in the photo, so fit verdicts are coherent
// with the try-on renders.
// ---------------------------------------------------------------------------

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { measurementsFromManual } from '../packages/shared/dist/fit/manual.js';

const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'try-on-results';
const PORTRAIT_FILE = join(dirname(fileURLToPath(import.meta.url)), 'assets/demo-portrait.jpg');

/** Roughly the model in the photo: tall and slim. */
const DEMO_BODY = { heightCm: 185, chestCm: 94, waistCm: 78, hipCm: 94 };

async function ensureBodyProfile() {
  // Newest-profile-wins is the read rule, so one good row is enough. Reuse it
  // rather than appending a new profile on every seed run.
  const { data: existing } = await admin
    .from('body_profiles')
    .select('id, portrait_path')
    .eq('user_id', userId)
    .eq('source', 'manual')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const profileId = existing?.id ?? crypto.randomUUID();
  const portraitPath = `${userId}/portrait-${profileId}.jpg`;

  // Upsert the photo every run: a stable path means re-seeding repairs a
  // deleted or corrupted object instead of erroring on it.
  const bytes = await readFile(PORTRAIT_FILE);
  const { error: uploadError } = await admin.storage
    .from(BUCKET)
    .upload(portraitPath, bytes, { contentType: 'image/jpeg', upsert: true });
  if (uploadError) throw new Error(`Could not upload demo portrait: ${uploadError.message}`);

  const { measurements } = measurementsFromManual(DEMO_BODY);

  const { error: rowError } = await admin.from('body_profiles').upsert({
    id: profileId,
    user_id: userId,
    height_cm: DEMO_BODY.heightCm,
    // Manual profiles carry no pose — there is no photo-derived skeleton to
    // fabricate, and the schema's CHECK enforces exactly that.
    pose_landmarks: null,
    pose_world_landmarks: null,
    source: 'manual',
    measurements,
    portrait_path: portraitPath,
    portrait_content_type: 'image/jpeg',
    // Any previous YouCam file id referenced a different photo.
    youcam_file_id: null,
    youcam_file_expires_at: null,
  });
  if (rowError) throw new Error(`Could not seed body profile: ${rowError.message}`);

  console.log(
    `${existing ? 'Refreshed' : 'Created'} demo body profile ${profileId} with portrait.`,
  );
}

await ensureBodyProfile();
console.log('The demo account can try on immediately — no photo upload needed.');
