import type { ImageCandidate } from '../types/product.js';

/**
 * Ranking garment images by how likely each is to show the piece *worn*.
 *
 * This is not cosmetic. The VTO spec accepts only worn outfits for
 * `lower_body` and `full_body` — a flat product shot is rejected — so this
 * score is what lets `resolveGarmentReference` refuse a doomed try-on before
 * a credit is spent, rather than after.
 *
 * ## Honesty about the signal
 *
 * These are URL and position heuristics, not image classification. They are
 * documented, cheap, and wrong sometimes, which is exactly why the output
 * carries a confidence and a reason rather than a bare boolean. When we have
 * captured markup for a retailer, a bespoke ranker keyed off that retailer's
 * actual image-type metadata should replace the generic scoring below.
 */

/** Tokens that appear in URLs of on-model photography. */
const MODEL_TOKENS = [
  'model',
  'outfit',
  'worn',
  'onmodel',
  'on-model',
  'on_model',
  'look',
  'lookbook',
  'campaign',
  'fullbody',
  'full-body',
];

/** Tokens that appear in URLs of flat / packshot photography. */
const FLAT_TOKENS = [
  'still',
  'stilllife',
  'still-life',
  'flat',
  'flatlay',
  'flat-lay',
  'laydown',
  'packshot',
  'pack-shot',
  'cutout',
  'ghost',
  'detail',
  'closeup',
  'close-up',
  'swatch',
  'fabric',
];

/**
 * Confidence for an image whose URL says nothing either way but which appears
 * first in a variant's image list.
 *
 * Both H&M and Zara lead with an on-model shot, so position is genuine signal —
 * but it is convention, not a guarantee, hence well short of certainty.
 */
const LEAD_IMAGE_CONFIDENCE = 0.6;

/** Confidence for a URL with an explicit model token. */
const EXPLICIT_MODEL_CONFIDENCE = 0.9;

/** Confidence for a non-leading image with no signal at all. */
const UNKNOWN_CONFIDENCE = 0.35;

/** Confidence for a URL that explicitly reads as a flat shot. */
const EXPLICIT_FLAT_CONFIDENCE = 0.05;

/**
 * The threshold above which we will attempt a try-on that requires a worn
 * reference. Below it, `resolveGarmentReference` refuses rather than gambling
 * a credit on a flat shot the vendor will reject.
 */
export const MODEL_WORN_MIN_CONFIDENCE = 0.5;

/**
 * Score one image.
 *
 * @param url The image URL.
 * @param index Position within its colourway's image list. 0 is the lead shot.
 */
export function scoreImage(url: string, index: number): ImageCandidate {
  const haystack = url.toLowerCase();

  const flat = FLAT_TOKENS.find((token) => haystack.includes(token));
  if (flat) {
    return {
      url,
      confidence: EXPLICIT_FLAT_CONFIDENCE,
      reason: `URL contains "${flat}" — reads as a flat/detail shot`,
    };
  }

  const model = MODEL_TOKENS.find((token) => haystack.includes(token));
  if (model) {
    return {
      url,
      confidence: EXPLICIT_MODEL_CONFIDENCE,
      reason: `URL contains "${model}" — reads as on-model`,
    };
  }

  if (index === 0) {
    return {
      url,
      confidence: LEAD_IMAGE_CONFIDENCE,
      reason: 'Lead image; retailers conventionally lead with an on-model shot',
    };
  }

  return { url, confidence: UNKNOWN_CONFIDENCE, reason: 'No signal in URL or position' };
}

/**
 * Rank a colourway's images, best-first.
 *
 * Stable within equal confidence, so the retailer's own ordering survives as
 * the tiebreak rather than being scrambled.
 */
export function rankImages(urls: string[]): ImageCandidate[] {
  return urls
    .map((url, index) => ({ candidate: scoreImage(url, index), index }))
    .sort((a, b) => b.candidate.confidence - a.candidate.confidence || a.index - b.index)
    .map(({ candidate }) => candidate);
}

/**
 * The best model-worn candidate, or null if nothing clears the bar.
 *
 * Returning null is meaningful: it is what tells the VTO path that lower-body
 * try-on is not possible on this page.
 */
export function bestModelWornImage(candidates: ImageCandidate[]): ImageCandidate | null {
  const best = candidates[0];
  if (!best || best.confidence < MODEL_WORN_MIN_CONFIDENCE) return null;
  return best;
}
