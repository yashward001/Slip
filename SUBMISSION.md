# Slip — submission kit

Everything the submission form asks for, ready to paste. Track: **Apparel
Virtual Try-On**.

---

## Text description (paste this)

**Track: Apparel Virtual Try-On**

**Slip — try it on anywhere.** A Chrome side-panel extension that follows you
across clothing stores. Open a product page on Zara or H&M and Slip wakes up
on its own: it reads the garment, reads the size chart, and — with zero
clicks — tells you which size fits _your_ body and how ("48 — Just right",
on a five-stop dial from tight to roomy). One more click renders the garment
onto a photo of you using **Perfect Corp's AI Clothes Try-On API**
(`/s2s/v2.0/task/cloth-v4`), revealed as a polaroid you can share.

What makes it more than a try-on button:

- **A universal cart across retailers.** Saved items live in one place,
  visually grouped as per-store shopping bags — and items from _different
  shops_ can be tried on **together**: Slip chains try-on renders, feeding
  each result back as the subject for the next garment, layered in the order
  they'd be worn. An H&M shirt under a Zara blazer, on you, in one image.
- **Honest fit math.** A body profile from tape measurements (or a MediaPipe
  pose scan), compared against retailer size charts with the
  body-vs-garment-measurement distinction handled explicitly. Low-confidence
  verdicts say so; the engine refuses to guess rather than being confidently
  wrong. It even reads "Model height: 189 cm" off the page and tells you how
  the photo translates to your height.
- **Set up once, works everywhere.** Measurements and try-on photo live on
  the account; sign in on any machine and they follow. Try-on works signed
  out — an account is only asked for when you _save_.

**Consumer value:** the two reasons people abandon online fashion carts —
"will it fit?" and "will it suit me?" — answered on the product page itself,
at every store, without retailers integrating anything. **Retail value:**
fewer size-driven returns, and a cross-shop cart that turns browsing into
outfits.

**Stack:** Chrome MV3 side panel (React), Hono/Node backend, Supabase (auth,
Postgres with RLS, storage), Perfect Corp AI Clothes Try-On API, MediaPipe
Pose. 170 tests plus 115 live/static verification checks.

---

## Screenshots (required)

Shoot at 2× on a clean profile; the panel beside a real product page. The set
that tells the story, in order:

1. **The hero:** panel with a finished polaroid render — real garment, real
   photo, "Worn by you · ZARA" caption. Product page visible on the left.
2. **Zero-click sizing:** panel just after opening a Zara product — size
   starred, FitDial on "Just right", model-height line visible.
3. **The cart:** three bags from three retailers under "One cart" — the
   cross-store claim in one image.
4. **Outfit chaining:** the result of "Try these on together" — shirt +
   blazer from different shops on one body, with the step list showing both
   rendered.
5. **The wait (shows craft):** the dressing-room state — garment on the
   swaying hanger, "Pinning the sleeves…".
6. **Onboarding page:** the "Create your account" card on cream — shows the
   full-page surface and that setup is a product, not a form.

`design-preview-full.png` (the gallery) is a bonus seventh: every state on
one sheet, which reads as design-system rigour.

---

## Demo video — 1–3 minute script

**Hard requirement covered in the voiceover: name the API and show it
running.** Screen-record Chrome at full screen, panel open. No music louder
than your voice. Rehearse once; keep total under 2:30.

| Time      | On screen                                                                                      | Say                                                                                                                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0:00–0:12 | Zara product page, click the Slip icon, panel pops in, size auto-stars                         | "This is Slip. Open any product page — Zara, H&M — and it already knows your size. No clicks: it read the size chart and compared it to my measurements."                                                          |
| 0:12–0:25 | Point at the FitDial + model-height line                                                       | "Not just a letter — _how_ it fits, on a dial from tight to roomy. And it read the model's height off the page: he's 189, I'm 187, so it'll fall as pictured."                                                     |
| 0:25–0:50 | Click **Try it on**. Let the hanger/wait show ~3s, then the curtain reveal into the polaroid   | "Now the headline. Slip renders this exact garment onto my photo using **Perfect Corp's AI Clothes Try-On API** — the cloth-v4 endpoint. That's me, wearing a product photo." _(the required line — don't cut it)_ |
| 0:50–1:00 | Copy link on the result; save to cart, butter beat, cart opens                                 | "Every render is a link I can send — 'should I buy this?' is a two-person decision. And saving works across stores."                                                                                               |
| 1:00–1:20 | The cart: three bags, three retailers                                                          | "This is one cart spanning three retailers — each shop its own bag. No store integrated anything; the extension meets them where they are."                                                                        |
| 1:20–1:50 | Tick shirt + blazer, **Try these on together**, show step list rendering, final combined image | "The part no single store can do: an H&M shirt under a Zara blazer, tried on together. Slip chains try-on calls — each render becomes the body for the next garment, layered in the order you'd dress."            |
| 1:50–2:05 | Onboarding page, one-click demo account                                                        | "Setup is once: measurements and a photo, saved to your account. Judges — the demo account is one click."                                                                                                          |
| 2:05–2:15 | Hero polaroid, hold                                                                            | "Slip: your size, everywhere. Built on Perfect Corp's AI Clothes Try-On API."                                                                                                                                      |

Upload public (not unlisted-only if the rules say public), title it
"Slip — cross-store virtual try-on (Perfect Corp AI Clothes Try-On API)",
and put the repo link in the description.

---

## Pre-submission checklist

- [ ] `LICENSE` in repo root (done — MIT) _or_ repo private + shared with
      contact_event@PerfectCorp.com
- [ ] Clean-clone test: fresh folder, follow README "Judge quickstart" only
- [ ] `pnpm seed` run against the Supabase project the README points judges at
- [ ] Backend deployed (Railway) + extension rebuilt against the public URL,
      if submitting a hosted demo alongside the repo
- [ ] Screenshots exported at 2×
- [ ] Video public on YouTube, API named out loud, render shown live
