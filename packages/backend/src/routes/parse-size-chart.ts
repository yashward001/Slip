import { Hono } from 'hono';
import { z } from 'zod';
import type { ParseSizeChartResponse } from '@slip/shared';
import { badRequest } from '../lib/errors.js';
import { MOCK_SIZE_CHART } from '../mocks.js';

/**
 * Size-chart LLM fallback.
 *
 * MOCKED. This is the endpoint the content script hits when
 * `resolveAdapter(hostname)` returns null, or when a matched adapter's
 * `extractSizeChart` comes back null. See `services/llm.ts`.
 */
export const parseSizeChartRoute = new Hono();

const parseRequestSchema = z.object({
  // Guard rail: PDP HTML is huge and the LLM call is the expensive one.
  html: z.string().min(1).max(500_000),
  productUrl: z.string().url(),
  garmentTypeHint: z.string().optional(),
});

/** POST /parse-size-chart */
parseSizeChartRoute.post('/', async (c) => {
  const parsed = parseRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(
      c,
      'invalid_parse_request',
      parsed.error.issues[0]?.message ?? 'Invalid body',
    );
  }

  // TODO(llm): const result = await llm.parseSizeChartFromHtml(parsed.data);
  const body: ParseSizeChartResponse = {
    sizeChart: { ...MOCK_SIZE_CHART, source: 'llm-fallback' },
    confidence: 0.5,
  };

  return c.json(body);
});
