# Slip — design decisions

The token layer lives in `packages/shared/design/tokens.css` and is the single
source for both surfaces. Components never mint their own colours, radii,
shadows, or durations. If a value isn't a token, it doesn't ship.

## The feel

Warm bakery-counter, not SaaS: cream paper, espresso ink, raspberry actions,
butter for the success beat, sage for a good fit. Soft shapes (10–28px radii,
pill chips), ink-tinted shadows, and two typefaces with actual personality —
**Fraunces** (soft editorial serif) for display, **Outfit** (friendly
geometric) for UI. Both are bundled variable fonts (~35KB total) because MV3's
CSP fights CDN fonts and wins.

One theme. No dark mode — a polished single theme beats two rough ones.

## Rules that aren't obvious from the tokens

- **The CTA and the verdict never share a hue.** Buying intent is raspberry;
  fit judgement is the sage/amber/rust scale. A "buy" button that matched
  "doesn't fit" red would be a trap.
- **Verdicts are positions, not badges.** `FIT_VERDICTS` is ordered smallest →
  largest, and its own doc comment says a UI can map it to a slider. So the
  verdict language is a five-stop dial: rust–amber–sage–amber–rust, with the
  pointer on the outcome. Low confidence mutes the pointer and says so in
  words; it never fakes precision.
- **Store accents are ours, not theirs.** The cart's bags use a fixed accent
  scale (espresso/red/plum/taupe) that _suggests_ each shop without scraping
  brand assets or impersonating anyone.
- **Motion budget:** 150ms (hover/press), 280ms (panels/lists), 650ms (the
  reveal — and nothing else gets to be that slow). Spring easing only for
  playful pops. `prefers-reduced-motion` zeroes everything via the tokens
  layer, so end states are always reachable instantly.

## The two hero screens

**Try-on.** The wait is the longest-dwell screen in the product, so it gets
the most design: a garment swaying on a drawn hanger under a light shimmer,
with rotating fitting-room patter ("Pinning the sleeves…"). The reveal plays
the product's whole claim — the flat shop photo sits on the stage and the
composite wipes up over it like a curtain (650ms), then settles into a
polaroid with a deep chin captioned "Worn by you · ZARA". The polaroid is the
screenshot.

**Cart.** Cross-retailer is the differentiator and the easiest thing to miss
in a screenshot, so the design carries it instead of a caption: each
retailer's slice is a paper shopping bag — accent fold, die-cut handle,
monogram — and the masthead stacks the store dots under "One cart". Three
bags, one place. No caption needed.

## Surfaces

- **Side panel (~380px):** a narrow column doing one job at a time. Compact
  spacing (`--panel-pad`), single-column always, the polaroid and bags sized
  to be legible at 348px inner width.
- **Full page (onboarding/scan/sign-in):** the expansive treatment — same
  tokens, wider stage (`--page-max`), where the hero screenshots come from.

## The gallery

`packages/extension/src/design/` builds to `dist/src/design/index.html` —
every component in every state from fixture data, no chrome.* APIs, no fetch,
no YouCam units. Fixtures are deliberately _illustrations_, not photos, so a
gallery frame can never be mistaken for a live render. It ships in dist
(a few KB) but is referenced by nothing in the manifest.
