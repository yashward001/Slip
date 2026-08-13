import { Hono } from 'hono';
import type { HealthResponse } from '@slip/shared';
import * as youcam from '../services/youcam.js';
import * as llm from '../services/llm.js';
import * as db from '../db/supabase.js';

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
      llm: llm.isConfigured() ? 'configured' : 'missing_key',
    },
  };

  return c.json(body);
});
