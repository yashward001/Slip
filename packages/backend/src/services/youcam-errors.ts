import type { TryOnError, TryOnErrorCode } from '@slip/shared';

/**
 * YouCam failure taxonomy.
 *
 * The vendor reports failures in three different places — HTTP status, an
 * `error_code` field on 4xx bodies, and an `error` string inside a task whose
 * HTTP call succeeded — and callers should not have to know which. Everything
 * funnels through `toTryOnError` into one closed union.
 *
 * Two codes get real copy rather than a generic apology, because they are the
 * ones a user actually hits during onboarding and both are recoverable by the
 * user themselves:
 *
 *   error_pose        — the photo didn't read as a person facing the camera
 *   error_invalid_src — the photo showed the wrong part of the body
 *
 * A generic "something went wrong" on either of those strands the user with no
 * idea that retaking the photo would fix it.
 */

export class YouCamError extends Error {
  readonly code: TryOnErrorCode;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly httpStatus: number | undefined;

  constructor(details: TryOnError, httpStatus?: number) {
    super(details.message);
    this.name = 'YouCamError';
    this.code = details.code;
    this.userMessage = details.userMessage;
    this.retryable = details.retryable;
    this.httpStatus = httpStatus;
  }

  toJSON(): TryOnError {
    return {
      code: this.code,
      message: this.message,
      userMessage: this.userMessage,
      retryable: this.retryable,
    };
  }
}

interface ErrorSpec {
  userMessage: string;
  retryable: boolean;
}

/**
 * Copy and retry semantics per code.
 *
 * `retryable` means "the identical request might succeed if sent again" — so
 * rate limits and transient internal errors are retryable, but a bad photo or
 * an exhausted credit balance is not, no matter how many times we ask.
 */
const SPECS: Record<TryOnErrorCode, ErrorSpec> = {
  // --- Auth / account ---
  InvalidAccessToken: {
    userMessage: 'Slip is not configured correctly. This one is on us, not you.',
    retryable: false,
  },
  CreditInsufficiency: {
    userMessage: 'Slip has run out of try-on credits. Try again later.',
    retryable: false,
  },
  RateLimited: {
    userMessage: 'Lots of people are trying things on right now. Give it a few seconds.',
    retryable: true,
  },

  // --- Request shape ---
  InvalidParameters: {
    userMessage: "Something about this item confused the try-on service. We couldn't process it.",
    retryable: false,
  },
  BadRequest: {
    userMessage: "Something about this item confused the try-on service. We couldn't process it.",
    retryable: false,
  },
  InvalidStyleGroup: {
    userMessage: 'This garment style is not supported for try-on yet.',
    retryable: false,
  },
  InvalidStyle: {
    userMessage: 'This garment style is not supported for try-on yet.',
    retryable: false,
  },
  InvalidTaskId: {
    userMessage: 'That try-on has expired. Start a new one.',
    retryable: false,
  },
  invalid_parameter: {
    userMessage: "Something about this item confused the try-on service. We couldn't process it.",
    retryable: false,
  },

  // --- The two the user will actually hit, and can actually fix ---
  error_pose: {
    userMessage:
      "We couldn't make out your pose in that photo. Retake it standing square to the camera, arms relaxed at your sides, with your shoulders visible and nothing blocking your face.",
    retryable: false,
  },
  error_invalid_src: {
    userMessage:
      'That photo needs to show you from the chest up, facing the camera, with your shoulders in frame. Retake it a bit closer.',
    retryable: false,
  },

  // --- Reference image problems ---
  error_invalid_ref: {
    userMessage: "We couldn't read the product photo on this page. Try a different item.",
    retryable: false,
  },
  error_apply_region_mismatch: {
    userMessage:
      "The garment and your photo don't line up — this piece covers a part of the body your photo doesn't show.",
    retryable: false,
  },
  lower_body_requires_worn_image: {
    userMessage:
      'This retailer only shows this piece laid flat, and try-on for bottoms needs a photo of it being worn. You can still check the fit estimate — just not the visual.',
    retryable: false,
  },

  // --- Image constraints ---
  exceed_max_filesize: {
    userMessage:
      'That photo is too large. Try one under 10MB, or smaller than 4096px on its longest side.',
    retryable: false,
  },
  error_below_min_image_size: {
    userMessage: 'That photo is too small. It needs to be at least 512×384.',
    retryable: false,
  },

  // --- Engine ---
  error_download_image: {
    userMessage: "We couldn't fetch the product image from this retailer. Try again in a moment.",
    retryable: true,
  },
  error_nsfw_content_detected: {
    userMessage: 'That image was flagged by an automated content check and could not be processed.',
    retryable: false,
  },
  error_editing_failed: {
    userMessage: "The try-on didn't come out usable for this item. Try a different photo of it.",
    retryable: true,
  },
  unknown_internal_error: {
    userMessage: 'The try-on service had a problem. Worth trying once more.',
    retryable: true,
  },

  // --- Raised by Slip ---
  no_body_profile: {
    userMessage: 'Set up your body profile first, then try this on.',
    retryable: false,
  },
  task_timeout: {
    userMessage: 'The try-on is taking unusually long. Try again.',
    retryable: true,
  },
  storage_required_for_cart: {
    userMessage:
      "We can't save this try-on image right now, so it hasn't been added to your cart. The image would have expired within two hours.",
    retryable: false,
  },
  unknown: {
    userMessage: 'Something went wrong with the try-on. Worth trying once more.',
    retryable: true,
  },
};

/** Every code the vendor can produce, for narrowing unknown strings. */
const KNOWN_CODES = new Set(Object.keys(SPECS));

function isKnownCode(value: string): value is TryOnErrorCode {
  return KNOWN_CODES.has(value);
}

/**
 * Build a `TryOnError` from anything the vendor gave us.
 *
 * @param rawCode The vendor's `error_code`, task `error`, or our own code.
 * @param message Diagnostic detail. Logged, never shown to a user.
 */
export function toTryOnError(rawCode: string | null | undefined, message?: string): TryOnError {
  const code: TryOnErrorCode = rawCode && isKnownCode(rawCode) ? rawCode : 'unknown';
  const spec = SPECS[code];

  return {
    code,
    message: message ?? rawCode ?? 'Unknown YouCam failure',
    userMessage: spec.userMessage,
    retryable: spec.retryable,
  };
}

/** Convenience: build and throw in one step. */
export function youCamError(
  rawCode: string | null | undefined,
  message?: string,
  httpStatus?: number,
): YouCamError {
  return new YouCamError(toTryOnError(rawCode, message), httpStatus);
}

/** Map an HTTP status with no usable body onto a code. */
export function codeForHttpStatus(status: number): TryOnErrorCode {
  if (status === 401) return 'InvalidAccessToken';
  if (status === 429) return 'RateLimited';
  if (status === 400) return 'BadRequest';
  return 'unknown';
}
