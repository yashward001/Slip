# Slip

Cross-site virtual try-on and fit estimation.

A browser extension detects when you're on a clothing product page at a supported retailer, scrapes the garment and its size chart, and lets you try it on your own body via YouCam's Apparel VTO API. It also estimates whether a given size will actually fit, using a body profile built from a photo — MediaPipe Pose landmarks scaled by the one real measurement you type in, your height. Anything you like goes into a universal cart that spans retailers and syncs to the mobile app.

> **Status.** The YouCam client, the fit engine, and the scan flow are real. The retailer adapters are still stubs (`extractProduct` returns `null`), and `/cart` is still mock-backed pending auth. Everything installs, typechecks, builds, and passes `pnpm smoke`.

## Architecture

Three rules the code is built around:

**1. The extension is thin.** The content script scrapes the DOM and captures input. Every YouCam call and all fit math happens on the backend. The YouCam API key never appears in extension, mobile, or scan code — `services/youcam.ts` is the only module permitted to read it.

**2. One brain, many clients.** Shared types, the fit engine, and the retailer adapters live in `@slip/shared`, consumed by all four other packages.

**3. One pose implementation.** `@slip/scan` is a small web page the backend serves at `/scan`. The extension side panel embeds it in an iframe; the mobile app loads the same URL in a WebView. MediaPipe Pose runs there and nowhere else.

```
extension ──┐
            ├──► backend ──► YouCam VTO      (secret)
mobile ─────┤        │  ├──► LLM chart parse (secret)
            │        │  └──► Supabase        (service-role, secret)
  /scan ────┘        └────► Supabase Storage (re-hosted try-on results)

     all clients ──────► @slip/shared (types · fit engine · adapters)
```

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

The side panel is enabled only on hostnames the adapter registry claims, so the icon stays greyed out elsewhere. Content-script matches and `host_permissions` are generated from that registry — adding a retailer to `@slip/shared` is the only edit needed.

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

Handled explicitly rather than papered over: `RetailerAdapter.extractModelWornImage` looks for a worn shot, `resolveGarmentReference` prefers it and falls back to the flat shot, and if the category is `lower_body`/`full_body` with only a flat image available the request is refused **before a credit is spent**, with honest copy. The side panel can grey the button out for the same reason, since the rule is a pure function in `@slip/shared`.

Other limitations:

- Rate limiting and the task registry are in-process. Multiple instances behind one NAT would each keep their own bucket and could collectively exceed the per-IP limit. The fix for both is a shared Redis.
- `garment_category` defaults to `auto` unless an adapter is confident — a wrong explicit category costs a credit before failing with `error_apply_region_mismatch`.
- Auth is not wired. `userId` is a placeholder and the cart is mock-backed.

## Database

```bash
supabase db push        # or paste the migrations into the SQL editor
```

`0001_init.sql` creates `profiles`, `body_profiles`, `cart_items` with RLS on all three, every policy scoped to `auth.uid()`. `0002_youcam_and_storage.sql` adds the YouCam file reference, world landmarks, the `try-on-results` storage bucket with per-user path policies, and the CHECK constraint above.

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

1. **`TODO(adapter)`** — `packages/shared/src/adapters/{zara,hm,shein}.ts`. The largest remaining gap: until these return real data, nothing detects a product. Write them against saved HTML fixtures. Don't forget `extractModelWornImage` — it decides whether lower-body try-on works at all.
2. **`TODO(auth)` / `TODO(cart)`** — Supabase JWT middleware, then real cart queries.
3. **`TODO(llm)`** — `services/llm.ts`, the size-chart fallback for the `resolveAdapter() === null` path.
4. **Tune** the ease constants against real garments.

## Scaffold deviations

- **`.npmrc` sets `node-linker=hoisted`.** Expo's Metro doesn't reliably resolve pnpm's symlinked store. Don't remove without testing `pnpm dev:mobile`.
- **`@slip/mobile`'s `build` is a no-op.** React Native ships via EAS Build or Expo Go. Its `typecheck` is real.
- **`packages/backend/src/mocks.ts` still exists**, now only for `/cart` and the LLM fallback. If it has importers at demo time, those paths aren't wired up.
