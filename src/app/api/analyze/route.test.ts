import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/analyze", () => {
  it("rejects non-JSON bodies", async () => {
    const res = await POST(post("not json"));
    expect(res.status).toBe(400);
  });

  it("rejects text that is too short or too long", async () => {
    const short = await POST(post({ text: "too short" }));
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ error: "Text must be at least 20 characters" });

    const long = await POST(post({ text: "a".repeat(4001) }));
    expect(long.status).toBe(400);
    expect(await long.json()).toEqual({ error: "Text must be at most 4000 characters" });
  });

  it("rejects a missing text field", async () => {
    const res = await POST(post({ message: "hello" }));
    expect(res.status).toBe(400);
  });

  it("rejects a \"you\" (Which one is you?) that isn't a short non-empty string", async () => {
    const text = "Neha: We need a store.\nRahul: Pickup or delivery?";
    for (const you of [5, "", "   ", "x".repeat(61)]) {
      expect((await POST(post({ text, you }))).status, String(you)).toBe(400);
    }
  });

  it("returns 500 'Server not configured' when the key is missing", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await POST(post({ text: "We need a website for our bakery." }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Server not configured" });
  });
});
