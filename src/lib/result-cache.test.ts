import { describe, expect, it, vi } from "vitest";
import { CACHE_MAX_ENTRIES, CACHE_TTL_MS, cacheKey, ResultCache } from "./result-cache";

const key = (text: string, promptVersion = "v1") => cacheKey({ kind: "analyze", text, model: "m", promptVersion });

describe("ResultCache", () => {
  it("same input → one model call; the second answer is marked cached", async () => {
    const cache = new ResultCache<string>();
    const compute = vi.fn(async () => "result");
    expect(await cache.getOrCompute(key("bakery"), compute)).toEqual({ value: "result", cached: false });
    expect(await cache.getOrCompute(key("bakery"), compute)).toEqual({ value: "result", cached: true });
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("a changed PROMPT_VERSION or input is a new key → a new call", async () => {
    const cache = new ResultCache<string>();
    const compute = vi.fn(async () => "result");
    await cache.getOrCompute(key("bakery", "v1"), compute);
    await cache.getOrCompute(key("bakery", "v2"), compute);
    await cache.getOrCompute(key("bakery!", "v2"), compute);
    expect(compute).toHaveBeenCalledTimes(3);
    expect(key("bakery", "v1")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("identical requests in flight share one call", async () => {
    const cache = new ResultCache<string>();
    let finish!: (v: string) => void;
    const compute = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const a = cache.getOrCompute(key("x"), compute);
    const b = cache.getOrCompute(key("x"), compute);
    finish("done");
    expect(await Promise.all([a, b])).toEqual([
      { value: "done", cached: false },
      { value: "done", cached: true },
    ]);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("never stores failures, or results `keep` rejects", async () => {
    const cache = new ResultCache<string>();
    await expect(cache.getOrCompute(key("x"), async () => Promise.reject(new Error("503")))).rejects.toThrow("503");
    await cache.getOrCompute(key("y"), async () => "not reviewed", () => false);
    expect(cache.size).toBe(0);
  });

  it("expires entries after 24h", async () => {
    let now = 0;
    const cache = new ResultCache<string>(CACHE_MAX_ENTRIES, CACHE_TTL_MS, () => now);
    const compute = vi.fn(async () => "r");
    await cache.getOrCompute(key("x"), compute);
    now = CACHE_TTL_MS;
    expect((await cache.getOrCompute(key("x"), compute)).cached).toBe(true);
    now = CACHE_TTL_MS + 1;
    expect((await cache.getOrCompute(key("x"), compute)).cached).toBe(false);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("keeps at most ~100 entries, dropping the least recently used", () => {
    const cache = new ResultCache<number>();
    expect(CACHE_MAX_ENTRIES).toBe(100);
    for (let i = 0; i < 100; i++) cache.set(`k${i}`, i);
    cache.get("k0"); // used: k1 is now the oldest
    cache.set("k100", 100);
    expect(cache.size).toBe(100);
    expect(cache.get("k0")).toBe(0);
    expect(cache.get("k1")).toBeUndefined();
  });
});
