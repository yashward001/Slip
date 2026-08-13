import { Hono } from 'hono';
import type { HealthResponse } from '@slip/shared';
import { hasWebhookSecret } from '../env.js';
import * as youcam from '../services/youcam.js';
import * as storage from '../services/storage.js';
import * as llm from '../services/llm.js';
import * as db from '../db/supabase.js';
import { resolver } from '../services/tasks.js';

/** The one route that is real, not mocked. */
export const healthRoute = new Hono();

const startedAt = Date.now();

healthRoute.get('/', (c) => {
  const body: HealthResponse = {
    status: 'ok',
    version: '0.1.0',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    dependencies: {
      youcam: youcam.isConfigured() ? 'configured' : 'missing_key',
      supabase: db.isConfigured() ? 'configured' : 'missing_key',
      storage: storage.isConfigured() ? 'configured' : 'missing_key',
      llm: llm.isConfigured() ? 'configured' : 'missing_key',
      webhook: hasWebhookSecret ? 'configured' : 'missing_secret',
    },
  };

  return c.json({
    ...body,
    // Diagnostics beyond the shared contract — handy when a demo starts
    // returning 429s and nobody knows why.
    diagnostics: {
      taskResolver: resolver().mode,
      youcamRateLimitBudget: youcam.rateLimitBudget(),
    },
  });
});
