import { Hono } from 'hono';
import { z } from 'zod';
import {
  GARMENT_CATEGORIES,
  rankImages,
  resolveGarmentReference,
  type VtoResponse,
} from '@slip/shared';
import { badRequest, describeValidationFailure, errorResponse, notFound } from '../lib/errors.js';
import { getBodyProfile, portraitBytes, saveYouCamFileRef } from '../db/body-profiles.js';
import { isFileRefValid, createTryOnTask, uploadPersonImage } from '../services/youcam.js';
import { GarmentImageError, fetchableGarmentUrl } from '../services/garment-image.js';
import { getOutfitRun, startOutfitRun } from '../services/outfit-runner.js';
import { MAX_OUTFIT_ITEMS, planOutfit } from '@slip/shared';
import { YouCamError, toTryOnError } from '../services/youcam-errors.js';
import { persistTryOnResult } from '../services/storage.js';
import { getTask, putTask, resolver, updateTask } from '../services/tasks.js';

/**
 * Virtual try-on.
 *
 * The request carries no person image. The backend resolves it from the stored
 * body profile — uploading once, then reusing the `file_id` for 30 days — and
 * passes the garment through as a plain URL that is never uploaded at all.
 * See `services/youcam.ts` for why the two images are handled so differently.
 */
export const vtoRoute = new Hono();

const vtoRequestSchema = z.object({
  bodyProfileId: z.string().min(1),
  garmentImageUrl: z.string().url(),
  /** The page the user is on. Sent as Referer when we fetch the image. */
  productUrl: z.string().url().optional(),
  /**
   * Other images from the same product, tried in order if the chosen one
   * cannot be fetched. A retailer serving one asset badly is common; serving
   * every asset badly is not.
   */
  alternateImageUrls: z.array(z.string().url()).max(6).optional(),
  modelWornImageUrl: z.string().url().nullable().optional(),
  garmentCategory: z.enum(GARMENT_CATEGORIES),
  retailerId: z.string().optional(),
});

/** POST /vto — start a try-on. */
vtoRoute.post('/', async (c) => {
  const parsed = vtoRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_vto_request', describeValidationFailure(parsed.error));
  }

  const {
    bodyProfileId,
    garmentImageUrl,
    modelWornImageUrl,
    garmentCategory,
    productUrl,
    alternateImageUrls,
  } = parsed.data;

  // --- Pick the reference image BEFORE spending anything -----------------
  // Lower-body try-on needs a worn outfit, not a flat product shot. Catching
  // that here costs nothing; catching it at the vendor costs a credit and
  // surfaces as an opaque error_apply_region_mismatch several seconds later.
  // Score the images we were given so the guard can judge on confidence
  // rather than mere presence — see resolveGarmentReference.
  const reference = resolveGarmentReference(
    {
      imageUrls: [garmentImageUrl],
      modelWornImageUrl: modelWornImageUrl ?? null,
      imageCandidates: rankImages(
        modelWornImageUrl ? [modelWornImageUrl, garmentImageUrl] : [garmentImageUrl],
      ),
    },
    garmentCategory,
  );

  if (!reference.ok) {
    const body: VtoResponse = {
      taskId: '',
      status: 'failed',
      result: null,
      error: reference.error,
    };
    return c.json(body, 422);
  }

  // --- Resolve the person, uploading only if we must ---------------------
  const profile = await getBodyProfile(bodyProfileId);
  if (!profile) {
    const body: VtoResponse = {
      taskId: '',
      status: 'failed',
      result: null,
      error: toTryOnError('no_body_profile', `No body profile ${bodyProfileId}`),
    };
    return c.json(body, 404);
  }

  try {
    let fileId = profile.youcamFileId;

    if (!isFileRefValid(profile.youcamFileId, profile.youcamFileExpiresAt)) {
      // Either the first try-on for this user, or the 30-day file has lapsed.
      // From storage when this process has never seen the photo — a restart
      // must not cost the user a portrait they already added.
      const bytes = await portraitBytes(profile);
      if (!bytes) {
        return c.json(
          {
            taskId: '',
            status: 'failed',
            result: null,
            error: toTryOnError(
              'no_body_profile',
              'Add a photo of yourself before running a try-on.',
            ),
          } satisfies VtoResponse,
          409,
        );
      }

      const ref = await uploadPersonImage(
        bytes,
        profile.tryOnPortraitContentType ?? 'image/jpg',
      );
      await saveYouCamFileRef(profile.id, ref);
      fileId = ref.fileId;
    }

    /**
     * Hand YouCam a URL on our own bucket, not the retailer's CDN.
     *
     * YouCam fetches `ref_file_url` server-side, and retailers block exactly
     * that: Zara answers 403 to anything without a browser User-Agent, so
     * every try-on there failed with `error_download_image` — a failure caused
     * by a request the user never made and could not influence.
     */
    let garmentUrl: string;
    try {
      garmentUrl = await fetchableGarmentUrl(
        reference.url,
        productUrl,
        // Fall back through the product's other images. The chosen one is the
        // best candidate, not the only one, and a retailer that refuses a
        // single asset will usually serve its siblings.
        (alternateImageUrls ?? []).filter((url) => url !== reference.url),
      );
    } catch (e) {
      if (e instanceof GarmentImageError) {
        const body: VtoResponse = {
          taskId: '',
          status: 'failed',
          result: null,
          /**
           * Our own diagnosis, not the vendor's generic line.
           *
           * `toTryOnError` replaces the message with a table entry that reads
           * "try again in a moment" — actively wrong when a retailer has
           * refused us outright, which will still be true in a moment. We know
           * exactly what happened here, so say it.
           */
          error: {
            code: 'error_download_image',
            message: e.message,
            userMessage: e.userMessage,
            retryable: e.retryable,
          },
        };
        return c.json(body, 422);
      }
      throw e;
    }

    const taskId = await createTryOnTask({
      personFileId: fileId!,
      garmentImageUrl: garmentUrl,
      garmentCategory,
    });

    putTask({
      taskId,
      userId: profile.userId,
      status: 'processing',
      result: null,
      error: null,
      createdAt: Date.now(),
    });

    const body: VtoResponse = {
      taskId,
      status: 'processing',
      result: null,
      error: null,
    };
    return c.json(body, 202);
  } catch (e) {
    if (e instanceof YouCamError) {
      const body: VtoResponse = { taskId: '', status: 'failed', result: null, error: e.toJSON() };
      return c.json(body, e.httpStatus === 401 ? 502 : 422);
    }
    throw e;
  }
});

/**
 * GET /vto/:taskId — poll a try-on.
 *
 * On first observing success this downloads the result and re-hosts it, because
 * the vendor's URL expires two hours later. The returned `TryOnResult` says
 * whether that succeeded: `'persisted'` is safe to save, `'ephemeral'` is
 * preview-only and the cart will refuse it.
 */
/**
 * POST /vto/outfit — try several garments on at once.
 *
 * YouCam renders one garment per task, so this chains them: the portrait takes
 * the first, its result becomes the subject for the second, and so on. Each
 * link costs a credit, which is why the whole selection is validated before
 * any of it runs.
 *
 * Returns immediately with an id to poll. A four-garment chain outlives any
 * reasonable request timeout.
 */
const outfitSchema = z.object({
  bodyProfileId: z.string(),
  items: z
    .array(
      z.object({
        id: z.string(),
        garmentImageUrl: z.string().url(),
        garmentCategory: z.enum(GARMENT_CATEGORIES),
        productUrl: z.string().url().optional(),
        alternateImageUrls: z.array(z.string().url()).max(6).optional(),
        label: z.string().optional(),
      }),
    )
    .min(1)
    .max(MAX_OUTFIT_ITEMS),
});

vtoRoute.post('/outfit', async (c) => {
  const parsed = outfitSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_outfit', describeValidationFailure(parsed.error));
  }

  const { bodyProfileId, items } = parsed.data;

  // Reject an unwearable combination before spending anything on it.
  const plan = planOutfit(items);
  if (!plan.ok) return badRequest(c, 'invalid_outfit', plan.reason);

  const profile = await getBodyProfile(bodyProfileId);
  if (!profile) {
    return notFound(c, 'unknown_body_profile', `No body profile ${bodyProfileId}`);
  }

  // The subject for the first link. Reuses the stored file id when it is still
  // valid, exactly as the single-garment path does.
  let personFileId = profile.youcamFileId;
  if (!isFileRefValid(profile.youcamFileId, profile.youcamFileExpiresAt)) {
    const bytes = await portraitBytes(profile);
    if (!bytes) {
      return errorResponse(
        c,
        409,
        'no_body_profile',
        'Add a photo of yourself before running a try-on.',
      );
    }
    const ref = await uploadPersonImage(bytes, profile.tryOnPortraitContentType ?? 'image/jpg');
    await saveYouCamFileRef(profile.id, ref);
    personFileId = ref.fileId;
  }

  const outfitId = crypto.randomUUID();
  const run = startOutfitRun({
    outfitId,
    userId: profile.userId,
    personFileId: personFileId!,
    items: plan.ordered,
  });

  return c.json({ outfitId, status: run.status, steps: run.steps, completed: 0 }, 202);
});

/** GET /vto/outfit/:outfitId — progress and, eventually, the image. */
vtoRoute.get('/outfit/:outfitId', (c) => {
  const run = getOutfitRun(c.req.param('outfitId'));
  if (!run) {
    return notFound(c, 'unknown_outfit', 'That outfit run is not in flight on this instance.');
  }

  return c.json({
    outfitId: run.outfitId,
    status: run.status,
    steps: run.steps,
    completed: run.completed,
    result: run.result,
    error: run.error,
  });
});

vtoRoute.get('/:taskId', async (c) => {
  const taskId = c.req.param('taskId');
  const record = getTask(taskId);

  if (!record) {
    return notFound(c, 'unknown_task', `No task ${taskId} in flight on this instance`);
  }

  // Already terminal — do not re-download or re-upload.
  if (record.status === 'succeeded' || record.status === 'failed') {
    const body: VtoResponse = {
      taskId,
      status: record.status,
      result: record.result,
      error: record.error as VtoResponse['error'],
    };
    return c.json(body);
  }

  try {
    const state = await resolver().await(taskId);

    if (state.status === 'succeeded' && state.resultUrl) {
      // Immediately — every second counts against the 2h expiry.
      const result = await persistTryOnResult(state.resultUrl, record.userId);
      updateTask(taskId, { status: 'succeeded', result });

      const body: VtoResponse = { taskId, status: 'succeeded', result, error: null };
      return c.json(body);
    }

    if (state.status === 'failed') {
      const error = state.error?.toJSON() ?? toTryOnError('unknown', 'Task failed');
      updateTask(taskId, { status: 'failed', error });

      const body: VtoResponse = { taskId, status: 'failed', result: null, error };
      return c.json(body, 422);
    }

    const body: VtoResponse = { taskId, status: state.status, result: null, error: null };
    return c.json(body, 202);
  } catch (e) {
    if (e instanceof YouCamError) {
      const body: VtoResponse = { taskId, status: 'failed', result: null, error: e.toJSON() };
      return c.json(body, 422);
    }
    return errorResponse(c, 500, 'vto_failed', (e as Error).message);
  }
});
