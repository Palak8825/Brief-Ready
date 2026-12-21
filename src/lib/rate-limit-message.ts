/** Client-safe: the rate-limit error code the API returns, and the message the error banner shows for it. */

export const RATE_LIMITED = "rate_limited";

/** The body of a 429 from the rate limit (not from the AI quota). */
export interface RateLimitedResponse {
  error: typeof RATE_LIMITED;
  retryAfterSec: number;
}

/** "Too many requests from this network. Try again in N minutes." (whole minutes, at least 1). */
export function rateLimitMessage(retryAfterSec: number | undefined): string {
  const seconds = typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec) ? retryAfterSec : 60;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many requests from this network. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** The message for a failed API call: the rate-limit wording, the server's error, or a generic one. */
export function apiErrorMessage(data: unknown, status: number): string {
  const body = typeof data === "object" && data !== null ? (data as { error?: unknown; retryAfterSec?: unknown }) : null;
  if (body?.error === RATE_LIMITED) return rateLimitMessage(typeof body.retryAfterSec === "number" ? body.retryAfterSec : undefined);
  return typeof body?.error === "string" ? body.error : `Request failed (${status}), try again`;
}
