import type { TryOnResult } from '@slip/shared';
import type { TaskState } from './youcam.js';
import { getTaskState, waitForTask } from './youcam.js';

/**
 * The seam between "how a task finishes" and "what we do when it does".
 *
 * The docs prefer webhooks and warn that a task left unpolled can expire,
 * return `InvalidTaskId`, and still consume credits — so polling is a liability
 * we are choosing temporarily, not an architecture.
 *
 * Every caller goes through `TaskResolver`. Today `PollingTaskResolver` backs
 * it; when `/webhooks/youcam` is wired to a real secret, `WebhookTaskResolver`
 * replaces it in `resolver()` and no route, service, or client changes.
 */

export interface TaskRecord {
  taskId: string;
  userId: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  result: TryOnResult | null;
  error: { code: string; message: string; userMessage: string; retryable: boolean } | null;
  createdAt: number;
}

export interface TaskResolver {
  /** How this resolver learns a task finished. Surfaced on /health. */
  readonly mode: 'polling' | 'webhook';
  /** Block until the task reaches a terminal state. */
  await(taskId: string): Promise<TaskState>;
}

/**
 * Interim resolver: poll with capped backoff.
 *
 * Correct but wasteful — it burns the per-IP rate limit that every user shares.
 */
export class PollingTaskResolver implements TaskResolver {
  readonly mode = 'polling' as const;

  await(taskId: string): Promise<TaskState> {
    return waitForTask(taskId);
  }
}

/**
 * Target resolver: wait for `/webhooks/youcam` to deliver the completion.
 *
 * Registered but not yet active — `resolver()` returns the polling one until a
 * webhook secret is configured, because a resolver that waits for a delivery
 * that can never arrive would hang every try-on.
 *
 * Deliberately still falls back to a single status read on timeout: webhook
 * delivery can fail, and one read is far cheaper than a poll loop.
 */
export class WebhookTaskResolver implements TaskResolver {
  readonly mode = 'webhook' as const;

  private readonly waiters = new Map<string, (state: TaskState) => void>();

  constructor(private readonly timeoutMs = 120_000) {}

  await(taskId: string): Promise<TaskState> {
    return new Promise<TaskState>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(taskId);
        // Delivery missed or delayed — one read beats a poll loop.
        void getTaskState(taskId).then(resolve);
      }, this.timeoutMs);

      this.waiters.set(taskId, (state) => {
        clearTimeout(timer);
        this.waiters.delete(taskId);
        resolve(state);
      });
    });
  }

  /** Called by the webhook route when a completion arrives. */
  deliver(state: TaskState): boolean {
    const waiter = this.waiters.get(state.taskId);
    if (!waiter) return false;
    waiter(state);
    return true;
  }
}

export const webhookResolver = new WebhookTaskResolver();
const pollingResolver = new PollingTaskResolver();

/**
 * The active resolver.
 *
 * Flip to `webhookResolver` once a webhook endpoint is registered in the
 * PerfectCorp console and `YOUCAM_WEBHOOK_SECRET` is set. Until then, waiting
 * on a delivery that will never come would hang every try-on.
 */
export function resolver(): TaskResolver {
  return pollingResolver;
}

// ---------------------------------------------------------------------------
// In-memory task registry
// ---------------------------------------------------------------------------

/**
 * Tracks in-flight tasks so `GET /vto/:taskId` can answer without re-querying
 * the vendor, and so a webhook delivery has somewhere to land.
 *
 * In-memory, and therefore lost on restart and not shared across instances.
 * Acceptable for a task whose own vendor-side lifetime is 24 hours and whose
 * result we persist immediately; the fix for multi-instance is the same Redis
 * that the rate limiter would want.
 */
const tasks = new Map<string, TaskRecord>();

/** Vendor keeps tasks 24h; no point holding records longer. */
const TASK_RECORD_TTL_MS = 24 * 60 * 60 * 1000;

export function putTask(record: TaskRecord): void {
  tasks.set(record.taskId, record);
  pruneExpired();
}

export function getTask(taskId: string): TaskRecord | null {
  return tasks.get(taskId) ?? null;
}

export function updateTask(taskId: string, patch: Partial<TaskRecord>): TaskRecord | null {
  const existing = tasks.get(taskId);
  if (!existing) return null;
  const updated = { ...existing, ...patch };
  tasks.set(taskId, updated);
  return updated;
}

function pruneExpired(): void {
  const cutoff = Date.now() - TASK_RECORD_TTL_MS;
  for (const [id, record] of tasks) {
    if (record.createdAt < cutoff) tasks.delete(id);
  }
}
