import { RATE_LIMITED, type RateLimitedResponse } from "./rate-limit-message";

/**
 * Server-only. Per-IP sliding-window limits for the three AI routes, held in
 * memory per server instance: a soft guard against one network burning the
 * Gemini quota, not a hard quota (see README, Known limitations).
 * Nothing here is logged: no IP, no request text.
 */

export const RATE_WINDOW_MS = 10 * 60 * 1000;

/** Requests per IP per route within RATE_WINDOW_MS. */
export const RATE_LIMITS = {
  analyze: 20,
  "match-reply": 30,
  "read-screenshot": 10,
} as const;

export type RateLimitedRoute = keyof typeof RATE_LIMITS;

/** Most (route, IP) pairs tracked; the least recently seen are dropped first. */
export const RATE_LIMIT_MAX_KEYS = 5_000;

export type RateCheck = { ok: true } | { ok: false; retryAfterSec: number };

/** Sliding log: the times of the allowed requests in the last window, per key. Refused requests aren't recorded. */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs = RATE_WINDOW_MS,
    private readonly maxKeys = RATE_LIMIT_MAX_KEYS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get size(): number {
    return this.hits.size;
  }

  has(key: string): boolean {
    return this.hits.has(key);
  }

  /** Records one request for `key` if it fits under `limit`; otherwise says how long until one will. */
  hit(key: string, limit: number): RateCheck {
    const at = this.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => at - t < this.windowMs);
    // Re-inserted on every hit, so the map's order is least recently seen first.
    this.hits.delete(key);

    if (recent.length >= limit) {
      this.hits.set(key, recent);
      // One more request fits once the entry `limit` places from the end leaves the window.
      const freeAt = recent[recent.length - limit] + this.windowMs;
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((freeAt - at) / 1000)) };
    }

    recent.push(at);
    this.hits.set(key, recent);
    while (this.hits.size > this.maxKeys) {
      this.hits.delete(this.hits.keys().next().value as string);
    }
    return { ok: true };
  }

  reset(): void {
    this.hits.clear();
  }
}

/** Shared by the three routes (keys are per route). */
export const rateLimiter = new SlidingWindowLimiter();

/** The first hop of x-forwarded-for, or "unknown" (every request without it shares one bucket). */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/**
 * Null when the request may go on; otherwise the 429 to return, before any
 * body parsing, cache lookup or model call.
 */
export function rateLimit(request: Request, route: RateLimitedRoute, limiter: SlidingWindowLimiter = rateLimiter): Response | null {
  const check = limiter.hit(`${route} ${clientIp(request)}`, RATE_LIMITS[route]);
  if (check.ok) return null;
  return Response.json(
    { error: RATE_LIMITED, retryAfterSec: check.retryAfterSec } satisfies RateLimitedResponse,
    { status: 429, headers: { "Retry-After": String(check.retryAfterSec) } },
  );
}
