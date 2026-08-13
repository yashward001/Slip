import { Hono } from 'hono';
import { z } from 'zod';
import type { VtoResponse, VtoStatusResponse } from '@slip/shared';
import { badRequest } from '../lib/errors.js';

/**
 * Virtual try-on.
 *
 * MOCKED. Every YouCam call lives behind `services/youcam.ts`, which is
 * deliberately unimplemented — see the TODO block there. These handlers return
 * correctly-typed placeholders so the side panel's try-on flow (submit → poll →
 * render) can be built and demoed end-to-end today.
 */
export const vtoRoute = new Hono();

const vtoRequestSchema = z.object({
  personImageUrl: z.string().min(1),
  garmentImageUrl: z.string().min(1),
  garmentCategory: z.enum(['upper_body', 'lower_body', 'full_body']),
});

/** POST /vto — start a try-on. */
vtoRoute.post('/', async (c) => {
  const parsed = vtoRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return badRequest(c, 'invalid_vto_request', parsed.error.issues[0]?.message ?? 'Invalid body');
  }

  // TODO(vto): const task = await youcam.createTryOnTask(parsed.data);
  const body: VtoResponse = {
    taskId: 'mock-task-1',
    status: 'processing',
    resultImageUrl: null,
    error: null,
  };

  return c.json(body, 202);
});

/** GET /vto/:taskId — poll a try-on. */
vtoRoute.get('/:taskId', (c) => {
  const taskId = c.req.param('taskId');

  // TODO(vto): const task = await youcam.getTryOnTask(taskId);
  const body: VtoStatusResponse = {
    taskId,
    status: 'succeeded',
    // Placeholder image so the side panel has something to render. Swap for the
    // vendor's result URL (or our Supabase Storage copy of it).
    resultImageUrl: 'https://static.example.com/mock/try-on-result.jpg',
    error: null,
  };

  return c.json(body);
});
