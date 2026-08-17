import type { GarmentCategory } from '@slip/shared';
import { env, hasYouCamCredentials } from '../env.js';
import { RateLimiter, YOUCAM_RATE_LIMIT, sleep } from './rate-limit.js';
import { YouCamError, codeForHttpStatus, toTryOnError, youCamError } from './youcam-errors.js';

/**
 * YouCam (Perfect Corp) Apparel VTO client.
 *
 * ## The asymmetry this module is built around
 *
 * The two images in a try-on are not alike, and treating them alike would cost
 * an upload on every single request:
 *
 *   - The **garment** is already a public URL — we scraped it off a retailer's
 *     product page. `ref_file_url` accepts any publicly reachable URL, so the
 *     garment is never uploaded. Not once.
 *   - The **person** is a private photo that must be registered and PUT to a
 *     presigned URL. But the resulting `file_id` is good for 30 days, so this
 *     happens once per user and is reused across every retailer thereafter.
 *
 * So the steady state is: one POST with two references, no upload, no bytes.
 * `ensurePersonFileId` is the only function here that ever uploads anything.
 *
 * ## Polling is temporary
 *
 * The docs prefer webhooks and warn that a task left unpolled can expire,
 * return `InvalidTaskId`, and still consume credits. `waitForTask` implements
 * capped exponential backoff with a hard timeout today, but everything is
 * routed through the `TaskResolver` interface in `tasks.ts` so a webhook
 * handler can displace it without any caller changing.
 *
 * This is the only module permitted to read `YOUCAM_API_KEY`. It is server-side
 * exclusively and must never be imported by the extension, mobile, or scan app.
 */

// ---------------------------------------------------------------------------
// Documented vendor constraints
// ---------------------------------------------------------------------------

export const YOUCAM_LIMITS = {
  /** Result download URLs die 2 hours after completion. Never persist one. */
  RESULT_URL_TTL_MS: 2 * 60 * 60 * 1000,
  /** Tasks are queryable for 24h. (A retention page says 30d; the task doc wins.) */
  TASK_TTL_MS: 24 * 60 * 60 * 1000,
  /** Uploaded files, and therefore `file_id`s, live 30 days. */
  FILE_TTL_MS: 30 * 24 * 60 * 60 * 1000,
  MAX_FILE_BYTES: 10 * 1024 * 1024,
  MAX_LONG_EDGE_PX: 4096,
  MIN_LONG_EDGE_PX: 512,
  ACCEPTED_CONTENT_TYPES: ['image/jpg', 'image/jpeg', 'image/png'] as const,
} as const;

const API_PATHS = {
  file: '/s2s/v2.0/file',
  task: '/s2s/v2.0/task/cloth-v4',
} as const;

const limiter = new RateLimiter(YOUCAM_RATE_LIMIT);

// ---------------------------------------------------------------------------
// Vendor wire shapes
// ---------------------------------------------------------------------------

interface FileRegistrationRequest {
  files: Array<{
    content_type: string;
    file_name: string;
    file_size: number;
  }>;
}

interface FileRegistrationResponse {
  status?: number;
  data?: {
    files?: Array<{
      file_id: string;
      requests?: Array<{
        method: string;
        url: string;
        headers: Record<string, string | number>;
      }>;
    }>;
  };
  error_code?: string;
  error?: string;
}

interface TaskCreateResponse {
  status?: number;
  data?: { task_id?: string };
  error_code?: string;
  error?: string;
}

interface TaskStatusResponse {
  status?: number;
  data?: {
    task_status?: 'success' | 'error' | 'running' | 'queued';
    error?: string | null;
    results?: { url?: string } | null;
  };
  error_code?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A registered person image, reusable for 30 days. */
export interface PersonFileRef {
  fileId: string;
  /** ISO 8601. When the vendor stops recognising `fileId`. */
  expiresAt: string;
}

export interface CreateTryOnInput {
  /** The person, as a reused `file_id`. */
  personFileId: string;
  /** The garment, as a public URL. Never uploaded. */
  garmentImageUrl: string;
  garmentCategory: GarmentCategory;
  /** Only meaningful for `full_body` and `lower_body`. */
  changeShoes?: boolean;
}

export interface TaskState {
  taskId: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  /** YouCam's S3 URL. Expires in 2 hours — hand straight to storage. */
  resultUrl: string | null;
  error: YouCamError | null;
}

/** True when the server has enough config to talk to YouCam at all. */
export function isConfigured(): boolean {
  return hasYouCamCredentials;
}

/** Remaining rate-limit budget, surfaced on /health for debugging. */
export function rateLimitBudget(): number {
  return limiter.available();
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function requireConfig(): { baseUrl: string; apiKey: string } {
  if (!env.YOUCAM_API_BASE_URL || !env.YOUCAM_API_KEY) {
    throw youCamError(
      'InvalidAccessToken',
      'YOUCAM_API_KEY and YOUCAM_API_BASE_URL must both be set',
    );
  }
  return { baseUrl: env.YOUCAM_API_BASE_URL, apiKey: env.YOUCAM_API_KEY };
}

/**
 * Call the YouCam API.
 *
 * Note the auth header is `Bearer ` with exactly one space — the vendor is
 * strict about it, and a stray space reads as an invalid token rather than a
 * malformed header.
 */
async function callApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { baseUrl, apiKey } = requireConfig();
  await limiter.acquire();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });
  } catch (cause) {
    throw youCamError(
      'unknown_internal_error',
      `Network failure calling ${path}: ${String(cause)}`,
    );
  }

  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON body — handled by the status check below.
  }

  if (!response.ok) {
    const parsed = body as { error_code?: string; error?: string } | null;
    throw youCamError(
      parsed?.error_code ?? codeForHttpStatus(response.status),
      parsed?.error ?? `HTTP ${response.status} from ${path}: ${text.slice(0, 300)}`,
      response.status,
    );
  }

  return body as T;
}

// ---------------------------------------------------------------------------
// Upload path — used once per user, never for garments
// ---------------------------------------------------------------------------

/** Validate an image against the documented constraints before spending a call. */
export function validateImage(bytes: ArrayBuffer, contentType: string): void {
  if (!YOUCAM_LIMITS.ACCEPTED_CONTENT_TYPES.includes(contentType as 'image/jpg')) {
    throw youCamError(
      'InvalidParameters',
      `Unsupported content type "${contentType}" — only jpg and png are accepted`,
    );
  }
  if (bytes.byteLength > YOUCAM_LIMITS.MAX_FILE_BYTES) {
    throw youCamError(
      'exceed_max_filesize',
      `Image is ${bytes.byteLength} bytes, over the ${YOUCAM_LIMITS.MAX_FILE_BYTES} limit`,
    );
  }
}

/**
 * Register a file, PUT its bytes, and return a reusable reference.
 *
 * Two hops by design on the vendor's side: `POST /s2s/v2.0/file` reserves an
 * id and hands back a presigned S3 request, then the bytes go straight to S3.
 *
 * The PUT deliberately does **not** carry our Authorization header — the
 * presigned URL carries its own credentials in the query string, and an extra
 * Authorization header makes S3 reject the request.
 */
export async function uploadPersonImage(
  bytes: ArrayBuffer,
  contentType: string,
  fileName = 'person.jpg',
): Promise<PersonFileRef> {
  validateImage(bytes, contentType);

  const registration = await callApi<FileRegistrationResponse>(API_PATHS.file, {
    method: 'POST',
    body: JSON.stringify({
      files: [{ content_type: contentType, file_name: fileName, file_size: bytes.byteLength }],
    } satisfies FileRegistrationRequest),
  });

  const file = registration.data?.files?.[0];
  const upload = file?.requests?.[0];

  if (!file?.file_id || !upload?.url) {
    throw youCamError(
      registration.error_code ?? 'unknown_internal_error',
      `File registration returned no upload target: ${JSON.stringify(registration).slice(0, 300)}`,
    );
  }

  // Send exactly the headers the vendor handed back, and nothing else.
  const uploadHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(upload.headers ?? {})) {
    uploadHeaders[key] = String(value);
  }

  /**
   * The presigned upload goes to S3, not to YouCam.
   *
   * A network that cannot reach `*.s3-accelerate.amazonaws.com` therefore
   * fails here, several layers below anything the user did — and it surfaced
   * as a bare `TypeError: fetch failed` and a 500 with a stack trace. undici
   * puts the real reason on `cause`; say it, and say whose problem it is.
   */
  let putResponse: Response;
  try {
    putResponse = await fetch(upload.url, {
      method: upload.method ?? 'PUT',
      headers: uploadHeaders,
      body: bytes,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    const detail = cause?.code ?? cause?.message ?? (e as Error).message;
    const host = (() => {
      try {
        return new URL(upload.url).host;
      } catch {
        return 'the upload host';
      }
    })();
    throw youCamError(
      'unknown_internal_error',
      `Could not reach ${host} to upload your photo: ${detail}. This is a network problem between this backend and AWS, not a problem with the photo.`,
    );
  }

  if (!putResponse.ok) {
    throw youCamError(
      'unknown_internal_error',
      `Presigned upload failed: HTTP ${putResponse.status} ${await putResponse.text().catch(() => '')}`.slice(
        0,
        300,
      ),
    );
  }

  return {
    fileId: file.file_id,
    expiresAt: new Date(Date.now() + YOUCAM_LIMITS.FILE_TTL_MS).toISOString(),
  };
}

/** True when a stored file reference is still usable. */
export function isFileRefValid(fileId: string | null, expiresAt: string | null): boolean {
  if (!fileId || !expiresAt) return false;
  const expiry = Date.parse(expiresAt);
  return Number.isFinite(expiry) && expiry > Date.now();
}

// ---------------------------------------------------------------------------
// Task path — the steady state, no uploads
// ---------------------------------------------------------------------------

/**
 * Create a try-on task.
 *
 * Person by `src_file_id` (reused), garment by `ref_file_url` (passed straight
 * through). Mixing an id on one side with a URL on the other is explicitly
 * supported, and is the whole point of the design here.
 */
/**
 * What the vendor is actually told a garment is.
 *
 * `outerwear` is a category Slip needs and the task endpoint rejects. A chain
 * that had just rendered a shirt failed on the blazer with "garment_category
 * is not one of the accepted values" — the same request shape that had
 * succeeded a step earlier, differing only here. The type comment in
 * `types/vto.ts` says the reference spec spells it in full; the endpoint
 * disagrees, and the endpoint is the authority.
 *
 * Mapping it to `upper_body` loses nothing. Layering is produced by the chain,
 * not by this field: each step renders its garment onto the image the previous
 * step returned, so a blazer sent as `upper_body` still lands on a person
 * already wearing the shirt. The distinction matters to our ordering, which
 * keeps using `outerwear`, and not to the vendor.
 */
export function vendorCategory(category: GarmentCategory): string {
  return category === 'outerwear' ? 'upper_body' : category;
}

export async function createTryOnTask(input: CreateTryOnInput): Promise<string> {
  const body: Record<string, unknown> = {
    src_file_id: input.personFileId,
    ref_file_url: input.garmentImageUrl,
    garment_category: vendorCategory(input.garmentCategory),
  };

  // Only send when set — it affects full_body and lower_body only, and the
  // reference does not list it among the documented optional fields.
  if (input.changeShoes !== undefined) {
    body['change_shoes'] = input.changeShoes;
  }

  const response = await callApi<TaskCreateResponse>(API_PATHS.task, {
    method: 'POST',
    body: JSON.stringify(body),
  });

  const taskId = response.data?.task_id;
  if (!taskId) {
    /**
     * Log what we sent. The vendor's rejection lists three possible causes at
     * once — a missing src, a bad category, a missing ref — and says nothing
     * about which applied, so the request is the only way to tell them apart.
     * No secret is in this body; the key travels in the Authorization header.
     */
    console.warn(`[slip/youcam] task rejected. Request body: ${JSON.stringify(body)}`);
    throw youCamError(
      response.error_code ?? 'unknown_internal_error',
      `Task creation returned no task_id: ${JSON.stringify(response).slice(0, 300)}`,
    );
  }

  return taskId;
}

/** Fetch a task's current state. Does not throw for a still-running task. */
export async function getTaskState(taskId: string): Promise<TaskState> {
  const response = await callApi<TaskStatusResponse>(`${API_PATHS.task}/${taskId}`);
  const data = response.data;

  if (data?.task_status === 'success') {
    const url = data.results?.url;
    if (!url) {
      return {
        taskId,
        status: 'failed',
        resultUrl: null,
        error: new YouCamError(
          toTryOnError('unknown_internal_error', 'Task succeeded but returned no result URL'),
        ),
      };
    }
    return { taskId, status: 'succeeded', resultUrl: url, error: null };
  }

  if (data?.task_status === 'error') {
    return {
      taskId,
      status: 'failed',
      resultUrl: null,
      error: new YouCamError(toTryOnError(data.error, data.error ?? 'Task failed')),
    };
  }

  return {
    taskId,
    status: data?.task_status === 'running' ? 'processing' : 'pending',
    resultUrl: null,
    error: null,
  };
}

export interface WaitOptions {
  /** Give up after this long. Defaults to 2 minutes. */
  timeoutMs?: number;
  /** First poll delay. Doubles up to `maxIntervalMs`. */
  initialIntervalMs?: number;
  maxIntervalMs?: number;
}

/**
 * Poll a task to completion with capped exponential backoff.
 *
 * Backoff matters more than usual here: the rate limit is per-IP, so a tight
 * poll loop on one try-on eats the budget every other user shares.
 *
 * This is the interim implementation. `tasks.ts` wraps it behind `TaskResolver`
 * so the webhook route can take over without touching callers.
 */
export async function waitForTask(taskId: string, options: WaitOptions = {}): Promise<TaskState> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxIntervalMs = options.maxIntervalMs ?? 8_000;
  let interval = options.initialIntervalMs ?? 1_000;

  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const state = await getTaskState(taskId);
    if (state.status === 'succeeded' || state.status === 'failed') {
      return state;
    }

    if (Date.now() + interval > deadline) {
      return {
        taskId,
        status: 'failed',
        resultUrl: null,
        error: new YouCamError(
          toTryOnError('task_timeout', `Task ${taskId} did not finish within ${timeoutMs}ms`),
        ),
      };
    }

    await sleep(interval);
    interval = Math.min(interval * 2, maxIntervalMs);
  }
}

/**
 * Download a result before its URL expires.
 *
 * Called the instant a task succeeds. The two-hour TTL means these bytes must
 * reach our own storage promptly — see `storage.ts`.
 */
export async function downloadResult(
  url: string,
): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const response = await fetch(url);
  if (!response.ok) {
    throw youCamError(
      'error_download_image',
      `Could not download result from ${url}: HTTP ${response.status}`,
    );
  }

  return {
    bytes: await response.arrayBuffer(),
    contentType: response.headers.get('content-type') ?? 'image/jpeg',
  };
}

export { YouCamError } from './youcam-errors.js';
