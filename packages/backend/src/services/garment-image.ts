import { createHash } from 'node:crypto';
import { env } from '../env.js';
import { getSupabase } from '../db/supabase.js';
import { isConfigured } from './storage.js';

/**
 * Re-host a retailer's product image so YouCam can actually fetch it.
 *
 * ## The failure this exists for
 *
 * YouCam takes the garment as `ref_file_url` — a URL *it* fetches, server-side.
 * We were passing the retailer's CDN link straight through, and Zara's CDN
 * answers 403 to any client that does not look like a browser. YouCam's
 * fetcher does not, so every try-on on Zara came back `error_download_image`.
 * The user sees a failure caused by a request they never made and cannot
 * influence.
 *
 * Hotlink protection is normal and Zara is not unusual in having it, so
 * "pass the retailer's URL to a third party and hope" was never going to hold
 * generally. We fetch the image ourselves, store it, and hand YouCam a URL on
 * our own public bucket — which it can always read.
 *
 * ## On the request headers
 *
 * The fetch sends a browser User-Agent and the product page as Referer. Both
 * are true: this runs because a user is looking at that page and asked to try
 * the garment on. It is the same image their browser already loaded.
 *
 * ## Caching
 *
 * Keyed on a hash of the source URL, so a product tried on by ten people is
 * fetched once. These are public product photographs and contain no user data,
 * which is why they sit under a shared `garments/` prefix rather than the
 * per-user prefixes the bucket's RLS policies match on. Writes here are
 * service-role only.
 */

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/126.0.0.0 Safari/537.36';

/** Retailer images are a few hundred KB; this is a sanity bound, not a target. */
const MAX_BYTES = 15 * 1024 * 1024;

export class GarmentImageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GarmentImageError';
  }

  /**
   * What to tell the user, distinguishing the two cases that matter.
   *
   * A refusal will still be a refusal in a minute, so offering "try again"
   * wastes their time and hides the real situation: this retailer will not
   * serve us this image. A timeout or a 5xx genuinely might resolve.
   */
  get userMessage(): string {
    if (this.status === 403 || this.status === 401) {
      return "This retailer won't allow its product image to be used for a try-on. Nothing to retry — it's blocked at their end.";
    }
    if (this.status === 404) {
      return 'That product image is no longer available at the retailer.';
    }
    /**
     * A connect timeout or a DNS failure is this machine's network, not the
     * retailer's doing. Saying "we couldn't fetch the product image" invites
     * the user to blame the shop, or the extension, and try the same thing
     * again — when what they need to know is that nothing here can reach the
     * outside world right now.
     */
    if (/CONNECT_TIMEOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|timeout/i.test(this.message)) {
      return `Couldn't reach the retailer's image server. This usually means the network this backend is on is blocking or dropping the connection — the retailer and the extension are both fine. (${this.message})`;
    }
    return `We couldn't fetch the product image. ${this.message}`;
  }

  get retryable(): boolean {
    // Only a transport failure or a server-side error is worth repeating.
    return this.status === undefined || this.status >= 500;
  }
}

function objectPathFor(sourceUrl: string, contentType: string): string {
  const hash = createHash('sha256').update(sourceUrl).digest('hex').slice(0, 32);
  const extension = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : 'jpg';
  return `garments/${hash}.${extension}`;
}

/**
 * Fetch the image as a browser would.
 *
 * @throws {GarmentImageError} If the retailer refuses us as well — in which
 *   case the try-on should fail with something that says so, rather than
 *   handing YouCam a URL we already know is unfetchable.
 */
async function download(
  sourceUrl: string,
  refererUrl?: string,
): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  let response: Response;
  try {
    response = await fetch(sourceUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        ...(refererUrl ? { Referer: refererUrl } : {}),
      },
      redirect: 'follow',
      /**
       * Generous, because the *first* connection is the slow one.
       *
       * Measured against Zara's CDN from a developer machine: the cold TLS
       * handshake to Akamai took ~6s, and every request after it took under
       * 300ms on the pooled connection. undici's 10s default was close enough
       * to that to lose the race, which is how a try-on failed with nothing
       * but "fetch failed" while curl fetched the same URL instantly.
       */
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    /**
     * undici reports every transport failure as the bare string "fetch
     * failed" and puts the actual reason on `cause` — ENOTFOUND, a TLS error,
     * a connect timeout. Without it the message says only that something went
     * wrong somewhere, which is what sent this particular bug in circles.
     *
     * The host is named too: knowing whether we failed to reach the retailer's
     * CDN or somewhere else entirely is the first question worth answering.
     */
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    const detail = cause?.code ?? cause?.message ?? (e as Error).message;
    let host = sourceUrl;
    try {
      host = new URL(sourceUrl).host;
    } catch {
      // Keep the raw value: a URL we cannot even parse is itself the finding.
    }
    throw new GarmentImageError(`Could not reach ${host}: ${detail}`);
  }

  if (!response.ok) {
    throw new GarmentImageError(
      `The retailer refused the product image (HTTP ${response.status}).`,
      response.status,
    );
  }

  const contentType = response.headers.get('content-type') ?? 'image/jpeg';
  if (!contentType.startsWith('image/')) {
    // A bot-block page is served as text/html with a 200 more often than not,
    // so the status code alone does not tell us we got an image.
    throw new GarmentImageError(`Expected an image, got ${contentType}.`);
  }

  const bytes = await response.arrayBuffer();
  if (bytes.byteLength === 0) throw new GarmentImageError('The product image was empty.');
  if (bytes.byteLength > MAX_BYTES) {
    throw new GarmentImageError(`The product image is larger than ${MAX_BYTES} bytes.`);
  }

  return { bytes, contentType };
}

/**
 * A URL for this garment that YouCam can definitely fetch.
 *
 * Falls back to the original URL when storage is unconfigured. That keeps a
 * half-configured dev environment working rather than failing outright, and it
 * is exactly the previous behaviour — including its failure mode, which is why
 * the fallback is a fallback and not the design.
 */
export async function fetchableGarmentUrl(
  sourceUrl: string,
  refererUrl?: string,
  alternates: string[] = [],
): Promise<string> {
  if (!isConfigured()) return sourceUrl;

  /**
   * Try the chosen image, then its siblings.
   *
   * Retailers serve assets inconsistently — one path 403s while the next is
   * public, and which one the extractor ranked highest is unrelated to which
   * one is fetchable. Falling through costs a request and saves the try-on.
   */
  let lastError: GarmentImageError | null = null;
  let downloaded: { bytes: ArrayBuffer; contentType: string } | null = null;
  let usedUrl = sourceUrl;

  for (const candidate of [sourceUrl, ...alternates]) {
    /**
     * Two attempts per URL, and only for transport failures.
     *
     * The cold connection to a CDN is the expensive one; a second attempt
     * runs on the pool the first one warmed and returns in milliseconds. A
     * refusal, by contrast, is a decision — repeating it just wastes the
     * user's time, so anything with a status code moves straight on to the
     * next image.
     */
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        downloaded = await download(candidate, refererUrl);
        usedUrl = candidate;
        if (candidate !== sourceUrl) {
          console.warn(`[slip/garment] ${sourceUrl} was unusable; fell back to ${candidate}`);
        }
        break;
      } catch (e) {
        lastError =
          e instanceof GarmentImageError ? e : new GarmentImageError((e as Error).message);
        const transport = lastError.status === undefined;

        console.warn(
          `[slip/garment] attempt ${attempt} for ${candidate} failed: ${lastError.message}`,
        );

        // A status means the retailer answered. Trying again changes nothing.
        if (!transport || attempt === 2) break;
      }
    }
    if (downloaded) break;
  }

  if (!downloaded) throw lastError ?? new GarmentImageError('No product image could be fetched.');

  const { bytes, contentType } = downloaded;
  const objectPath = objectPathFor(usedUrl, contentType);
  const bucket = getSupabase().storage.from(env.SUPABASE_STORAGE_BUCKET);

  // upsert, so a re-run after a partial failure repairs itself rather than
  // erroring on a half-written object.
  const { error } = await bucket.upload(objectPath, bytes, { contentType, upsert: true });
  if (error) throw new GarmentImageError(`Could not store the product image: ${error.message}`);

  return bucket.getPublicUrl(objectPath).data.publicUrl;
}
