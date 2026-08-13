import { Hono } from 'hono';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env, hasWebhookSecret } from '../env.js';
import { badRequest, errorResponse } from '../lib/errors.js';
import { getTaskState } from '../services/youcam.js';
import { updateTask, webhookResolver } from '../services/tasks.js';
import { persistTryOnResult } from '../services/storage.js';

/**
 * YouCam task-completion webhook.
 *
 * Signed with the Standard Webhooks scheme:
 *
 *   webhook-id         unique per delivery, stable across retries
 *   webhook-timestamp  unix seconds
 *   webhook-signature  "v1,<base64 hmac>" (may list several, space-separated,
 *                      during secret rotation — any one matching is valid)
 *
 * The signed payload is `{id}.{timestamp}.{raw body}`, HMAC-SHA256 with the
 * secret base64-decoded after stripping its `whsec_` prefix.
 *
 * Two details this route gets right that are easy to get wrong:
 *
 *   1. It signs the **raw** body. Parsing to JSON and re-serialising changes
 *      whitespace and key order, and the signature stops matching. `c.req.text()`
 *      is read first, and parsing happens only after verification.
 *   2. Comparison is timing-safe. A fast-exit string compare on a signature is
 *      a textbook side channel.
 */
export const webhooksRoute = new Hono();

/** Reject deliveries older than this, to bound replay. */
const TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

interface WebhookPayload {
  created_at?: number;
  data?: {
    task_id?: string;
    task_status?: 'success' | 'error';
  };
}

/** Decode a `whsec_`-prefixed base64 secret to raw bytes. */
function decodeSecret(secret: string): Buffer {
  const withoutPrefix = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  return Buffer.from(withoutPrefix, 'base64');
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  // timingSafeEqual throws on length mismatch, which itself leaks length —
  // compare lengths first and still run the digest to keep timing flat.
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Verify a Standard Webhooks signature.
 *
 * @returns null when valid, or a reason string when not.
 */
export function verifySignature(
  rawBody: string,
  headers: { id: string | undefined; timestamp: string | undefined; signature: string | undefined },
  secret: string,
): string | null {
  const { id, timestamp, signature } = headers;

  if (!id || !timestamp || !signature) {
    return 'Missing webhook-id, webhook-timestamp, or webhook-signature header';
  }

  const sentAt = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(sentAt)) return 'Malformed webhook-timestamp';

  const skew = Math.abs(Math.floor(Date.now() / 1000) - sentAt);
  if (skew > TIMESTAMP_TOLERANCE_SECONDS) {
    return `Timestamp outside tolerance (${skew}s)`;
  }

  const expected = createHmac('sha256', decodeSecret(secret))
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');

  // The header may carry several space-separated versioned signatures during
  // rotation. Any one matching is a pass.
  const candidates = signature
    .split(' ')
    .filter((part) => part.startsWith('v1,'))
    .map((part) => part.slice('v1,'.length));

  if (candidates.length === 0) return 'No v1 signature present';

  return candidates.some((candidate) => constantTimeEquals(candidate, expected))
    ? null
    : 'Signature mismatch';
}

/** POST /webhooks/youcam */
webhooksRoute.post('/youcam', async (c) => {
  if (!hasWebhookSecret) {
    // Accepting unverified completions would let anyone mark any task done.
    return errorResponse(
      c,
      503,
      'webhook_not_configured',
      'YOUCAM_WEBHOOK_SECRET is not set; refusing to accept unverified webhooks.',
    );
  }

  // Read raw FIRST — re-serialising a parsed body breaks the signature.
  const rawBody = await c.req.text();

  const failure = verifySignature(
    rawBody,
    {
      id: c.req.header('webhook-id'),
      timestamp: c.req.header('webhook-timestamp'),
      signature: c.req.header('webhook-signature'),
    },
    env.YOUCAM_WEBHOOK_SECRET!,
  );

  if (failure) {
    console.warn('[webhook] rejected:', failure);
    return errorResponse(c, 401, 'invalid_signature', failure);
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(rawBody) as WebhookPayload;
  } catch {
    return badRequest(c, 'invalid_payload', 'Webhook body was not valid JSON');
  }

  const taskId = payload.data?.task_id;
  if (!taskId) {
    return badRequest(c, 'invalid_payload', 'Webhook payload had no data.task_id');
  }

  // The payload carries only success/error, not the result URL — fetch the
  // full state to get it, then persist immediately against the 2h expiry.
  //
  // Everything past this point is best-effort. The signature has already been
  // verified, so the delivery itself is sound; a downstream failure here is our
  // problem, not the sender's, and answering non-2xx would only earn a
  // redelivery that fails the same way.
  try {
    const state = await getTaskState(taskId);
    const record = updateTask(taskId, { status: state.status });

    if (state.status === 'succeeded' && state.resultUrl && record) {
      try {
        const result = await persistTryOnResult(state.resultUrl, record.userId);
        updateTask(taskId, { status: 'succeeded', result });
      } catch (e) {
        console.error('[webhook] failed to persist result:', e);
      }
    } else if (state.status === 'failed' && state.error) {
      updateTask(taskId, { status: 'failed', error: state.error.toJSON() });
    }

    // Wake anything blocked on this task. Unknown ids are normal — the waiter
    // may have timed out, or this instance may not be the one that started it.
    webhookResolver.deliver(state);
  } catch (e) {
    console.error(`[webhook] verified delivery for ${taskId} could not be processed:`, e);
  }

  // Always 200 on a verified delivery; a non-2xx invites redelivery of work
  // that already succeeded.
  return c.json({ received: true });
});
