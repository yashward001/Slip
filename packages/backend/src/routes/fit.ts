import { Hono } from 'hono';
import { z } from 'zod';
import {
  GARMENT_TYPES,
  MEASUREMENT_UNITS,
  SIZE_CHART_BASES,
  SIZE_CHART_SOURCES,
  FIT_VERDICTS,
  PoseQualityError,
  deriveMeasurements,
  estimateFit,
  type BodyMeasurements,
  type FitResponse,
} from '@slip/shared';
import { badRequest, describeValidationFailure, errorResponse, notFound } from '../lib/errors.js';
import { getBodyProfile } from '../db/body-profiles.js';

/**
 * Fit estimation.
 *
 * All fit math runs here, never in a client — the engine lives in
 * `@slip/shared/fit` so the same code could run either side, but keeping it
 * server-only means the ease constants can be retuned without shipping a new
 * extension build to every user.
 */
export const fitRoute = new Hono();

const landmarkSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  visibility: z.number(),
});

const sizeMeasurementsSchema = z.object({
  chest: z.number().optional(),
  waist: z.number().optional(),
  hip: z.number().optional(),
  shoulder: z.number().optional(),
  length: z.number().optional(),
  inseam: z.number().optional(),
  sleeve: z.number().optional(),
});

/**
 * Built from the shared vocabularies, not re-typed here.
 *
 * Hand-copying them is how `source` came to list three of its four members:
 * every chart derived from size labels was rejected at this boundary with a
 * message naming the schema's expectations and not the value that arrived.
 * Importing the arrays makes that drift impossible.
 */
const sizeChartSchema = z.object({
  garmentType: z.enum(GARMENT_TYPES),
  unit: z.enum(MEASUREMENT_UNITS),
  basis: z.enum(SIZE_CHART_BASES),
  source: z.enum(SIZE_CHART_SOURCES),
  measurements: z.record(z.string(), sizeMeasurementsSchema),
});

const fitRequestSchema = z
  .object({
    bodyProfileId: z.string().optional(),
    poseWorldLandmarks: z.array(landmarkSchema).optional(),
    heightCm: z.number().positive().max(300).optional(),
    sizeChart: sizeChartSchema,
    sizes: z.array(z.string()).optional(),
    retailerId: z.string().optional(),
  })
  .refine((v) => Boolean(v.bodyProfileId) || (v.poseWorldLandmarks && v.heightCm), {
    message: 'Provide either bodyProfileId, or both poseWorldLandmarks and heightCm',
  });

/** Rank verdicts by desirability, so 'good' wins over 'snug' and 'loose'. */
const VERDICT_PREFERENCE: Record<string, number> = {
  good: 0,
  snug: 1,
  loose: 2,
  too_small: 3,
  too_large: 4,
};

/** POST /fit — score one or every size against a body. */
fitRoute.post('/', async (c) => {
  const parsed = fitRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_fit_request', describeValidationFailure(parsed.error));
  }

  const { bodyProfileId, poseWorldLandmarks, heightCm, sizeChart, sizes, retailerId } = parsed.data;

  try {
    // --- Resolve the body -------------------------------------------------
    let measurements: BodyMeasurements;
    /**
     * Whether chest/waist/hip were taped rather than modelled from landmarks.
     *
     * A scan infers circumferences by treating each cross-section as an
     * ellipse, which is what `relies_on_estimated_circumference` warns about.
     * Applying that caveat to typed tape measurements would understate a
     * verdict built on better data than the scan produces.
     */
    let circumferencesAreMeasured = false;

    if (bodyProfileId) {
      const profile = await getBodyProfile(bodyProfileId);
      if (!profile) {
        return notFound(c, 'unknown_body_profile', `No body profile ${bodyProfileId}`);
      }
      measurements = profile.measurements;
      circumferencesAreMeasured = profile.source === 'manual';
    } else {
      // One-shot: the scan page can preview a fit before saving a profile.
      measurements = deriveMeasurements(poseWorldLandmarks!, heightCm!);
    }

    // --- Score ------------------------------------------------------------
    const targetSizes = sizes?.length ? sizes : Object.keys(sizeChart.measurements);
    const estimates = targetSizes
      .filter((size) => sizeChart.measurements[size])
      .map((size) =>
        estimateFit(measurements, sizeChart, size, { retailerId, circumferencesAreMeasured }),
      );

    // Best = most desirable verdict, tie-broken by confidence.
    const recommended = [...estimates].sort((a, b) => {
      const rank = (VERDICT_PREFERENCE[a.verdict] ?? 9) - (VERDICT_PREFERENCE[b.verdict] ?? 9);
      return rank !== 0 ? rank : b.confidence - a.confidence;
    })[0];

    const acceptable =
      recommended &&
      FIT_VERDICTS.indexOf(recommended.verdict) >= 1 &&
      FIT_VERDICTS.indexOf(recommended.verdict) <= 3;

    const body: FitResponse = {
      estimates,
      measurements,
      recommendedSize: acceptable ? recommended.size : null,
    };

    return c.json(body);
  } catch (e) {
    if (e instanceof PoseQualityError) {
      return badRequest(c, 'pose_quality', e.message);
    }
    return errorResponse(c, 500, 'fit_failed', (e as Error).message);
  }
});
