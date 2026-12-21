import { describe, expect, it, vi } from "vitest";
import { analyzeText } from "./api-client";
import { clientIp, RATE_LIMITS, RATE_WINDOW_MS, rateLimit, SlidingWindowLimiter } from "./rate-limit";
import { apiErrorMessage, rateLimitMessage } from "./rate-limit-message";
import { importScreenshot } from "./screenshot-client";

/** A limiter on a clock the test moves. */
function clocked(windowMs = 1_000, maxKeys = 100) {
  const clock = { t: 0 };
  return { clock, limiter: new SlidingWindowLimiter(windowMs, maxKeys, () => clock.t) };
}

const req = (ip?: string) => new Request("http://localhost/api/analyze", { method: "POST", headers: ip === undefined ? {} : { "x-forwarded-for": ip } });

describe("RATE_LIMITS", () => {
  it("analyze 20, match-reply 30, read-screenshot 10, per 10 minutes", () => {
    expect(RATE_LIMITS).toEqual({ analyze: 20, "match-reply": 30, "read-screenshot": 10 });
    expect(RATE_WINDOW_MS).toBe(600_000);
  });
});

describe("SlidingWindowLimiter", () => {
  it("allows up to the limit, then refuses with the seconds until one more fits", () => {
    const { clock, limiter } = clocked(10_000);
    for (let i = 0; i < 3; i++) {
      clock.t = i * 1_000;
      expect(limiter.hit("k", 3)).toEqual({ ok: true });
    }
    clock.t = 2_500;
    // The first hit (t=0) leaves the window at t=10000: 7.5s → 8s.
    expect(limiter.hit("k", 3)).toEqual({ ok: false, retryAfterSec: 8 });
  });

  it("the window slides: each hit frees its place when it is a full window old", () => {
    const { clock, limiter } = clocked(1_000);
    limiter.hit("k", 2); // t=0
    clock.t = 500;
    limiter.hit("k", 2); // t=500
    clock.t = 999;
    expect(limiter.hit("k", 2).ok).toBe(false);
    clock.t = 1_000; // t=0 has left; t=500 has not
    expect(limiter.hit("k", 2).ok).toBe(true);
    expect(limiter.hit("k", 2).ok).toBe(false);
    clock.t = 1_500; // t=500 has left
    expect(limiter.hit("k", 2).ok).toBe(true);
  });

  it("refused requests don't count, so a client that keeps trying still gets back in", () => {
    const { clock, limiter } = clocked(1_000);
    limiter.hit("k", 1);
    for (clock.t = 100; clock.t < 1_000; clock.t += 100) expect(limiter.hit("k", 1).ok).toBe(false);
    clock.t = 1_000;
    expect(limiter.hit("k", 1).ok).toBe(true);
  });

  it("retryAfterSec is at least 1", () => {
    const { clock, limiter } = clocked(1_000);
    limiter.hit("k", 1);
    clock.t = 999.9;
    expect(limiter.hit("k", 1)).toEqual({ ok: false, retryAfterSec: 1 });
  });

  it("keys are counted separately", () => {
    const { limiter } = clocked();
    expect(limiter.hit("a", 1).ok).toBe(true);
    expect(limiter.hit("a", 1).ok).toBe(false);
    expect(limiter.hit("b", 1).ok).toBe(true);
  });

  it("holds at most maxKeys, dropping the least recently seen", () => {
    const { clock, limiter } = clocked(1_000, 3);
    for (const k of ["a", "b", "c"]) {
      limiter.hit(k, 5);
      clock.t += 1;
    }
    limiter.hit("a", 5); // a is now the most recent; b is the oldest
    limiter.hit("d", 5);
    expect(limiter.size).toBe(3);
    expect(["a", "b", "c", "d"].map((k) => limiter.has(k))).toEqual([true, false, true, true]);
  });

  it("an evicted key starts over with an empty window", () => {
    const { limiter } = clocked(1_000, 1);
    limiter.hit("a", 1);
    expect(limiter.hit("a", 1).ok).toBe(false);
    limiter.hit("b", 1); // evicts a
    expect(limiter.hit("a", 1).ok).toBe(true);
  });

  it("reset empties it", () => {
    const { limiter } = clocked();
    limiter.hit("a", 1);
    limiter.reset();
    expect(limiter.size).toBe(0);
    expect(limiter.hit("a", 1).ok).toBe(true);
  });
});

describe("clientIp", () => {
  it("takes the first hop of x-forwarded-for, trimmed", () => {
    expect(clientIp(req(" 203.0.113.7 , 10.0.0.1, 10.0.0.2"))).toBe("203.0.113.7");
    expect(clientIp(req("2001:db8::1"))).toBe("2001:db8::1");
  });

  it("falls back to \"unknown\" when the header is missing or empty", () => {
    expect(clientIp(req())).toBe("unknown");
    expect(clientIp(req(" , 10.0.0.1"))).toBe("unknown");
  });
});

describe("rateLimit", () => {
  it("null under the limit; over it a 429 { error: \"rate_limited\", retryAfterSec } with Retry-After", async () => {
    const { limiter } = clocked(RATE_WINDOW_MS);
    for (let i = 0; i < RATE_LIMITS["read-screenshot"]; i++) expect(rateLimit(req("1.1.1.1"), "read-screenshot", limiter)).toBeNull();
    const res = rateLimit(req("1.1.1.1"), "read-screenshot", limiter);
    expect(res?.status).toBe(429);
    expect(res?.headers.get("Retry-After")).toBe("600");
    expect(await res?.json()).toEqual({ error: "rate_limited", retryAfterSec: 600 });
  });

  it("counts each route and each IP separately", () => {
    const { limiter } = clocked(RATE_WINDOW_MS);
    for (let i = 0; i < RATE_LIMITS["read-screenshot"]; i++) rateLimit(req("1.1.1.1"), "read-screenshot", limiter);
    expect(rateLimit(req("1.1.1.1"), "read-screenshot", limiter)).not.toBeNull();
    expect(rateLimit(req("1.1.1.1"), "analyze", limiter)).toBeNull();
    expect(rateLimit(req("2.2.2.2"), "read-screenshot", limiter)).toBeNull();
  });
});

describe("the error banner's message", () => {
  it("whole minutes, rounded up, at least 1", () => {
    expect(rateLimitMessage(600)).toBe("Too many requests from this network. Try again in 10 minutes.");
    expect(rateLimitMessage(61)).toBe("Too many requests from this network. Try again in 2 minutes.");
    expect(rateLimitMessage(5)).toBe("Too many requests from this network. Try again in 1 minute.");
    expect(rateLimitMessage(undefined)).toBe("Too many requests from this network. Try again in 1 minute.");
  });

  it("other errors keep the server's message, so the AI-quota \"busy\" wording stays distinct", () => {
    const quota = "Free AI quota reached for this minute. Try again in about a minute.";
    expect(apiErrorMessage({ error: quota }, 429)).toBe(quota);
    expect(apiErrorMessage({ error: "rate_limited", retryAfterSec: 120 }, 429)).toBe("Too many requests from this network. Try again in 2 minutes.");
    expect(apiErrorMessage(null, 502)).toBe("Request failed (502), try again");
  });

  const limited = () => Response.json({ error: "rate_limited", retryAfterSec: 300 }, { status: 429, headers: { "Retry-After": "300" } });

  it("analyze: a rate-limited request throws the rate-limit message", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => limited());
    await expect(analyzeText("We need a website for our new bakery in town.", fetcher)).rejects.toThrow("Too many requests from this network. Try again in 5 minutes.");
  });

  it("screenshot import: a rate-limited upload returns the rate-limit message", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => limited());
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "chat.png", { type: "image/png" });
    expect(await importScreenshot(png, fetcher)).toEqual({ ok: false, error: "Too many requests from this network. Try again in 5 minutes." });
  });
});
