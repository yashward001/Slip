/**
 * Token-bucket limiter for the YouCam API.
 *
 * The documented budget is 250 requests per 300 seconds, enforced per IP *and*
 * per token. Exceeding it returns 429s, and since the limit is per-IP a single
 * misbehaving instance degrades every user sharing that egress address — so
 * this throttles locally rather than discovering the ceiling by hitting it.
 *
 * Two constraints layered together:
 *
 *   - Sustained: the bucket refills at 250/300s, so long-run throughput cannot
 *     exceed the documented budget however bursty the caller is.
 *   - Instantaneous: a minimum gap between requests holds us near the ~5 QPS
 *     the docs suggest targeting, so a burst of 250 does not go out at once
 *     and trip a per-second limit the docs do not spell out.
 *
 * In-process only. Multiple backend instances behind one NAT would each keep
 * their own bucket and could still collectively exceed the per-IP limit — the
 * fix there is a shared counter in Redis, noted rather than built.
 */

export interface RateLimiterOptions {
  capacity: number;
  refillWindowMs: number;
  minIntervalMs: number;
}

export const YOUCAM_RATE_LIMIT: RateLimiterOptions = {
  /** 250 requests... */
  capacity: 250,
  /** ...per 300 seconds. */
  refillWindowMs: 300_000,
  /** ~5 QPS ceiling. */
  minIntervalMs: 200,
};

export class RateLimiter {
  private tokens: number;
  private lastRefillMs: number;
  private lastRequestMs = 0;
  /** Serialises waiters so concurrent callers queue instead of racing. */
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly options: RateLimiterOptions) {
    this.tokens = options.capacity;
    this.lastRefillMs = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefillMs;
    if (elapsed <= 0) return;

    const perMs = this.options.capacity / this.options.refillWindowMs;
    this.tokens = Math.min(this.options.capacity, this.tokens + elapsed * perMs);
    this.lastRefillMs = now;
  }

  /** How long until one token is available and the min interval has elapsed. */
  private delayMs(): number {
    this.refill();

    const perMs = this.options.capacity / this.options.refillWindowMs;
    const tokenWait = this.tokens >= 1 ? 0 : Math.ceil((1 - this.tokens) / perMs);
    const intervalWait = Math.max(0, this.lastRequestMs + this.options.minIntervalMs - Date.now());

    return Math.max(tokenWait, intervalWait);
  }

  /**
   * Wait until a request may be sent, then consume a token.
   *
   * Calls are queued in arrival order, so a slow caller cannot be starved by a
   * fast one.
   */
  async acquire(): Promise<void> {
    const run = this.tail.then(async () => {
      let wait = this.delayMs();
      while (wait > 0) {
        await sleep(wait);
        wait = this.delayMs();
      }
      this.tokens -= 1;
      this.lastRequestMs = Date.now();
    });

    // Keep the chain alive even if a waiter throws.
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Remaining budget, for diagnostics. */
  available(): number {
    this.refill();
    return Math.floor(this.tokens);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
