import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeRequest } from "./analyze";
import { ModelCallError, retryTiming } from "./gemini";
import { NOT_REVIEWED_REASON } from "./review";

const REF = new Date(2026, 11, 20);
const TEXT = "Our competitor offers online payments. We need a menu page.";

const EXTRACTION = JSON.stringify({
  candidates: [
    { label: "Online payments", decision: "payment", modality: "required", sentenceId: "S1", quote: "offers online payments" },
    { label: "Menu page", decision: "pages", modality: "required", sentenceId: "S2", quote: "We need a menu page" },
  ],
  vagueTerms: [],
});

const extract = (...responses: string[]) => {
  const fn = vi.fn<(prompt: string) => Promise<string>>();
  for (const r of responses) fn.mockResolvedValueOnce(r);
  return fn;
};
const reviewReturning = (reviews: unknown) =>
  vi.fn<(prompt: string) => Promise<string>>().mockResolvedValue(JSON.stringify({ reviews }));

const statusOf = (r: Awaited<ReturnType<typeof analyzeRequest>>, label: string) =>
  r.items.find((i) => i.label === label);


// Retries wait 1–1.5s for real; tests skip the wait.
beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("AI review (downgrade-only)", () => {
  it("doubtful → Unclear with the AI's reason; supported → unchanged", async () => {
    const review = reviewReturning([
      { id: "I1", verdict: "doubtful", reason: "Mentions a competitor's feature, not a request" },
      { id: "I2", verdict: "supported", reason: "Client asks for a menu page" },
    ]);
    const r = await analyzeRequest(TEXT, extract(EXTRACTION), "m", REF, review);

    expect(statusOf(r, "Online payments")).toMatchObject({
      status: "Unclear",
      reasons: ["stated as required", "AI review: Mentions a competitor's feature, not a request"],
    });
    expect(statusOf(r, "Menu page")).toMatchObject({ status: "Confirmed", reasons: ["stated as required"] });
    expect(r.meta).toMatchObject({ reviewStatus: "done" });
    expect(r.meta.reviewMs).toBeTypeOf("number");
    // Checklist and questions follow the reviewed statuses.
    expect(r.checklist.find((c) => c.decision === "payment")?.state).toBe("Unclear");
  });

  it("sends the numbered sentences and only Confirmed items {id, label, quote, clause}", async () => {
    const review = reviewReturning([]);
    await analyzeRequest("We need a menu page. Maybe a blog later.", extract(JSON.stringify({
      candidates: [
        { label: "Menu page", decision: "pages", modality: "required", sentenceId: "S1", quote: "We need a menu page" },
        { label: "Blog", decision: "blog", modality: "tentative", sentenceId: "S2", quote: "Maybe a blog later" },
      ],
      vagueTerms: [],
    })), "m", REF, review);

    const prompt = review.mock.calls[0][0];
    expect(prompt).toContain("S1: We need a menu page.\nS2: Maybe a blog later.");
    expect(prompt).toContain('"id": "I1"');
    expect(prompt).toContain('"clause": "We need a menu page."');
    expect(prompt).not.toContain("Blog"); // Unclear items are not reviewed
  });

  it("can never raise a status, add items, or touch non-Confirmed items; unknown ids are ignored", async () => {
    const text = "We need a menu page. Maybe a blog later. No online payments.";
    const extraction = JSON.stringify({
      candidates: [
        { label: "Menu page", decision: "pages", modality: "required", sentenceId: "S1", quote: "We need a menu page" },
        { label: "Blog", decision: "blog", modality: "tentative", sentenceId: "S2", quote: "Maybe a blog later" },
        { label: "Online payments", decision: "payment", modality: "excluded", sentenceId: "S3", quote: "No online payments" },
      ],
      vagueTerms: [],
    });
    const review = reviewReturning([
      { id: "I1", verdict: "supported", reason: "ok" },
      { id: "I2", verdict: "supported", reason: "try to upgrade the blog" },
      { id: "I3", verdict: "doubtful", reason: "try to touch an exclusion" },
      { id: "I99", verdict: "doubtful", reason: "unknown id" },
    ]);
    const r = await analyzeRequest(text, extract(extraction), "m", REF, review);

    expect(r.items.map((i) => [i.id, i.status, i.reasons])).toEqual([
      ["I1", "Confirmed", ["stated as required"]],
      ["I2", "Unclear", ['tentative wording: "maybe"']],
      ["I3", "OutOfScope", ["explicit exclusion"]],
    ]);
  });

  it("keeps the AI reason to 12 words", async () => {
    const long = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen";
    const r = await analyzeRequest(TEXT, extract(EXTRACTION), "m", REF, reviewReturning([{ id: "I1", verdict: "doubtful", reason: long }]));
    expect(statusOf(r, "Online payments")?.reasons.at(-1)).toBe(
      "AI review: one two three four five six seven eight nine ten eleven twelve…",
    );
  });

  it.each([
    ["timeout", () => Promise.reject(new ModelCallError("timeout")), 2],
    ["quota", () => Promise.reject(new ModelCallError("quota", 429)), 2],
    ["busy", () => Promise.reject(new ModelCallError("upstream", 503)), 2],
    ["bad request", () => Promise.reject(new ModelCallError("upstream", 400)), 1],
    ["invalid output", () => Promise.resolve("not json"), 1],
    ["wrong shape", () => Promise.resolve(JSON.stringify({ reviews: [{ id: "I1", verdict: "maybe" }] })), 1],
  ])("failure (%s) → every Confirmed item becomes Unclear 'not reviewed' (one retry only if transient)", async (_name, impl, calls) => {
    const review = vi.fn<(prompt: string) => Promise<string>>(impl);
    const r = await analyzeRequest(TEXT, extract(EXTRACTION), "m", REF, review);
    expect(review).toHaveBeenCalledTimes(calls);
    expect(r.meta.reviewStatus).toBe("failed");
    expect(r.items.map((i) => [i.status, i.reasons.at(-1)])).toEqual([
      ["Unclear", NOT_REVIEWED_REASON],
      ["Unclear", NOT_REVIEWED_REASON],
    ]);
  });

  it("review 503 then success → done, with the retry counted", async () => {
    const review = vi.fn<(prompt: string) => Promise<string>>()
      .mockRejectedValueOnce(new ModelCallError("upstream", 503))
      .mockResolvedValueOnce(JSON.stringify({ reviews: [{ id: "I2", verdict: "supported", reason: "asks for it" }] }));
    const r = await analyzeRequest(TEXT, extract(EXTRACTION), "m", REF, review);
    expect(review).toHaveBeenCalledTimes(2);
    expect(r.meta).toMatchObject({ reviewStatus: "done", retries: 0, reviewRetries: 1 });
    expect(statusOf(r, "Menu page")?.status).toBe("Confirmed");
  });

  it("an extraction retry uses the review's slot: no review call, Confirmed → 'not reviewed'", async () => {
    const call = extract("not json", EXTRACTION);
    const review = reviewReturning([]);
    const r = await analyzeRequest(TEXT, call, "m", REF, review);
    expect(call).toHaveBeenCalledTimes(2);
    expect(review).not.toHaveBeenCalled();
    expect(r.meta).toMatchObject({ reviewStatus: "skipped_retry", reviewMs: null });
    expect(r.items.every((i) => i.status === "Unclear" && i.reasons.includes(NOT_REVIEWED_REASON))).toBe(true);
  });

  it("no Confirmed items → no review call", async () => {
    const review = reviewReturning([]);
    const r = await analyzeRequest("Maybe a blog later, if possible.", extract(JSON.stringify({
      candidates: [{ label: "Blog", decision: "blog", modality: "tentative", sentenceId: "S1", quote: "Maybe a blog later" }],
      vagueTerms: [],
    })), "m", REF, review);
    expect(review).not.toHaveBeenCalled();
    expect(r.meta).toMatchObject({ reviewStatus: "skipped_no_items", reviewMs: null });
  });

  it("switched off (REVIEW_ENABLED=false → null): statuses untouched", async () => {
    const r = await analyzeRequest(TEXT, extract(EXTRACTION), "m", REF, null);
    expect(r.meta.reviewStatus).toBe("disabled");
    expect(r.items.map((i) => i.status)).toEqual(["Confirmed", "Confirmed"]);
  });
});
