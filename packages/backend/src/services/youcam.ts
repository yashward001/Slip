import { env, hasYouCamCredentials } from '../env.js';

/**
 * YouCam (Perfect Corp) Apparel VTO client — STUBBED.
 *
 * ┌───────────────────────────────────────────────────────────────────────┐
 * │ NOTHING IN THIS FILE IS BASED ON YOUCAM'S ACTUAL API.                 │
 * │                                                                       │
 * │ No endpoint paths, request shapes, response shapes, auth scheme, or   │
 * │ polling semantics have been guessed. The types below describe what    │
 * │ *Slip* needs from a VTO provider, not what YouCam returns. When the   │
 * │ real docs arrive, the vendor's shapes go in this file and everything  │
 * │ outside it keeps using `@slip/shared`'s `VtoResponse`.                │
 * └───────────────────────────────────────────────────────────────────────┘
 *
 * TODO(youcam): from the official docs, fill in —
 *   [ ] Base URL and API version segment
 *   [ ] Auth: header name, key vs. key+secret HMAC, token exchange & TTL
 *   [ ] Image input: URL reference, multipart upload, or base64 — and whether
 *       an upload/pre-signing step is required before a task can be created
 *   [ ] Task creation endpoint + request body
 *   [ ] Garment category vocabulary (our 'upper_body' etc. is a placeholder)
 *   [ ] Polling endpoint, status vocabulary, recommended poll interval
 *   [ ] Result URL lifetime — do we need to copy into Supabase Storage?
 *   [ ] Rate limits and error codes worth retrying
 *
 * This is the ONLY module permitted to read YOUCAM_API_KEY. It runs
 * server-side exclusively; nothing here may be imported by the extension or
 * the mobile app.
 */

/** What Slip hands the provider to start a try-on. Provider-agnostic on purpose. */
export interface YouCamTryOnInput {
  personImageUrl: string;
  garmentImageUrl: string;
  garmentCategory: 'upper_body' | 'lower_body' | 'full_body';
}

/** Vendor task handle. Shape TBD — treat `taskId` as an opaque string. */
export interface YouCamTask {
  taskId: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  resultImageUrl: string | null;
  error: string | null;
}

/** Thrown for any non-success response from the vendor. */
export class YouCamError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'YouCamError';
  }
}

/** True when the server has enough config to talk to YouCam at all. */
export function isConfigured(): boolean {
  return hasYouCamCredentials;
}

/**
 * Start an apparel try-on job.
 *
 * TODO(youcam): implement. Auth with `env.YOUCAM_API_KEY` against
 * `env.YOUCAM_API_BASE_URL`; do not hardcode either.
 */
export async function createTryOnTask(_input: YouCamTryOnInput): Promise<YouCamTask> {
  void env;
  throw new Error('not implemented');
}

/**
 * Poll a try-on job.
 *
 * TODO(youcam): implement. Callers poll this until status is terminal, so it
 * must be cheap and must not throw on a still-pending task.
 */
export async function getTryOnTask(_taskId: string): Promise<YouCamTask> {
  throw new Error('not implemented');
}

/**
 * Upload an image to the vendor if their API requires hosted images rather
 * than accepting a URL or raw bytes on the task-creation call.
 *
 * TODO(youcam): DELETE THIS if the API accepts image URLs directly.
 */
export async function uploadImage(_bytes: ArrayBuffer, _contentType: string): Promise<string> {
  throw new Error('not implemented');
}
