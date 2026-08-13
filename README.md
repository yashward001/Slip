# Slip

Cross-site virtual try-on and fit estimation.

A browser extension detects when you're on a clothing product page at a supported retailer, scrapes the garment and its size chart, and lets you try it on your own body via YouCam's Apparel VTO API. It also estimates whether a given size will actually fit, using a body profile built from one photo — MediaPipe Pose landmarks scaled by the one real measurement you type in, your height. Anything you like goes into a universal cart that spans retailers and syncs to the mobile app.

> **Status: scaffold.** Wiring, types, and contracts are real. Feature logic is not — the fit engine throws `not implemented`, the retailer adapters return `null`, and the backend returns typed mock responses. Everything installs, typechecks, builds, and runs end to end.

## Architecture

Three rules the code is built around:

**1. The extension is thin.** The content script scrapes the DOM and captures input. Every YouCam call and all fit math happens on the backend. The YouCam API key never appears in extension or mobile code — `services/youcam.ts` is the only module permitted to read it.

**2. One brain, two clients.** Shared types, the fit engine, and the retailer adapters live in `@slip/shared` and are consumed by all three packages. The adapters are pure `Document → Product` functions, so the backend can reuse them against a parsed document.

**3. No invented API surfaces.** YouCam's endpoint docs aren't in hand yet, so `services/youcam.ts` has typed signatures and a `TODO` checklist and nothing else. No paths, request shapes, or response shapes have been guessed.

```
extension ──┐
            ├──► backend ──► YouCam VTO      (secret)
mobile ─────┘        │  └──► LLM chart parse (secret)
                     └────► Supabase         (service-role, secret)
     both clients ──────► @slip/shared (types · fit engine · adapters)
```

## Packages

| Package           | What it is                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `@slip/shared`    | Types, fit engine, retailer adapters. Environment-agnostic — no `chrome.*`, no `process.env`, no secrets. |
| `@slip/extension` | MV3 extension. Vite + CRXJS, React, Side Panel API, Zustand.                                              |
| `@slip/mobile`    | Expo managed workflow, expo-router, expo-camera.                                                          |
| `@slip/backend`   | Hono on Node. Deploy target Railway.                                                                      |

## Setup

Requires Node ≥ 22.12 and pnpm 10.

```bash
pnpm install
cp .env.example .env      # then fill it in — see the comments in that file
pnpm build:shared         # other packages resolve @slip/shared from dist
```

`.env` lives at the repo root and is read by the backend via Node's `--env-file`. Nothing in it with a secret is prefixed `VITE_` or `EXPO_PUBLIC_`, because both of those get inlined into shipped client bundles.

## Running

```bash
pnpm dev          # backend (:8787) + extension watch (:5173), concurrently
pnpm dev:mobile   # Expo dev server
```

Check the backend is alive:

```bash
curl localhost:8787/health
```

`/health` is the only real route. It reports whether each dependency is _configured_, not whether it works:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "uptimeSeconds": 3,
  "dependencies": { "youcam": "missing_key", "supabase": "missing_key", "llm": "missing_key" }
}
```

### Loading the extension in Chrome

1. `pnpm dev` (or `pnpm --filter @slip/extension build` for a static build).
2. Open `chrome://extensions`.
3. Turn on **Developer mode**, top right.
4. **Load unpacked** → select `packages/extension/dist`.
5. Copy the extension ID that appears on the card. Add `chrome-extension://<that-id>` to `CORS_ALLOWED_ORIGINS` in `.env` and restart the backend. (In development the backend already allows any `chrome-extension://` origin; you need this for production.)
6. Visit a product page on Zara, H&M, or Shein and click the Slip toolbar icon to open the side panel.

The side panel is enabled only on hostnames the adapter registry claims — the toolbar icon stays greyed out elsewhere, which is expected.

With `pnpm dev`, CRXJS hot-reloads the side panel on save. Changes to the manifest, the background worker, or the content script need a manual reload from `chrome://extensions`.

### Running the mobile app

```bash
pnpm dev:mobile
```

Scan the QR code with Expo Go. On a physical device `localhost` points at the phone, not your laptop — set `EXPO_PUBLIC_API_BASE_URL` to your machine's LAN IP.

## Database

`supabase/migrations/0001_init.sql` creates `profiles`, `body_profiles`, and `cart_items`, with RLS enabled on all three and every policy scoped to `auth.uid()`.

```bash
supabase db push        # or paste the file into the SQL editor
```

Notes worth knowing before you extend it:

- `body_profiles` is **append-only** by design (no update policy). Keeping past scans means measurements can be re-derived when the fit math improves, without asking anyone to re-photograph themselves.
- `cart_items.product` is a full JSON snapshot, not a foreign key. Listings get pulled and repriced; the cart still has to render what the user saw.
- The backend uses the **service-role key, which bypasses every RLS policy**. Authorization is therefore also the route handlers' job — always scope by the authenticated user id from the JWT, never by a user id in the request body.
- Pose landmarks are stored; the source photo is not, and does not leave the device.

## Scripts

| Command                             | Does                                                   |
| ----------------------------------- | ------------------------------------------------------ |
| `pnpm dev`                          | Backend + extension watch                              |
| `pnpm dev:mobile`                   | Expo dev server                                        |
| `pnpm build`                        | Build every package, topologically                     |
| `pnpm typecheck`                    | Build `@slip/shared`, then typecheck all four packages |
| `pnpm lint` / `pnpm lint:fix`       | ESLint, one flat config at root                        |
| `pnpm format` / `pnpm format:check` | Prettier                                               |
| `pnpm clean`                        | Remove build output                                    |

## Where to start filling in logic

Every stub is marked with a scoped `TODO(...)` tag. In rough dependency order:

1. **`TODO(adapter)`** — `packages/shared/src/adapters/{zara,hm,shein}.ts`. Write these against saved HTML fixtures. Adding a retailer here automatically extends the manifest's `content_scripts` matches and `host_permissions`, which are generated from the registry.
2. **`TODO(fit)`** — `packages/shared/src/fit/{derive,estimate}.ts`. Two functions, both currently throwing. `derive.ts` and `estimate.ts` each carry a numbered implementation plan in their doc comments.
3. **`TODO(youcam)`** — `packages/backend/src/services/youcam.ts`. Blocked on the vendor docs; the file lists exactly what's needed from them.
4. **`TODO(pose)`** — `packages/extension/src/lib/pose.ts`, and `packages/mobile/lib/pose.ts` which needs a different runtime entirely (see below).
5. **`TODO(llm)`** — `packages/backend/src/services/llm.ts`, the size-chart fallback for the `resolveAdapter() === null` path.
6. **`TODO(cart)` / `TODO(db)`** — Supabase auth middleware, then real queries in the cart routes.

Two traps that are easy to miss and expensive to debug:

- **`SizeChart.basis`.** A `'body'` chart describes the wearer; a `'garment'` chart is a flat measurement. Treating one as the other inverts every fit verdict. Adapters should set `'unknown'` rather than guess.
- **Pose on React Native.** `@mediapipe/tasks-vision` is a browser package — WASM, a DOM canvas, `FilesetResolver`. None of that exists in RN's runtime, so the extension's pose code can't be reused as-is on mobile. `packages/mobile/lib/pose.ts` lays out the four options and their trade-offs; the decision is still open.

## Known scaffold deviations

- **`.npmrc` sets `node-linker=hoisted`.** Expo's Metro bundler doesn't reliably resolve pnpm's symlinked store. Don't remove it without testing `pnpm dev:mobile`.
- **`@slip/mobile`'s `build` script is a no-op.** React Native ships via EAS Build or Expo Go, not a bundle step in `pnpm build`. Its `typecheck` is real.
- **`packages/backend/src/mocks.ts` exists.** Every fixture in it is invented. If it's still imported at demo time, something isn't wired up.
