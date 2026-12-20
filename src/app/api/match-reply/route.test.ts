import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/match-reply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const QUESTION = { id: "Q1", decision: "launch_date", text: "When?", state: "Unclear", evidence: [{ sentenceId: "S1", quote: "ASAP", status: "Unclear" }] };

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/match-reply", () => {
  it("rejects non-JSON bodies", async () => {
    const res = await POST(post("{nope"));
    expect(res.status).toBe(400);
  });

  it("rejects an empty or too long reply, like /api/analyze", async () => {
    for (const reply of ["", "   ", "x".repeat(4001)]) {
      const res = await POST(post({ reply, questions: [QUESTION] }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/reply|4000/i);
    }
  });

  it("rejects a request with no open questions or malformed ones", async () => {
    expect((await POST(post({ reply: "15 January.", questions: [] }))).status).toBe(400);
    expect((await POST(post({ reply: "15 January.", questions: [{ ...QUESTION, decision: "project" }] }))).status).toBe(400);
  });

  it("returns 500 'Server not configured' when the key is missing, without calling the model", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await POST(post({ reply: "15 January works.", questions: [QUESTION] }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Server not configured" });
  });
});
