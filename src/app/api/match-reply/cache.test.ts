import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = { match: 0 };
vi.mock("@/lib/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini")>();
  return {
    ...actual,
    createGeminiCall: () => async () => {
      calls.match++;
      return JSON.stringify({ matches: [] });
    },
  };
});

const { POST } = await import("./route");

const QUESTION = { id: "Q1", decision: "launch_date", text: "When?", state: "Unclear", evidence: [{ sentenceId: "S1", quote: "ASAP", status: "Unclear" }] };
const post = (reply: string, questions: unknown[] = [QUESTION]) =>
  POST(new Request("http://localhost/api/match-reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reply, questions }) }));

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  calls.match = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/match-reply result cache", () => {
  it("same reply and brief state → one model call, the repeat says cached", async () => {
    const first = await (await post("15 January works for us.")).json();
    const second = await (await post("15 January works for us.")).json();
    expect(calls.match).toBe(1);
    expect(first.meta.cached).toBeUndefined();
    expect(second.meta.cached).toBe(true);
  });

  it("the same reply against a changed brief state is a new call", async () => {
    await post("We open on 2 February.");
    await post("We open on 2 February.", [{ ...QUESTION, evidence: [] }]);
    expect(calls.match).toBe(2);
  });
});
