import { createHash } from "node:crypto";

/** Server-only. In-memory, per server instance: it saves model calls for repeated identical requests. */

export const CACHE_MAX_ENTRIES = 100;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** sha256 of the parts, in the order given. */
export function cacheKey(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Least-recently-used, with a time limit. Failures are never stored. */
export class ResultCache<T> {
  private readonly entries = new Map<string, { value: T; at: number }>();
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(
    private readonly maxEntries = CACHE_MAX_ENTRIES,
    private readonly ttlMs = CACHE_TTL_MS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (this.now() - entry.at > this.ttlMs) return undefined;
    this.entries.set(key, entry); // most recently used goes last
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, at: this.now() });
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value as string);
    }
  }

  /**
   * The stored value, or `compute` run once. An identical request already in
   * flight shares that one call. `keep` decides whether a result is stored.
   */
  async getOrCompute(key: string, compute: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<{ value: T; cached: boolean }> {
    const hit = this.get(key);
    if (hit !== undefined) return { value: hit, cached: true };
    const running = this.inFlight.get(key);
    if (running) return { value: await running, cached: true };

    const promise = compute();
    this.inFlight.set(key, promise);
    try {
      const value = await promise;
      if (keep(value)) this.set(key, value);
      return { value, cached: false };
    } finally {
      this.inFlight.delete(key);
    }
  }
}
