import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeRequest, AnalyzeError, toPublicError } from "./analyze";
import { ModelCallError, retryTiming } from "./gemini";

const TEXT = "We need a modern website for our bakery ASAP. Maybe a blog later.";

const VALID = JSON.stringify({
  candidates: [
    { label: "Website", decision: "project", modality: "required", sentenceId: "S1", quote: "a modern website for our bakery" },
    { label: "Blog", decision: "blog", modality: "tentative", sentenceId: "S2", quote: "a blog maybe later" },
  ],
  vagueTerms: [
    { term: "ASAP", sentenceId: "S1" },
    { term: "cheap", sentenceId: "S1" },
  ],
});


// Retries wait 1–1.5s for real; tests skip the wait.
beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("analyzeRequest", () => {
  it("sends numbered sentences and verifies quotes in code", async () => {
    const call = vi.fn(async () => VALID);
    const result = await analyzeRequest(TEXT, call, "test-model");

    expect(call).toHaveBeenCalledWith(
      "S1: We need a modern website for our bakery ASAP.\nS2: Maybe a blog later.",
    );
    expect(result.sentences).toHaveLength(2);
    expect(result.project.map((p) => p.label)).toEqual(["Website"]);
    expect(result.items.map((i) => [i.label, i.status])).toEqual([
      ["Blog", "Rejected"],
      ['Launch date: "ASAP"', "Unclear"],
    ]);
    expect(result.vagueTerms).toEqual([{ term: "ASAP", sentenceId: "S1" }]);
    expect(result.coverage).toEqual({ num: 1, den: 6 });
    expect(result.meta.model).toBe("test-model");
  });

  it("retries once when the output is invalid", async () => {
    const call = vi.fn().mockResolvedValueOnce("not json").mockResolvedValueOnce(VALID);
    const result = await analyzeRequest(TEXT, call, "m");
    expect(call).toHaveBeenCalledTimes(2);
    expect(result.project).toHaveLength(1);
  });

  it("fails cleanly after two invalid outputs", async () => {
    const call = vi.fn(async () => JSON.stringify({ candidates: [{ label: "x" }], vagueTerms: [] }));
    await expect(analyzeRequest(TEXT, call, "m")).rejects.toMatchObject({ status: 502 });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["quota 429", new ModelCallError("quota", 429)],
    ["busy 503", new ModelCallError("upstream", 503)],
    ["timeout", new ModelCallError("timeout")],
  ])("retries once on %s, then gives up with the error", async (_name, error) => {
    const call = vi.fn(async (): Promise<string> => {
      throw error;
    });
    await expect(analyzeRequest(TEXT, call, "m")).rejects.toBe(error);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["other API error 500", new ModelCallError("upstream", 500)],
    ["bad request 400", new ModelCallError("upstream", 400)],
  ])("does not retry on %s", async (_name, error) => {
    const call = vi.fn(async (): Promise<string> => {
      throw error;
    });
    await expect(analyzeRequest(TEXT, call, "m")).rejects.toBe(error);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("503 then success → the analysis succeeds and reports the retry", async () => {
    const call = vi.fn<(prompt: string) => Promise<string>>()
      .mockRejectedValueOnce(new ModelCallError("upstream", 503))
      .mockResolvedValueOnce(VALID);
    const result = await analyzeRequest(TEXT, call, "m");
    expect(call).toHaveBeenCalledTimes(2);
    expect(retryTiming.sleep).toHaveBeenCalledTimes(1);
    expect(result.project).toHaveLength(1);
    expect(result.meta).toMatchObject({ retries: 1, reviewRetries: 0 });
  });
});

describe("toPublicError", () => {
  it("maps model errors to user-safe messages", () => {
    expect(toPublicError(new ModelCallError("quota", 429))).toMatchObject({
      status: 429,
      message: "Free AI quota reached for this minute. Try again in about a minute.",
    });
    expect(toPublicError(new ModelCallError("timeout"))).toMatchObject({
      status: 504,
      message: "AI took too long, try again",
    });
    expect(toPublicError(new ModelCallError("upstream", 403))).toMatchObject({
      status: 500,
      message: "Server not configured",
    });
    expect(toPublicError(new ModelCallError("upstream", 503))).toMatchObject({
      status: 503,
      message: "AI service is busy, try again shortly",
    });
  });

  it("never exposes unknown error details", () => {
    const err = toPublicError(new Error("secret stack details key=abc"));
    expect(err).toBeInstanceOf(AnalyzeError);
    expect(err.message).toBe("Something went wrong, try again");
  });
});
