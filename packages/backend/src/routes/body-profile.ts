import { Hono } from 'hono';
import { z } from 'zod';
import {
  PoseQualityError,
  deriveMeasurements,
  measurementsFromManual,
  ManualMeasurementError,
  type CreateBodyProfileResponse,
  type MigrateBodyProfileResponse,
} from '@slip/shared';
import { badRequest, errorResponse } from '../lib/errors.js';
import {
  ANONYMOUS_USER_ID,
  attachPortrait,
  getLatestProfileForUser,
  migrateLocalProfile,
  saveBodyProfile,
} from '../db/body-profiles.js';
import { publicUrl } from '../services/storage.js';
import { currentUser, requireAuth } from '../lib/auth.js';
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

/** ~10MB of base64. The vendor caps files at 10MB anyway. */
const portraitSchema = z.string().max(15_000_000).optional();

const createSchema = z.object({
  heightCm: z.number().min(MIN_HEIGHT_CM).max(MAX_HEIGHT_CM),
  poseLandmarks: z.array(landmarkSchema).min(33),
  poseWorldLandmarks: z.array(landmarkSchema).min(33),
  tryOnPortraitDataUrl: portraitSchema,
});

/**
 * A profile the user typed instead of scanning.
 *
 * Needed because Chrome will not show a camera permission prompt over a side
 * panel, which leaves the extension unable to onboard at all. It is not a
 * lesser path: the scan models circumferences from landmark widths, while
 * these are tape measurements, so they skip the approximation caveat rather
 * than earning a new one.
 */
const manualSchema = z.object({
  heightCm: z.number().min(MIN_HEIGHT_CM).max(MAX_HEIGHT_CM),
  chestCm: z.number(),
  waistCm: z.number(),
  hipCm: z.number(),
  inseamCm: z.number().optional(),
  shoulderWidthCm: z.number().optional(),
  armLengthCm: z.number().optional(),
  tryOnPortraitDataUrl: portraitSchema,
});

/**
 * Replay of a signed-out profile into an account.
 *
 * Landmarks are optional because a manual profile has none, and `source` is
 * carried rather than assumed: replaying a typed profile as a scan would
 * re-attach the estimated-circumference caveat to taped measurements. The
 * refinement keeps the invariant the database also enforces — a scan must
 * bring the landmarks it claims to be derived from.
 */
const migrateSchema = createSchema
  .extend({
    clientProfileId: z.string().min(1),
    poseLandmarks: z.array(landmarkSchema).min(33).optional(),
    poseWorldLandmarks: z.array(landmarkSchema).min(33).optional(),
    source: z.enum(['scan', 'manual']).default('scan'),
    // The typed values, not the derived measurements. Re-deriving server-side
    // keeps range validation here rather than trusting whatever the client
    // computed.
    chestCm: z.number().optional(),
    waistCm: z.number().optional(),
    hipCm: z.number().optional(),
    inseamCm: z.number().optional(),
    shoulderWidthCm: z.number().optional(),
    armLengthCm: z.number().optional(),
  })
  .refine((v) => v.source === 'manual' || (v.poseLandmarks && v.poseWorldLandmarks), {
    message: 'A scanned profile must include pose landmarks.',
  })
  .refine((v) => v.source === 'scan' || (v.chestCm && v.waistCm && v.hipCm), {
    message: 'A manual profile must include chest, waist and hip.',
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

/**
 * POST /body-profile/manual — a profile from typed measurements.
 *
 * Separate from POST / rather than a union on one endpoint: the two have
 * disjoint required fields and completely different validation failures, and
 * collapsing them would make a bad scan and a mistyped waist indistinguishable
 * in the error response.
 */
bodyProfileRoute.post('/manual', async (c) => {
  const parsed = manualSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_measurements', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  const { tryOnPortraitDataUrl, ...input } = parsed.data;

  try {
    const { measurements } = measurementsFromManual(input);
    const portrait = tryOnPortraitDataUrl ? decodeDataUrl(tryOnPortraitDataUrl) : null;
    const user = c.get('user');

    const profile = await saveBodyProfile({
      id: crypto.randomUUID(),
      userId: user?.id ?? ANONYMOUS_USER_ID,
      heightCm: input.heightCm,
      // Null, not an empty array: there is no pose behind these numbers, and a
      // fabricated one would be re-derived from later as though it were real.
      poseLandmarks: null,
      poseWorldLandmarks: null,
      measurements,
      source: 'manual',
      hasPortrait: Boolean(portrait),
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
        source: profile.source,
        hasPortrait: profile.hasPortrait,
        youcamFileId: profile.youcamFileId,
        youcamFileExpiresAt: profile.youcamFileExpiresAt,
        createdAt: profile.createdAt,
      },
      measurements,
    };

    return c.json(body, 201);
  } catch (e) {
    if (e instanceof ManualMeasurementError) {
      return badRequest(c, 'invalid_measurements', e.message);
    }
    return errorResponse(c, 500, 'body_profile_failed', (e as Error).message);
  }
});

/**
 * GET /body-profile/me — the signed-in user's profile.
 *
 * The endpoint that makes a profile belong to a person rather than a browser.
 * The only pointer to a profile used to be an id in the extension's
 * `chrome.storage.local`, so signing in on another machine — or after clearing
 * extension storage — found nothing and asked a returning user to measure
 * themselves again.
 *
 * Returns 200 with `profile: null` rather than 404. "This account has no
 * profile yet" is a normal state on first use, not an error, and making the
 * caller distinguish a missing profile from a failed request invites treating
 * a network blip as "you never onboarded".
 */
bodyProfileRoute.get('/me', requireAuth, async (c) => {
  const user = currentUser(c);

  try {
    const profile = await getLatestProfileForUser(user.id);
    if (!profile) return c.json({ profile: null });

    return c.json({
      profile: {
        id: profile.id,
        userId: profile.userId,
        heightCm: profile.heightCm,
        measurements: profile.measurements,
        source: profile.source,
        hasPortrait: profile.hasPortrait,
        // The photo itself, so the panel can show what it has on file.
        portraitUrl: profile.portraitPath ? publicUrl(profile.portraitPath) : null,
        createdAt: profile.createdAt,
      },
    });
  } catch (e) {
    return errorResponse(c, 500, 'body_profile_failed', (e as Error).message);
  }
});

/**
 * PUT /body-profile/:id/portrait — add or replace the try-on photo.
 *
 * Its own endpoint because the photo arrives later than the measurements now.
 * Onboarding asks only for numbers — a camera prompt cannot be shown in a side
 * panel at all, and a file picker can — so the subject photo is supplied
 * whenever the user actually wants to try something on.
 */
bodyProfileRoute.put('/:id/portrait', async (c) => {
  const parsed = z
    .object({ tryOnPortraitDataUrl: z.string().max(15_000_000) })
    .safeParse(await c.req.json().catch(() => null));

  if (!parsed.success) {
    return badRequest(c, 'invalid_portrait', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  const decoded = decodeDataUrl(parsed.data.tryOnPortraitDataUrl);
  if (!decoded) {
    return badRequest(c, 'invalid_portrait', 'Expected a base64 data URL.');
  }
  if (!decoded.contentType.startsWith('image/')) {
    return badRequest(c, 'invalid_portrait', `Expected an image, got ${decoded.contentType}.`);
  }

  try {
    const profile = await attachPortrait(c.req.param('id'), decoded.bytes, decoded.contentType);
    if (!profile) {
      return errorResponse(c, 404, 'unknown_body_profile', 'No such body profile.');
    }
    return c.json({ ok: true, hasPortrait: true });
  } catch (e) {
    return errorResponse(c, 500, 'portrait_failed', (e as Error).message);
  }
});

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

    // Signed-out is the normal case here: the scan runs before any sign-in
    // prompt. An anonymous profile lives server-side only for this session and
    // in the extension's chrome.storage.local; it is replayed into the account
    // by POST /body-profile/migrate on first sign-in.
    const user = c.get('user');

    const profile = await saveBodyProfile({
      id: crypto.randomUUID(),
      userId: user?.id ?? ANONYMOUS_USER_ID,
      heightCm,
      poseLandmarks,
      poseWorldLandmarks,
      measurements,
      source: 'scan',
      hasPortrait: Boolean(portrait),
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
        source: profile.source,
        hasPortrait: profile.hasPortrait,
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

/**
 * POST /body-profile/migrate — replay a signed-out scan into the account.
 *
 * Idempotent on `(user_id, client_profile_id)`. Signing in twice, or on a
 * second machine that still holds the same local profile, must not duplicate
 * the scan — and silently dropping the profile instead would lose the only
 * body measurements the user has, which is exactly the failure this endpoint
 * exists to avoid.
 */
bodyProfileRoute.post('/migrate', requireAuth, async (c) => {
  const parsed = migrateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_migration', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  const user = currentUser(c);
  const {
    clientProfileId,
    heightCm,
    poseLandmarks,
    poseWorldLandmarks,
    tryOnPortraitDataUrl,
    source,
  } = parsed.data;

  try {
    // A manual profile has no pose to derive from; the refinements above
    // guarantee whichever branch runs has the inputs it needs.
    const measurements =
      source === 'manual'
        ? measurementsFromManual({
            heightCm,
            chestCm: parsed.data.chestCm!,
            waistCm: parsed.data.waistCm!,
            hipCm: parsed.data.hipCm!,
            ...(parsed.data.inseamCm !== undefined ? { inseamCm: parsed.data.inseamCm } : {}),
            ...(parsed.data.shoulderWidthCm !== undefined
              ? { shoulderWidthCm: parsed.data.shoulderWidthCm }
              : {}),
            ...(parsed.data.armLengthCm !== undefined
              ? { armLengthCm: parsed.data.armLengthCm }
              : {}),
          }).measurements
        : deriveMeasurements(poseWorldLandmarks!, heightCm);
    const portrait = tryOnPortraitDataUrl ? decodeDataUrl(tryOnPortraitDataUrl) : null;

    const { profile, created } = await migrateLocalProfile({
      userId: user.id,
      clientProfileId,
      heightCm,
      source,
      // Absent means manual, which stores null rather than a fabricated pose.
      poseLandmarks: poseLandmarks ?? null,
      poseWorldLandmarks: poseWorldLandmarks ?? null,
      measurements,
      ...(portrait
        ? { tryOnPortraitBytes: portrait.bytes, tryOnPortraitContentType: portrait.contentType }
        : {}),
    });

    const body: MigrateBodyProfileResponse = { profile, created };
    return c.json(body, created ? 201 : 200);
  } catch (e) {
    if (e instanceof PoseQualityError) return badRequest(c, 'pose_quality', e.message);
    return errorResponse(c, 500, 'migration_failed', (e as Error).message);
  }
});
