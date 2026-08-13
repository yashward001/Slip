import { Hono } from 'hono';
import { z } from 'zod';
import { PoseQualityError, deriveMeasurements, type CreateBodyProfileResponse } from '@slip/shared';
import { badRequest, errorResponse } from '../lib/errors.js';
import { saveBodyProfile } from '../db/body-profiles.js';
import { MAX_HEIGHT_CM, MIN_HEIGHT_CM } from '@slip/shared';

/**
 * Body profile creation — the endpoint the `/scan` page posts to.
 *
 * Receives landmarks, not the full-body photo. That photo never leaves the
 * user's device: MediaPipe runs client-side, and only the 33 landmarks travel.
 *
 * The upper-body portrait *is* sent, because YouCam needs it, but it is held
 * only long enough to exchange for a `file_id` on the first try-on.
 */
export const bodyProfileRoute = new Hono();

const landmarkSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  visibility: z.number(),
});

const createSchema = z.object({
  heightCm: z.number().min(MIN_HEIGHT_CM).max(MAX_HEIGHT_CM),
  poseLandmarks: z.array(landmarkSchema).min(33),
  poseWorldLandmarks: z.array(landmarkSchema).min(33),
  // ~10MB of base64. The vendor caps files at 10MB anyway.
  tryOnPortraitDataUrl: z.string().max(15_000_000).optional(),
});

/** Split a `data:image/jpeg;base64,...` URL into bytes and content type. */
function decodeDataUrl(dataUrl: string): { bytes: ArrayBuffer; contentType: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl);
  if (!match?.[1] || !match[2]) return null;

  const buffer = Buffer.from(match[2], 'base64');
  return {
    bytes: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
    contentType: match[1],
  };
}

/** POST /body-profile */
bodyProfileRoute.post('/', async (c) => {
  const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_body_profile', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  const { heightCm, poseLandmarks, poseWorldLandmarks, tryOnPortraitDataUrl } = parsed.data;

  try {
    // World landmarks, not normalised — see deriveMeasurements on why.
    const measurements = deriveMeasurements(poseWorldLandmarks, heightCm);

    const portrait = tryOnPortraitDataUrl ? decodeDataUrl(tryOnPortraitDataUrl) : null;

    // TODO(auth): derive userId from the Supabase JWT rather than a placeholder.
    const profile = await saveBodyProfile({
      id: crypto.randomUUID(),
      userId: 'local-user',
      heightCm,
      poseLandmarks,
      poseWorldLandmarks,
      measurements,
      youcamFileId: null,
      youcamFileExpiresAt: null,
      createdAt: new Date().toISOString(),
      ...(portrait
        ? { tryOnPortraitBytes: portrait.bytes, tryOnPortraitContentType: portrait.contentType }
        : {}),
    });

    const body: CreateBodyProfileResponse = {
      profile: {
        id: profile.id,
        userId: profile.userId,
        heightCm: profile.heightCm,
        poseLandmarks: profile.poseLandmarks,
        poseWorldLandmarks: profile.poseWorldLandmarks,
        measurements: profile.measurements,
        youcamFileId: profile.youcamFileId,
        youcamFileExpiresAt: profile.youcamFileExpiresAt,
        createdAt: profile.createdAt,
      },
      measurements,
    };

    return c.json(body, 201);
  } catch (e) {
    // A rejected scan is a normal outcome, not a server fault — the user is
    // told what to fix and asked to retake it.
    if (e instanceof PoseQualityError) {
      return badRequest(c, 'pose_quality', e.message);
    }
    return errorResponse(c, 500, 'body_profile_failed', (e as Error).message);
  }
});
