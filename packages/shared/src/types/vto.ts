/**
 * Virtual try-on types.
 *
 * The vendor's own request/response shapes stay inside the backend's
 * `services/youcam.ts`. What crosses into shared code is only what Slip's
 * clients need to reason about.
 */

/**
 * Garment category, as accepted by the VTO task endpoint.
 *
 * `auto` is our default unless an adapter is confident, since a wrong category
 * produces `error_apply_region_mismatch` after we have already spent a credit.
 *
 * `outerwear` is ours, not the vendor's. The task endpoint rejects it with
 * "garment_category is not one of the accepted values", so the backend maps it
 * to `upper_body` on the way out — see `vendorCategory` in services/youcam.ts.
 * It is kept here because layering order depends on it: a blazer has to be
 * rendered after the shirt it goes over, and that is a distinction this type
 * has to be able to make even though the vendor cannot.
 */
export type GarmentCategory =
  'full_body' | 'upper_body' | 'lower_body' | 'shoes' | 'outerwear' | 'auto';

export const GARMENT_CATEGORIES = [
  'full_body',
  'upper_body',
  'lower_body',
  'shoes',
  'outerwear',
  'auto',
] as const satisfies readonly GarmentCategory[];

/**
 * The result of a completed try-on, discriminated by whether it is safe to keep.
 *
 * YouCam's result URLs die after two hours. A `CartItem` holding one is silent
 * data corruption: the write succeeds, the demo looks fine, and the images are
 * broken by the time anyone reopens the cart.
 *
 * So durability is encoded in the type rather than left to convention. Only a
 * `'persisted'` result — re-hosted to our own storage — can be written to the
 * cart, and `AddCartItemRequest` accepts nothing else. The compiler rejects the
 * mistake at the call site instead of a reviewer catching it later.
 *
 * `'ephemeral'` exists for the immediate preview, which is shown once and
 * discarded. That path keeps working when storage is unconfigured; the
 * persisting path deliberately does not.
 */
export type TryOnResult =
  | {
      kind: 'persisted';
      /** Our own storage URL. Safe to keep indefinitely. */
      url: string;
    }
  | {
      kind: 'ephemeral';
      /** YouCam's S3 URL. Display only — never write this anywhere durable. */
      url: string;
      /** ISO 8601. Two hours from task completion. */
      expiresAt: string;
      /** Why this was not persisted, for the UI to explain. */
      reason: 'storage_not_configured';
    };

/** Narrowing helper, so callers do not hand-roll the check. */
export function isPersisted(
  result: TryOnResult,
): result is Extract<TryOnResult, { kind: 'persisted' }> {
  return result.kind === 'persisted';
}

/**
 * Everything that can go wrong with a try-on, as a closed set.
 *
 * Mirrors the vendor's documented codes plus the ones Slip raises itself
 * before spending a credit. Client code switches on this exhaustively rather
 * than matching error strings.
 */
export type TryOnErrorCode =
  // --- HTTP-level, from the vendor ---
  | 'InvalidParameters'
  | 'CreditInsufficiency'
  | 'BadRequest'
  | 'InvalidStyleGroup'
  | 'InvalidStyle'
  | 'InvalidAccessToken'
  | 'InvalidTaskId'
  | 'RateLimited'
  // --- Preprocess failures ---
  | 'error_pose'
  | 'error_invalid_src'
  | 'error_invalid_ref'
  | 'error_apply_region_mismatch'
  | 'exceed_max_filesize'
  | 'error_below_min_image_size'
  // --- Engine failures ---
  | 'invalid_parameter'
  | 'error_download_image'
  | 'error_nsfw_content_detected'
  | 'error_editing_failed'
  | 'unknown_internal_error'
  // --- Raised by Slip, before a credit is spent ---
  | 'lower_body_requires_worn_image'
  | 'no_body_profile'
  | 'task_timeout'
  | 'storage_required_for_cart'
  | 'unknown';

/** A try-on failure with copy suitable for showing a user. */
export interface TryOnError {
  code: TryOnErrorCode;
  /** Vendor or internal message. Diagnostic, not for display. */
  message: string;
  /** What to actually show the user. Always populated. */
  userMessage: string;
  /** Whether retrying the same request could plausibly succeed. */
  retryable: boolean;
}
