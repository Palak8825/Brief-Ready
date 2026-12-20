import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callWithRetry, GEMINI_TIMEOUT_MS, isTransient, ModelCallError, retryTiming } from "./gemini";

const busy = () => new ModelCallError("upstream", 503);

beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("isTransient", () => {
  it("503, 429 and timeouts are; 400, 401, 500 and other errors are not", () => {
    expect(isTransient(busy())).toBe(true);
    expect(isTransient(new ModelCallError("quota", 429))).toBe(true);
    expect(isTransient(new ModelCallError("timeout"))).toBe(true);
    expect(isTransient(new ModelCallError("upstream", 400))).toBe(false);
    expect(isTransient(new ModelCallError("upstream", 401))).toBe(false);
    expect(isTransient(new ModelCallError("upstream", 500))).toBe(false);
    expect(isTransient(new Error("x"))).toBe(false);
  });
});

describe("callWithRetry", () => {
  it("503 then success → success, after one backoff of 1–1.5s", async () => {
    const call = vi.fn<(p: string, t?: number) => Promise<string>>().mockRejectedValueOnce(busy()).mockResolvedValueOnce("ok");
    const onRetry = vi.fn();
    await expect(callWithRetry(call, "p", 55_000, onRetry)).resolves.toBe("ok");
    expect(call).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    const delay = vi.mocked(retryTiming.sleep).mock.calls[0][0];
    expect(delay).toBeGreaterThanOrEqual(1000);
    expect(delay).toBeLessThanOrEqual(1500);
  });

  it("503 twice → the busy error", async () => {
    const second = busy();
    const call = vi.fn<(p: string) => Promise<string>>().mockRejectedValueOnce(busy()).mockRejectedValueOnce(second);
    await expect(callWithRetry(call, "p", 55_000)).rejects.toBe(second);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("400 → no retry", async () => {
    const error = new ModelCallError("upstream", 400);
    const call = vi.fn<(p: string) => Promise<string>>().mockRejectedValue(error);
    const onRetry = vi.fn();
    await expect(callWithRetry(call, "p", 55_000, onRetry)).rejects.toBe(error);
    expect(call).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(retryTiming.sleep).not.toHaveBeenCalled();
  });

  it("the retry gets only what is left of the budget as its timeout", async () => {
    const call = vi.fn<(p: string, t?: number) => Promise<string>>().mockRejectedValueOnce(busy()).mockResolvedValueOnce("ok");
    vi.spyOn(retryTiming, "random").mockReturnValue(0);
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(0).mockReturnValueOnce(2_000); // the first attempt failed after 2s
    await callWithRetry(call, "p", GEMINI_TIMEOUT_MS);
    expect(call.mock.calls[0]).toEqual(["p"]); // a full budget: the default 25s timeout
    expect(call.mock.calls[1]).toEqual(["p", GEMINI_TIMEOUT_MS - 2_000 - 1_000]);
  });

  it("skips the retry when it can't fit in the budget (e.g. a review that timed out at 21s of its 25s)", async () => {
    const timeout = new ModelCallError("timeout");
    const call = vi.fn<(p: string, t?: number) => Promise<string>>().mockRejectedValue(timeout);
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(0).mockReturnValueOnce(21_000);
    await expect(callWithRetry(call, "p", GEMINI_TIMEOUT_MS)).rejects.toBe(timeout);
    expect(call).toHaveBeenCalledTimes(1);
    expect(retryTiming.sleep).not.toHaveBeenCalled();
  });
});
