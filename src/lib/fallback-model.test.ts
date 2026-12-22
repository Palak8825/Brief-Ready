import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeRequest } from "./analyze";
import { callWithRetry, fallbackModelFor, GEMINI_TIMEOUT_MS, ModelCallError, modelLabel, retryTiming } from "./gemini";
import { matchReply } from "./reply-match";
import { readScreenshot } from "./screenshot";

// GEMINI_FALLBACK_MODEL: the one transient retry goes to another model. No network.

type Call = (prompt: string, timeoutMs?: number) => Promise<string>;
const busy = () => new ModelCallError("upstream", 503);
const fails = (...errors: Error[]) => {
  const fn = vi.fn<Call>();
  for (const e of errors) fn.mockRejectedValueOnce(e);
  return fn;
};
const answers = (...responses: string[]) => {
  const fn = vi.fn<Call>();
  for (const r of responses) fn.mockResolvedValueOnce(r);
  return fn;
};

const TEXT = "Our competitor offers online payments. We need a menu page.";
const EXTRACTION = JSON.stringify({
  candidates: [
    { label: "Online payments", decision: "payment", modality: "required", sentenceId: "S1", quote: "offers online payments" },
    { label: "Menu page", decision: "pages", modality: "required", sentenceId: "S2", quote: "We need a menu page" },
  ],
  vagueTerms: [],
});
const REVIEW = JSON.stringify({ reviews: [{ id: "I2", verdict: "supported", reason: "asks for it" }] });
const REF = new Date(2026, 11, 20);

// Retries wait 1–1.5s for real; tests skip the wait.
beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("fallbackModelFor", () => {
  it("unset, blank or the primary itself → no fallback; another id → that id, trimmed", () => {
    expect(fallbackModelFor("a", undefined)).toBeNull();
    expect(fallbackModelFor("a", "")).toBeNull();
    expect(fallbackModelFor("a", "   ")).toBeNull();
    expect(fallbackModelFor("a", "a")).toBeNull();
    expect(fallbackModelFor("a", " a ")).toBeNull();
    expect(fallbackModelFor("a", " b ")).toBe("b");
  });

  it("reads GEMINI_FALLBACK_MODEL by default", () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "b");
    expect(fallbackModelFor("a")).toBe("b");
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "a");
    expect(fallbackModelFor("a")).toBeNull();
    vi.unstubAllEnvs();
  });

  it("modelLabel marks the fallback", () => {
    expect(modelLabel("b", true)).toBe("b (fallback)");
    expect(modelLabel("a", false)).toBe("a");
  });
});

describe("callWithRetry with a fallback", () => {
  it.each([
    ["busy 503", busy()],
    ["quota 429", new ModelCallError("quota", 429)],
    ["timeout", new ModelCallError("timeout")],
  ])("%s → the one retry goes to the fallback, not the primary", async (_name, error) => {
    const primary = fails(error);
    const fallback = answers("from fallback");
    const onRetry = vi.fn();
    await expect(callWithRetry(primary, "p", 55_000, onRetry, fallback)).resolves.toBe("from fallback");
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each([
    ["bad request 400", new ModelCallError("upstream", 400)],
    ["auth 401", new ModelCallError("upstream", 401)],
    ["server 500", new ModelCallError("upstream", 500)],
    ["other error", new Error("x")],
  ])("%s → no retry, the fallback is never called", async (_name, error) => {
    const primary = fails(error);
    const fallback = answers("unused");
    await expect(callWithRetry(primary, "p", 55_000, undefined, fallback)).rejects.toBe(error);
    expect(fallback).not.toHaveBeenCalled();
    expect(retryTiming.sleep).not.toHaveBeenCalled();
  });

  it("success on the first try → the fallback is never called", async () => {
    const fallback = answers("unused");
    await expect(callWithRetry(answers("ok"), "p", 55_000, undefined, fallback)).resolves.toBe("ok");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("no fallback (null or left out) → the retry stays on the primary, as before", async () => {
    for (const fallback of [null, undefined]) {
      const primary = vi.fn<Call>().mockRejectedValueOnce(busy()).mockResolvedValueOnce("ok");
      const onRetry = vi.fn();
      await expect(callWithRetry(primary, "p", 55_000, onRetry, fallback)).resolves.toBe("ok");
      expect(primary).toHaveBeenCalledTimes(2);
      expect(onRetry).toHaveBeenCalledExactlyOnceWith(false);
    }
  });

  it("the fallback failing too → its error, and no third call", async () => {
    const second = busy();
    const primary = fails(busy());
    const fallback = fails(second);
    await expect(callWithRetry(primary, "p", 55_000, undefined, fallback)).rejects.toBe(second);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("budget: the fallback gets only what is left, with the same backoff", async () => {
    vi.spyOn(retryTiming, "random").mockReturnValue(0);
    vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(2_000);
    const primary = fails(busy());
    const fallback = answers("ok");
    await callWithRetry(primary, "p", GEMINI_TIMEOUT_MS, undefined, fallback);
    expect(primary.mock.calls[0]).toEqual(["p"]);
    expect(fallback.mock.calls[0]).toEqual(["p", GEMINI_TIMEOUT_MS - 2_000 - 1_000]);
    expect(retryTiming.sleep).toHaveBeenCalledExactlyOnceWith(1_000);
  });

  it("budget: a retry that can't fit is skipped, and the fallback is never called", async () => {
    const timeout = new ModelCallError("timeout");
    vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(21_000);
    const fallback = answers("unused");
    await expect(callWithRetry(fails(timeout), "p", GEMINI_TIMEOUT_MS, undefined, fallback)).rejects.toBe(timeout);
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("analyzeRequest with a fallback", () => {
  it("extraction 503 → the fallback answers; meta.model says so; the review stays on the primary", async () => {
    const extract = fails(busy());
    const review = answers(REVIEW);
    const fallback = { model: "fb", call: answers(EXTRACTION), review: answers("unused") };
    const r = await analyzeRequest(TEXT, extract, "m", REF, review, null, fallback);
    expect(fallback.call).toHaveBeenCalledTimes(1);
    expect(fallback.review).not.toHaveBeenCalled();
    expect(r.meta).toMatchObject({ model: "fb (fallback) · review: m", retries: 1, reviewStatus: "done", reviewRetries: 0 });
  });

  it("review 503 → the fallback reviews; the primary answered the extraction", async () => {
    const fallback = { model: "fb", call: answers("unused"), review: answers(REVIEW) };
    const r = await analyzeRequest(TEXT, answers(EXTRACTION), "m", REF, fails(busy()), null, fallback);
    expect(fallback.call).not.toHaveBeenCalled();
    expect(r.meta).toMatchObject({ model: "m · review: fb (fallback)", retries: 0, reviewStatus: "done", reviewRetries: 1 });
    expect(r.items.find((i) => i.label === "Menu page")?.status).toBe("Confirmed");
  });

  it("both fell back → just the fallback", async () => {
    const fallback = { model: "fb", call: answers(EXTRACTION), review: answers(REVIEW) };
    const r = await analyzeRequest(TEXT, fails(busy()), "m", REF, fails(busy()), null, fallback);
    expect(r.meta.model).toBe("fb (fallback)");
  });

  it("no transient error → the primary only, and meta.model is unchanged", async () => {
    const fallback = { model: "fb", call: answers("unused"), review: answers("unused") };
    const r = await analyzeRequest(TEXT, answers(EXTRACTION), "m", REF, answers(REVIEW), null, fallback);
    expect(fallback.call).not.toHaveBeenCalled();
    expect(fallback.review).not.toHaveBeenCalled();
    expect(r.meta.model).toBe("m");
  });

  it("a 400 from the extraction is not retried on the fallback", async () => {
    const fallback = { model: "fb", call: answers(EXTRACTION), review: null };
    await expect(analyzeRequest(TEXT, fails(new ModelCallError("upstream", 400)), "m", REF, null, null, fallback)).rejects.toMatchObject({ kind: "upstream" });
    expect(fallback.call).not.toHaveBeenCalled();
  });

  it("the fallback's invalid output, then a valid primary answer → meta.model is the primary", async () => {
    const extract = vi.fn<Call>().mockRejectedValueOnce(busy()).mockResolvedValueOnce(EXTRACTION);
    const fallback = { model: "fb", call: answers("not json"), review: null };
    const r = await analyzeRequest(TEXT, extract, "m", REF, null, null, fallback);
    expect(extract).toHaveBeenCalledTimes(2);
    expect(r.meta).toMatchObject({ model: "m", retries: 1 });
  });

  it("the review failing on the fallback too → 'failed', and only the extraction's model is named", async () => {
    const fallback = { model: "fb", call: answers("unused"), review: fails(busy()) };
    const r = await analyzeRequest(TEXT, answers(EXTRACTION), "m", REF, fails(busy()), null, fallback);
    expect(r.meta).toMatchObject({ model: "m", reviewStatus: "failed" });
  });

  it("no fallback → exactly as before", async () => {
    const extract = vi.fn<Call>().mockRejectedValueOnce(busy()).mockResolvedValueOnce(EXTRACTION);
    const r = await analyzeRequest(TEXT, extract, "m", REF);
    expect(extract).toHaveBeenCalledTimes(2);
    expect(r.meta).toMatchObject({ model: "m", retries: 1 });
  });
});

describe("matchReply with a fallback", () => {
  const QUESTIONS = [{ id: "Q1", decision: "launch_date" as const, text: "When?", state: "Unclear" as const, evidence: [] }];

  it("503 → the fallback answers and meta.model says so", async () => {
    const fallback = { model: "fb", call: answers(JSON.stringify({ matches: [] })) };
    const r = await matchReply("15 January works.", QUESTIONS, fails(busy()), "m", 1, REF, fallback);
    expect(fallback.call).toHaveBeenCalledTimes(1);
    expect(r.meta).toMatchObject({ model: "fb (fallback)", retries: 1 });
  });

  it("a 400 is not retried; with no transient error meta.model is the primary", async () => {
    const fallback = { model: "fb", call: answers(JSON.stringify({ matches: [] })) };
    await expect(matchReply("15 January works.", QUESTIONS, fails(new ModelCallError("upstream", 400)), "m", 1, REF, fallback)).rejects.toBeInstanceOf(ModelCallError);
    expect(fallback.call).not.toHaveBeenCalled();
    const r = await matchReply("15 January works.", QUESTIONS, answers(JSON.stringify({ matches: [] })), "m", 1, REF, fallback);
    expect(r.meta.model).toBe("m");
  });
});

describe("readScreenshot with a fallback", () => {
  const CHAT = JSON.stringify({ status: "chat", messages: [{ sender: "Priya", side: "left", text: "Hi" }] });

  it("503 → the fallback image call reads it", async () => {
    const fallback = answers(CHAT);
    const primary = fails(busy());
    expect((await readScreenshot(primary, fallback)).text).toBe("Priya: Hi");
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("a 400 is not retried on the fallback", async () => {
    const fallback = answers(CHAT);
    await expect(readScreenshot(fails(new ModelCallError("upstream", 400)), fallback)).rejects.toBeInstanceOf(ModelCallError);
    expect(fallback).not.toHaveBeenCalled();
  });
});
