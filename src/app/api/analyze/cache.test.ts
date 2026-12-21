import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Counts model calls: the route's cache must make the second identical request free.
const calls = { extract: 0, review: 0 };
let reviewFails = false;
vi.mock("@/lib/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini")>();
  return {
    ...actual,
    createGeminiCall: (_key: string, _model: string, spec?: { systemInstruction: string }) => async () => {
      if (spec) {
        calls.review++;
        if (reviewFails) throw new actual.ModelCallError("upstream", 400);
        return JSON.stringify({ reviews: [] });
      }
      calls.extract++;
      return JSON.stringify({
        candidates: [{ label: "Menu page", decision: "pages", modality: "required", sentenceId: "S1", quote: "We need a menu page" }],
        vagueTerms: [],
      });
    },
  };
});

const { POST } = await import("./route");

const post = (text: string) =>
  POST(new Request("http://localhost/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }));

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  calls.extract = 0;
  calls.review = 0;
  reviewFails = false;
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/analyze result cache", () => {
  it("same input → one model call; the repeat says cached and is otherwise the same result", async () => {
    const text = "We need a menu page for the bakery website, please.";
    const first = await (await post(text)).json();
    const second = await (await post(text)).json();
    expect(calls.extract).toBe(1);
    expect(first.meta.cached).toBeUndefined();
    expect(second.meta.cached).toBe(true);
    expect({ ...second, meta: { ...second.meta, cached: undefined } }).toEqual(JSON.parse(JSON.stringify({ ...first, meta: { ...first.meta, cached: undefined } })));
  });

  it("different text → a new call", async () => {
    await post("We need a menu page for the bakery website, thanks.");
    await post("We need a menu page for the bakery website, cheers.");
    expect(calls.extract).toBe(2);
  });

  it("the same chat with another \"Which one is you?\" choice → a new call; the same choice is cached", async () => {
    const text = "Neha: We need a menu page.\nRahul: Pickup or delivery?\nNeha: Both.\nRahul: Noted.";
    const send = (you?: string) =>
      POST(new Request("http://localhost/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, you }) }));
    await send();
    const first = await (await send("Rahul")).json();
    const again = await (await send("Rahul")).json();
    expect(calls.extract).toBe(2);
    expect(first.chat).toEqual({ names: ["Neha", "Rahul"], you: "Rahul", auto: false });
    expect(again.meta.cached).toBe(true);
  });

  it("a result whose AI review failed is not cached", async () => {
    reviewFails = true;
    const text = "We need a menu page for the bakery site, with prices.";
    expect((await (await post(text)).json()).meta.reviewStatus).toBe("failed");
    reviewFails = false;
    expect((await (await post(text)).json()).meta).toMatchObject({ reviewStatus: "done" });
    expect(calls.extract).toBe(2);
  });
});
