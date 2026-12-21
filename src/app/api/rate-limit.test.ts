import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS, rateLimiter, type RateLimitedRoute } from "@/lib/rate-limit";

// Counts every Gemini client the text routes create: a limited request must create none.
const created = { text: 0 };
vi.mock("@/lib/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini")>();
  return {
    ...actual,
    createGeminiCall: () => {
      created.text++;
      return async () => {
        throw new actual.ModelCallError("upstream", 400);
      };
    },
  };
});

const { POST: analyze } = await import("./analyze/route");
const { POST: matchReply } = await import("./match-reply/route");
const screenshot = await import("./read-screenshot/route");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const QUESTION = { id: "Q1", decision: "launch_date", text: "When?", state: "Unclear", evidence: [{ sentenceId: "S1", quote: "ASAP", status: "Unclear" }] };

/** One valid request to `route` from `ip`. */
function send(route: RateLimitedRoute, ip = "203.0.113.7"): Promise<Response> {
  const headers = { "x-forwarded-for": `${ip}, 10.0.0.1` };
  if (route === "read-screenshot") {
    const body = new FormData();
    body.append("image", new File([PNG], "chat.png", { type: "image/png" }));
    return screenshot.POST(new Request("http://localhost/api/read-screenshot", { method: "POST", headers, body }));
  }
  const json = route === "analyze" ? { text: "We need a website for our bakery, with a menu page." } : { reply: "15 January works for us.", questions: [QUESTION] };
  const request = new Request(`http://localhost/api/${route}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(json) });
  return route === "analyze" ? analyze(request) : matchReply(request);
}

/** Uses up `route`'s limit: no key, so each allowed request stops at "Server not configured" (500). */
async function exhaust(route: RateLimitedRoute, ip?: string) {
  vi.stubEnv("GEMINI_API_KEY", "");
  for (let i = 0; i < RATE_LIMITS[route]; i++) expect((await send(route, ip)).status).toBe(500);
  vi.stubEnv("GEMINI_API_KEY", "test-key");
}

beforeEach(() => {
  rateLimiter.reset();
  created.text = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("per-IP rate limit on the AI routes", () => {
  it.each(["analyze", "match-reply", "read-screenshot"] as const)("%s: over the limit → 429 rate_limited with Retry-After, and no Gemini call", async (route) => {
    await exhaust(route);
    const imageCreate = vi.spyOn(screenshot.imageCall, "create");
    const res = await send(route);
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({ error: "rate_limited", retryAfterSec: expect.any(Number) });
    expect(body.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(body.retryAfterSec).toBeLessThanOrEqual(600);
    expect(res.headers.get("Retry-After")).toBe(String(body.retryAfterSec));
    expect(created.text).toBe(0);
    expect(imageCreate).not.toHaveBeenCalled();
  });

  it("under the limit the request goes through to the route as before", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    // The mocked model fails with a 400: the route's own error, not the limit.
    expect((await send("analyze")).status).toBe(502);
    expect(created.text).toBeGreaterThan(0);
  });

  it("routes are counted separately", async () => {
    await exhaust("read-screenshot");
    expect((await send("read-screenshot")).status).toBe(429);
    vi.stubEnv("GEMINI_API_KEY", "");
    expect((await send("analyze")).status).toBe(500);
    expect((await send("match-reply")).status).toBe(500);
  });

  it("each IP (first x-forwarded-for hop) has its own window", async () => {
    await exhaust("read-screenshot", "198.51.100.1");
    expect((await send("read-screenshot", "198.51.100.1")).status).toBe(429);
    vi.stubEnv("GEMINI_API_KEY", "");
    expect((await send("read-screenshot", "198.51.100.2")).status).toBe(500);
  });

  it("the window slides: after 10 minutes the route is open again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-21T10:00:00Z"));
      await exhaust("read-screenshot");
      expect((await send("read-screenshot")).status).toBe(429);
      vi.setSystemTime(new Date("2026-12-21T10:10:00Z"));
      vi.stubEnv("GEMINI_API_KEY", "");
      expect((await send("read-screenshot")).status).toBe(500);
    } finally {
      vi.useRealTimers();
    }
  });
});
