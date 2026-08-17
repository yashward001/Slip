# Slip

Cross-site virtual try-on and fit estimation.

A browser extension detects when you're on a clothing product page at a supported retailer, scrapes the garment and its size chart, and lets you try it on your own body via YouCam's Apparel VTO API. It also estimates whether a given size will actually fit, using a body profile built from a photo — MediaPipe Pose landmarks scaled by the one real measurement you type in, your height. Anything you like goes into a universal cart that spans retailers — and items from different shops can be tried on *together*, layered onto one photo in the order they'd be worn.

> **Status.** Extension-only submission. Everything is real: auth, the
> cross-retailer cart and outfit chaining, the YouCam client, the fit engine,
> onboarding, and product extraction — verified end-to-end against the live
> API. Installs, typechecks, builds, and passes `pnpm test` (170),
> `pnpm verify:extension` (41), and `pnpm verify:live` (74).

## Judge quickstart — clean clone to working demo

Node ≥ 22.12, pnpm 10, Chrome. About ten minutes, most of it Supabase.

```bash
git clone <this repo> && cd youCam
pnpm install
cp .env.example .env

# The pose model is a 5.5MB binary, not in git:
curl -o packages/scan/public/models/pose_landmarker_lite.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
```

**Supabase (free tier is fine):**

1. Create a project at [supabase.com](https://supabase.com). From **Project
   Settings → API**, copy the project URL, the `anon` key, and the
   `service_role` key into `.env` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`; also mirror the first two into the `VITE_*`
   variants). Set `SUPABASE_STORAGE_BUCKET=try-on-results`.
2. In the **SQL editor**, paste and run each file in `supabase/migrations/` in
   order, `0001` through `0006`. (Migration `0002` also creates the storage
   bucket and its policies.)

**YouCam:** put your Perfect Corp API key and secret in `YOUCAM_API_KEY` /
`YOUCAM_API_SECRET`. Try-on calls the AI Clothes Try-On endpoint
(`/s2s/v2.0/task/cloth-v4`).

**Run it:**

```bash
pnpm build
pnpm seed                                      # creates judge@slip.demo (below)
node --env-file=.env packages/backend/dist/index.js   # backend on :8787
```

**Load the extension:** `chrome://extensions` → enable **Developer mode** →
**Load unpacked** → select `packages/extension/dist`.

**Judge it:** open a product page on zara.com or hm.com (e.g. any Zara
t-shirt), click the Slip icon, and sign in with the demo account — one click
via **"Judging Slip? Use the demo account"** on the sign-in card, or
`judge@slip.demo` / `TryItOn2026!`. Measurements and a try-on photo restore
from the account; the size estimate runs by itself; **Try it on** renders the
garment on the demo body. Save two items from different shops and open the
**Cart** tab to try them on together.

Sanity checks at any point: `pnpm verify:live` (74 checks against the running
backend and your Supabase project) and `pnpm verify:extension` (41 static
checks on the built extension).

## Try it without an account

**Auth gates saving, not trying on.** Detect a product, scan your body, run a
full try-on — no signup. You are only asked to sign in when you try to _keep_
something.

That is a deliberate product decision and it falls out of the architecture:
`TryOnResult` already distinguishes an `'ephemeral'` result (preview, expires in
two hours) from a `'persisted'` one (re-hosted in our storage, durable). A
persisted result needs somewhere to persist _to_, which means a user. **The auth
boundary and the durability boundary are the same line**, so there is one rule
to enforce rather than two that can drift apart.

A signed-out body profile lives in `chrome.storage.local` only, and is migrated
into the account on first sign-in — idempotently, so signing in twice cannot
duplicate or lose the scan.

### Demo account

Google OAuth needs the extension's callback URL registered in Supabase, which a
fresh clone will not have. So there is a password account that always works:

|              |                   |
| ------------ | ----------------- |
| **Email**    | `judge@slip.demo` |
| **Password** | `TryItOn2026!`    |

Create it with `pnpm seed`. It arrives with three cart items from three
different retailers, so the cross-retailer view is populated immediately.

## Architecture

Three rules the code is built around:

**1. The extension is thin.** The content script scrapes the DOM and captures input. Every YouCam call and all fit math happens on the backend. The YouCam API key never appears in extension, mobile, or scan code — `services/youcam.ts` is the only module permitted to read it.

**2. One brain, many clients.** Shared types, the fit engine, and the retailer adapters live in `@slip/shared`, consumed by all four other packages.

**3. One pose implementation.** `@slip/scan` is a small web page the backend serves at `/scan`, embedded by the side panel in an iframe. MediaPipe Pose runs there and nowhere else.

```
extension ──┐                ┌──► YouCam VTO      (secret)
            ├──► backend ────┼──► LLM chart parse (secret)
  /scan ────┘        │       └──► Supabase        (service-role, secret)
                     └──────────► Supabase Storage (re-hosted try-on results)

     all clients ──────► @slip/shared (types · fit engine · adapters)
```

## Extraction is tiered, not per-retailer

The biggest structural decision in the codebase. Product data comes from three
tiers, and a retailer adapter owns none of them outright:

| Tier  | What                                                 | Where                     |
| ----- | ---------------------------------------------------- | ------------------------- |
| **1** | schema.org JSON-LD — generic, retailer-agnostic      | `@slip/shared/extract`    |
| **2** | Retailer enrichment, in practice only the size chart | `@slip/shared/adapters`   |
| **3** | LLM parse of raw HTML                                | backend `services/llm.ts` |

Tier 1 does the real work. H&M and Zara both publish a schema.org
**`ProductGroup`** (not `Product` — the group is what carries `hasVariant`), as
does much of e-commerce, so one correct parser covers far more ground than any
number of bespoke scrapers. A new retailer costs a hostname entry, not a
scraper, and an unsupported retailer works the moment it's granted a host
permission.

Variants are the cross product of colour and size, but **images attach to the
colour**. So extraction groups by colourway, not variant: `Product.colorways`
holds them all, and `imageUrls` / `availableSizes` / `modelWornImageUrl` are
always resolved for the selected one.

### Colourways are keyed by article id, never colour name

This one is subtle and it bites. On the H&M Wide-Leg Jeans page, `1348295002`
and `1348295003` are **both** labelled "Dark denim blue" — same name, same
price, same description, different images and different product URLs. Two
washes the retailer labels identically.

Grouping by colour name merges them into one colourway holding 24 variants
across 12 sizes: every size duplicated, and an arbitrary winner for the garment
image. That image is what goes to the VTO API as `ref_file_url`, so the user
would try on a garment they were never looking at, with nothing reporting an
error anywhere. Silent and wrong.

The key is therefore `{articleId}::{color}` — article id alone would merge
distinct colours on retailers that serve every colourway from one URL, and
colour alone is the bug. The article id comes from `offers.url`
(`productpage.1348295003.html`) or the SKU prefix, and doubles as the key for
H&M's size-guide endpoint.

### Zara: real garment measurements, and a free answer to `basis`

Zara serves per-size measurements from a REST endpoint —
`/itxrest/4/catalog/store/{storeId}/product/{productId}/size-measure-guide` —
so there's no DOM scraping and no modal to open. The response settles the one
ambiguity that can _invert_ a fit verdict, structurally:

```
sizeGuideInfo    → body measurements → basis: 'body'
measureGuideInfo → flat garment      → basis: 'garment'
```

We read that field and never infer basis from the numbers. Garment wins when
both are present; `'unknown'` only when neither is.

Two details worth knowing, both now confirmed against captured payloads:

- Measurements are keyed off `tableTitleZone`, never `zoneId`. Tops and bottoms
  reuse all five zone letters A–E for **entirely different measurements** and
  share not one zone name: `zoneId: "A"` is chest on a tee and waist on a jean.
  Keying on the letter would map waist into the chest field.

  | zoneId | tops                      | bottoms                        |
  | ------ | ------------------------- | ------------------------------ |
  | A      | `zone-name-chest`         | `zone-name-waist`              |
  | B      | `zone-name-front-length`  | `zone-name-hips`               |
  | C      | `zone-name-sleeve-length` | `zone-name-front-length-lower` |
  | D      | `zone-name-back-width`    | `zone-name-front-rise`         |
  | E      | `zone-name-arm-width`     | `zone-name-back-rise`          |

- Flat charts publish girths as **half-measures**, doubled at parse time so
  every chart leaves the adapter as a circumference. Per-measurement, not
  blanket. The bottoms data confirms it empirically: size 28 flat waist
  37.0 × 2 = 74 cm against a 28in (71.1 cm) nominal body waist, ~3 cm of ease;
  size 36 gives 98 cm against 91.4 cm, ~6.6 cm on a loose fit. Meanwhile
  `front-length-lower` is 104.5 cm and both rises are absolute — doubling
  those would be worse than not doubling at all.

**One open question, deliberately unresolved.** `zone-name-arm-width` reads
21.5 cm at size S. If that is a flat half-circumference it doubles to a 43 cm
bicep — plausible but large for a size S tee. The data does not settle it, so
arm width is excluded from verdicts entirely rather than fed in with a guessed
factor. There is a test asserting it never reaches a chart.

`storeId` comes from `window.zara.viewPayload.clientAppConfig.store.id`, never
hardcoded — hardcoding would pin every user to the US catalogue and produce
measurements for the wrong regional sizing. There's a documented US fallback
that warns when it fires.

`productId` must be the **colour-level** id from
`product.detail.colors[].productId`, not `product.id`. On the LOOSE FIT JEANS
page the parent is `556140702` while the four colourways carry `556169732`,
`556169729`, and so on; passing the parent returns no chart. This also means
the guide is per colourway and must be re-fetched when the selected colour
changes.

This is also the one place a content script makes a network call. It has to:
the request must be same-origin and carry the user's own session, which the
backend has neither of. No Slip credential is involved — it's Zara's endpoint
on Zara's page.

Incidentally, `viewPayload.product.extraInfo` shows Zara already ships
`isVirtualTryOnSupported` and `isSizeRecommender` on their own site. That
validates the demand and sharpens the pitch: the interesting product isn't
try-on at one retailer, it's try-on that follows you across all of them.

### H&M: numeric sizing beats the chart anyway

H&M's JSON-LD has no measurements and the size guide is a client-rendered
modal. The adapter checks `__NEXT_DATA__` first, then a rendered table, and
returns `null` if neither yields anything — it will not synthesise a chart.

But for jeans it barely matters. H&M sizes are `"32/32"` — waist and inseam in
inches — which states the intended body measurements _directly_, with no chart
to scrape and no basis to resolve. `sizeChartFromNumericSizes` turns those
labels into a chart tagged `source: 'derived-from-size-label'`, and the
pipeline deliberately keeps it over a scraped one for bottoms.

> The `__NEXT_DATA__` key path was not captured, so `findMeasurementTable`
> searches the tree structurally rather than indexing a path we'd be guessing
> at. Replace it with a direct path once a real payload is in hand.

### Shein: registered, but no scraper

Shein serves an anti-bot CAPTCHA to automated navigation, so its markup hasn't
been mapped and no bypass was attempted. Writing selectors against markup
nobody has seen produces a scraper that looks finished and silently returns
nothing.

This is a markup-knowledge gap, not a product one — a content script runs in
the user's own session on a page they opened, which isn't bot traffic. So
Shein keeps a registry entry with `hostnames` and no extraction logic:
that's what generates the host permission, and tier 1 handles it like any
other site. Deleting the file would leave Slip unable to run on Shein at all,
which is strictly worse than running generically.

## Packages

| Package           | What it is                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `@slip/shared`    | Types, fit engine, retailer adapters, VTO reference rules. No `chrome.*`, no `process.env`, no secrets. |
| `@slip/extension` | MV3 extension. Vite + CRXJS, React, Side Panel API, Zustand.                                            |
| `@slip/scan`      | The body-scan page. MediaPipe Pose, plain TS, built to static assets the backend serves.                |
| `@slip/mobile`    | Expo managed workflow, expo-router, `react-native-webview`.                                             |
| `@slip/backend`   | Hono on Node. Deploy target Railway.                                                                    |

## Setup

Requires Node ≥ 22.12 and pnpm 10.

```bash
pnpm install
cp .env.example .env      # then fill it in — see the comments in that file

# The pose model is a 5.5MB binary, not in git:
curl -o packages/scan/public/models/pose_landmarker_lite.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task

pnpm build
```

## Running

```bash
pnpm dev          # backend (:8787) + extension watch (:5173) + scan (:5174)
pnpm dev:mobile   # Expo dev server
pnpm smoke        # end-to-end checks against a running backend
```

`pnpm smoke` exercises the fit engine, the pose quality gate, the lower-body guard, the cart durability rule, and webhook signature verification. The live YouCam try-on runs only when `YOUCAM_API_KEY` is set and is skipped loudly otherwise.

### Loading the extension in Chrome

1. `pnpm dev` (or `pnpm --filter @slip/extension build` for a static build).
2. Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `packages/extension/dist`.
3. Copy the extension ID from the card. Add `chrome-extension://<that-id>` to `CORS_ALLOWED_ORIGINS` in `.env` and restart the backend. (Development already allows any `chrome-extension://` origin; you need this for production.)
4. Visit a product page on Zara, H&M, or Shein and click the Slip icon.

The panel opens on any page; on unsupported sites it says so rather than doing nothing. Content-script matches and `host_permissions` are generated from the adapter registry — adding a retailer to `@slip/shared` is the only edit needed.

### Running the mobile app

```bash
pnpm dev:mobile
```

Scan the QR code with Expo Go. On a physical device `localhost` points at the phone — set `EXPO_PUBLIC_API_BASE_URL` to your machine's LAN IP, or the scan WebView won't load.

## The YouCam integration

Base URL `https://yce-api-01.makeupar.com`, auth `Authorization: Bearer <key>`.

### The upload asymmetry

The two images in a try-on are not alike, and this shapes the whole client:

- **The garment is never uploaded.** `ref_file_url` accepts any public URL, and retailer product images already are one. It passes straight through.
- **The person is uploaded once.** Register → PUT to a presigned S3 URL → get a `file_id` good for **30 days**, stored on `body_profiles`.

So the steady state is one POST with two references and no bytes on the wire. `ensurePersonFileId` is the only code path that ever uploads.

### Documented constraints, encoded in the client

| Constraint          | Value                                       | Where it's enforced                         |
| ------------------- | ------------------------------------------- | ------------------------------------------- |
| Result URL lifetime | **2 hours**                                 | `services/storage.ts` — re-hosts on success |
| `task_id` queryable | 24h                                         | `services/tasks.ts` record TTL              |
| `file_id` lifetime  | 30 days                                     | `isFileRefValid`, re-uploads when lapsed    |
| Rate limit          | 250 / 300s per IP **and** per token, ~5 QPS | `services/rate-limit.ts` token bucket       |
| Formats / size      | jpg, png / ≤10MB / ≤4096px                  | `validateImage`                             |

Errors are a closed discriminated union (`TryOnErrorCode`), not strings. `error_pose` and `error_invalid_src` get real recovery copy, because they're the two a user actually hits during onboarding and both are fixable by retaking the photo.

### Webhooks

Polling is implemented but is a liability: the docs warn a task left unpolled can expire, return `InvalidTaskId`, and **still consume credits**. `POST /webhooks/youcam` implements Standard Webhooks verification (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`, HMAC-SHA256 over `{id}.{timestamp}.{raw body}`, timing-safe compare, 5-minute replay window).

To switch over: register the endpoint in the PerfectCorp console, set `YOUCAM_WEBHOOK_SECRET`, then return `webhookResolver` from `resolver()` in `services/tasks.ts`. No caller changes — that's what the `TaskResolver` interface is for.

## Two design decisions worth understanding

### Why the scan takes two photos

The docs' integration guide says "full-body photo"; the file spec says "upper body only, from the chest upwards … shoulders visible … occupies ≥80% of frame," and `error_invalid_src` is defined as _"Source shows only lower body or feet."_

This isn't ambiguity to A/B — the spec is a portrait requirement, and it collides with the fit engine. `deriveMeasurements` scales everything by the crown-to-ankle span; you cannot get a scale factor, hip width, or inseam from a chest-up photo. **The two features need different photos.** So `/scan` captures both: a full-body shot that never leaves the device (landmarks only) and an upper-body portrait that's uploaded once.

### Why try-on results are re-hosted

YouCam result URLs die after two hours. A cart item holding one writes successfully, looks correct in a demo, and renders as a broken image later — silent corruption with a two-hour fuse.

So durability is in the type:

```ts
type TryOnResult =
  | { kind: 'persisted'; url: string }
  | { kind: 'ephemeral'; url: string; expiresAt: string; reason: 'storage_not_configured' };
```

`AddCartItemRequest.tryOnResult` accepts only `'persisted'`, so a TypeScript caller cannot save an expiring URL. The runtime check in `routes/cart.ts` covers untyped callers, and migration `0002` adds a CHECK constraint as the last backstop.

The preview path accepts either and keeps working without Supabase. The saving path deliberately does not. The server **warns loudly in development and refuses to boot in production** when storage is unconfigured.

## Known limitations

**Lower-body try-on will fail on much of our own target inventory.** The spec states that for `lower_body`, "only actual worn outfits are supported, not standalone product images." Zara, H&M, and Shein mostly publish flat product shots for bottoms.

Handled explicitly rather than papered over. Images are **ranked with a
confidence score** rather than picked, so the system knows the difference
between "this is a model shot" and "this is the first image and might be one":

- `extract/images.ts` scores each URL — explicit `model`/`outfit` tokens score
  high, `packshot`/`flatlay`/`detail` score near zero, and a signal-free lead
  image gets 0.6 because both H&M and Zara conventionally lead on-model.
- `resolveGarmentReference` refuses `lower_body`/`full_body` when nothing
  clears `MODEL_WORN_MIN_CONFIDENCE`, **before a credit is spent**, and reports
  the failing score so the refusal is debuggable.
- For `upper_body` a flat shot is allowed but returns a `warning`, so the UI
  can set expectations instead of silently promising a good result.

These are URL heuristics, not image classification — which is exactly why the
output carries a confidence and a reason. An adapter with access to real
image-type metadata should override them via `rankImages`.

Other limitations:

- Zara's `zone-name-arm-width` basis is unresolved, so arm width is excluded
  from fit verdicts.
- H&M's full 48-variant `ProductGroup` block is reconstructed to the real
  counts and article/SKU/URL relationships, not captured verbatim. The two Zara
  measure guides and the H&M size guide **are** captured — see the `_captured`
  block in each file under `test/fixtures/captured/`.
- Rate limiting and the task registry are in-process. Multiple instances behind one NAT would each keep their own bucket and could collectively exceed the per-IP limit. The fix for both is a shared Redis.
- `garment_category` defaults to `auto` unless an adapter is confident — a wrong explicit category costs a credit before failing with `error_apply_region_mismatch`.
- Auth is not wired. `userId` is a placeholder and the cart is mock-backed.

## Sign-in setup

Auth is **Google OAuth via `chrome.identity.launchWebAuthFlow`**, with
email+password as a secondary path.

Magic link is a poor fit for MV3 specifically: the email link opens a browser
tab, and getting the resulting session back into a side panel needs a token
hand-off page you host and secure. `launchWebAuthFlow` is purpose-built —
Chrome opens the provider's flow in a managed window and hands the callback URL
straight back. No page to host, nothing to secure.

Two MV3 details that are easy to get wrong:

- **No `localStorage`.** A service worker has none. The Supabase client uses a
  `chrome.storage.local` adapter, and is constructed **in the service worker**,
  not the side panel — panels are destroyed on close, so a session held there
  would vanish every time the user looked away.
- **`/scan` gets the token explicitly.** Cookies are not shared with the
  extension's origin, so the side panel passes the access token to the iframe
  rather than assuming a shared session.

### The step that silently breaks a fresh clone

Register the extension's redirect URL in **Supabase → Authentication → URL
Configuration → Redirect URLs**:

```
https://<your-extension-id>.chromiumapp.org/
```

The extension id appears on the card in `chrome://extensions` after your first
unpacked load. Without this, Google sign-in fails with a redirect mismatch and
nothing in the extension explains why. Use the demo account until it is set.

## Database

```bash
supabase db push        # or paste the migrations into the SQL editor
```

`0001_init.sql` creates `profiles`, `body_profiles`, `cart_items` with RLS on all three, every policy scoped to `auth.uid()`. `0002_youcam_and_storage.sql` adds the YouCam file reference, world landmarks, the `try-on-results` storage bucket with per-user path policies, and the CHECK constraint above. `0003_cart_and_auth.sql` adds the cart's real columns, `FORCE ROW LEVEL SECURITY` on all three tables, and the idempotency key for anonymous-profile migration. `0004_fix_try_on_url_constraint.sql` corrects that CHECK constraint, which originally guarded `makeupar.com` — YouCam's _API_ host — while real results are served from presigned S3 URLs on `amazonaws.com`, so it never matched anything. It is now a whitelist requiring our own storage path. `0005_manual_measurements.sql` makes the landmark columns nullable and adds `source`, so a profile can be typed rather than scanned — Chrome refuses to draw a camera permission prompt over a side panel, which left the extension unable to onboard at all. A CHECK keeps the invariant that a `'scan'` row must still carry the landmarks it claims to be derived from, and the backend refuses to boot without the column rather than failing the scan path at runtime. `0006_portrait_storage.sql` adds `portrait_path` and `portrait_content_type`, so the try-on photo survives a restart: it previously lived only in the server process and was exchanged for a YouCam `file_id` on first use, which lost it in the window between adding a photo and using one — a window that stops being an edge case now that photos are added later than measurements. A CHECK keeps the path and its content type set together, since a path without a type cannot be re-uploaded when the 30-day file id lapses.

### Verifying RLS actually holds

A policy that is written but never applied looks completely correct everywhere
you would normally look — the migration reads fine, and the dashboard shows the
rows because the service role bypasses RLS. It only leaks in production, under
a real user's anon-key session.

So there are two checks, and **both need a live database**:

```bash
# SQL: assumes two identities in-process, asserts neither can see the other
psql "$DATABASE_URL" -f supabase/verify_rls.sql

# Node: signs in as two real users through the anon key
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… pnpm test
```

Without those variables the RLS suite **skips loudly** rather than passing
vacuously — a green run with no database is not evidence of isolation.

### `pnpm verify:live`

Three bugs shipped because a graceful fallback stood in for a real dependency:
in-memory body profiles, ephemeral try-on results, and a vitest run with no
`.env`. Each degradation was deliberate and each one hid a break until the
dependency arrived — so the branches those fallbacks were covering had never
executed.

`pnpm verify:live` runs them against a live database: the Supabase write and
read-back mappings, both migration branches against the real unique index, and
cart update/delete.

It needs a **running backend** and a **seeded demo account**:

```bash
pnpm build
node --env-file=.env packages/backend/dist/index.js   # in another terminal
pnpm seed                                             # once
pnpm verify:live
```

`pnpm smoke` has the same two prerequisites. Both fail with an instruction
rather than a stack trace when the backend is down.

### `pnpm verify:extension`

The extension is the one artifact nothing else exercises — no test loads it,
and the backend suites never touch it. It shipped once with every `VITE_*`
variable undefined (Vite's `envDir` defaults to the _package_ directory, which
has no `.env`), so sign-in was silently disabled in the real product while every
backend check stayed green.

This asserts the manifest's file references resolve, that each `VITE_*` variable
has a **value** and not just a name, and — by decoding every JWT in the bundle
rather than grepping for strings — that nothing but the anon key ships.

Needs no credentials, so run it after every `pnpm build`.

- `body_profiles` is **append-only** (no update policy). Keeping past scans means measurements can be re-derived when the fit math improves, without asking anyone to re-photograph themselves.
- `pose_world_landmarks` is what measurements come from. The normalised `pose_landmarks` are kept for debugging but are **unsafe to measure from** — x and y are normalised against different denominators, so distances are skewed by aspect ratio.
- The backend uses the **service-role key, which bypasses every RLS policy**. Authorization is therefore also the route handlers' job.

## Tuning the fit engine

Everything the math treats as a magic number is in `packages/shared/src/fit/constants.ts`, named and sourced:

- **Anthropometric** — crown estimation, depth-to-width ratios, landmark-span-to-surface-width factors. These approximate what one frontal photo cannot observe. `CROWN_ABOVE_NOSE_RATIO` is the most sensitive: under-estimating the crown inflates the scale factor and makes every measurement read large.
- **Ease** — per garment type, as `{tooSmall, min, ideal, max, tooLarge}` bands in cm. `EASE_OVERRIDES_BY_RETAILER` is empty by design; entries there should come from measured garments, not reputation.

`SizeChart.basis` is the one ambiguity that can _invert_ a verdict rather than blur it. A `'body'` chart describes the wearer; a `'garment'` chart is the cloth measured flat. Rather than branch, `estimateFit` normalises — for a `'body'` chart it adds the ideal design ease to reconstruct the implied garment measurement, so one ease table serves both. When basis is `'unknown'` it assumes `'body'`, cuts confidence by `CONFIDENCE.BASIS_UNKNOWN`, and emits a `basis_unknown` caveat the side panel renders as visible text. It never silently picks an interpretation.

## Scripts

| Command                             | Does                                                   |
| ----------------------------------- | ------------------------------------------------------ |
| `pnpm dev`                          | Backend + extension + scan, concurrently               |
| `pnpm dev:mobile`                   | Expo dev server                                        |
| `pnpm build`                        | Build every package, topologically                     |
| `pnpm typecheck`                    | Build `@slip/shared`, then typecheck all five packages |
| `pnpm smoke`                        | End-to-end checks against a running backend            |
| `pnpm lint` / `pnpm lint:fix`       | ESLint, one flat config at root                        |
| `pnpm format` / `pnpm format:check` | Prettier                                               |

## Where to start filling in logic

Every stub carries a scoped `TODO(...)` tag.

1. **`TODO(auth)` / `TODO(cart)`** — Supabase JWT middleware, then real cart queries. The largest remaining gap.
2. **Capture H&M's ProductGroup block** — the last reconstructed fixture. Its
   counts and id relationships are real; only the surrounding JSON is rebuilt.
3. **`TODO(extension)`** — surface the optional-permission opt-in so tier 1 can
   run on unclaimed hosts.

### Tier 3 never fabricates

`services/llm.ts` reduces the page to text and table structure, then extracts a
chart with structured outputs. Two rules it exists to enforce: it reports
`found: false` rather than assembling a chart out of unrelated numbers, and it
reports `basis: 'unknown'` rather than inferring body-vs-garment from how large
the numbers look — the one guess that inverts every verdict downstream.

With no `ANTHROPIC_API_KEY` it returns `null`. A null chart means the side panel
can't offer a fit estimate for that page, which is true; try-on still works. 4. **`TODO(shein)`** — add `extractSizeChart` once markup is captured by hand. 5. **Tune** the ease constants against real garments.

## Scaffold deviations

- **`.npmrc` sets `node-linker=hoisted`.** Expo's Metro doesn't reliably resolve pnpm's symlinked store. Don't remove without testing `pnpm dev:mobile`.
- **`@slip/mobile`'s `build` is a no-op.** React Native ships via EAS Build or Expo Go. Its `typecheck` is real.
- **`packages/backend/src/mocks.ts` still exists**, now only for `/cart` and the LLM fallback. If it has importers at demo time, those paths aren't wired up.

## Roadmap

**Mobile.** `@slip/mobile` is out of scope for this submission but is left in
the repo building and typechecking, because it is the point of the
architecture rather than an aspiration. Every type, the whole fit engine, and
every retailer adapter live in `@slip/shared`; the phone is another client of
the same brain, not a second implementation. Onboarding already runs through
the shared `/scan` page, and after that the app only ever _reads_ a stored body
profile — it never needs pose detection at all.

**Next, in order:**

1. Capture Shein markup by hand and add its `extractSizeChart` — it publishes an
   unusually detailed per-item table, and its sizing is the most inconsistent of
   the three, which makes it the highest-value adapter left.
2. Resolve `zone-name-arm-width`'s basis against a real garment, then let sleeve
   fit into verdicts.
3. Switch the task resolver from polling to the webhook that is already built
   and tested — it only needs a registered endpoint and a secret.
4. Tune the ease constants against measured garments, and start populating
   `EASE_OVERRIDES_BY_RETAILER` from evidence rather than reputation.
