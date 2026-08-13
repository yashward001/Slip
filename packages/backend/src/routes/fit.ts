import { Hono } from 'hono';
import { z } from 'zod';
import type { FitResponse } from '@slip/shared';
import { badRequest } from '../lib/errors.js';
import { MOCK_MEASUREMENTS, mockFitEstimate } from '../mocks.js';

/**
 * Fit estimation.
 *
 * MOCKED. The real implementation calls `deriveMeasurements` then `estimateFit`
 * from `@slip/shared/fit`, both of which currently throw 'not implemented'.
 * Fit math runs here and never in a client, per the architecture rules.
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

const sizeChartSchema = z.object({
  garmentType: z.enum(['top', 'bottom', 'dress', 'outerwear', 'unknown']),
  unit: z.enum(['cm', 'in']),
  basis: z.enum(['body', 'garment', 'unknown']),
  source: z.enum(['adapter', 'llm-fallback', 'user-provided']),
  measurements: z.record(z.string(), sizeMeasurementsSchema),
});

const fitRequestSchema = z
  .object({
    bodyProfileId: z.string().optional(),
    poseLandmarks: z.array(landmarkSchema).optional(),
    heightCm: z.number().positive().max(300).optional(),
    sizeChart: sizeChartSchema,
    sizes: z.array(z.string()).optional(),
  })
  .refine((v) => Boolean(v.bodyProfileId) || (v.poseLandmarks && v.heightCm), {
    message: 'Provide either bodyProfileId, or both poseLandmarks and heightCm',
  });

/** POST /fit — score one or every size against a body. */
fitRoute.post('/', async (c) => {
  const parsed = fitRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_fit_request', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  const { sizeChart, sizes } = parsed.data;
  const targetSizes = sizes?.length ? sizes : Object.keys(sizeChart.measurements);

  // TODO(fit): replace with
  //   const body = await resolveBodyMeasurements(parsed.data);
  //   const estimates = targetSizes.map((s) => estimateFit(body, sizeChart, s));
  const body: FitResponse = {
    estimates: targetSizes.map(mockFitEstimate),
    measurements: MOCK_MEASUREMENTS,
    recommendedSize: targetSizes.find((s) => s === 'M') ?? targetSizes[0] ?? null,
  };

  return c.json(body);
});
