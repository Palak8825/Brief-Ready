import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelCallError, retryTiming } from "@/lib/gemini";
import { rateLimiter } from "@/lib/rate-limit";
import { MAX_SCREENSHOT_BYTES, SCREENSHOT_ERRORS } from "@/lib/screenshot-limits";
import { imageCall, POST } from "./route";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function post(files: File[]): Request {
  const body = new FormData();
  for (const f of files) body.append("image", f);
  return new Request("http://localhost/api/read-screenshot", { method: "POST", body });
}
const png = (bytes: Uint8Array<ArrayBuffer> = PNG, type = "image/png") => new File([bytes], "chat.png", { type });

beforeEach(() => {
  // This file sends close to the per-IP limit; each test starts with an empty window.
  rateLimiter.reset();
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/read-screenshot", () => {
  it("returns the chat text; the image goes to the model inline as PNG", async () => {
    const create = vi.spyOn(imageCall, "create").mockReturnValue(async () => JSON.stringify({ status: "chat", messages: [{ sender: "Priya", text: "Hi" }] }));
    const res = await POST(post([png()]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "Priya: Hi", truncated: false });
    expect(create.mock.calls[0][2]).toEqual({ data: Buffer.from(PNG).toString("base64"), mimeType: "image/png" });
  });

  it("one image only; PNG/JPG only (checked on the bytes too); at most 4 MB", async () => {
    const create = vi.spyOn(imageCall, "create");
    expect([(await POST(post([]))).status, (await POST(post([png(), png()]))).status]).toEqual([400, 400]);
    const gif = await POST(post([new File(["GIF89a"], "a.gif", { type: "image/gif" })]));
    expect([gif.status, (await gif.json()).error]).toEqual([415, SCREENSHOT_ERRORS.wrong_type]);
    // Labelled PNG, but not a PNG.
    expect((await POST(post([png(new TextEncoder().encode("not an image"))]))).status).toBe(415);
    const big = new Uint8Array(MAX_SCREENSHOT_BYTES + 1);
    big.set(PNG);
    const tooBig = await POST(post([png(big)]));
    expect([tooBig.status, (await tooBig.json()).error]).toEqual([413, SCREENSHOT_ERRORS.too_large]);
    expect(create).not.toHaveBeenCalled();
  });

  it("not a chat / unreadable → 422 with a clear message", async () => {
    vi.spyOn(imageCall, "create").mockReturnValue(async () => JSON.stringify({ status: "not_chat", messages: [] }));
    const res = await POST(post([png()]));
    expect([res.status, (await res.json()).error]).toEqual([422, SCREENSHOT_ERRORS.not_chat]);
  });

  it("model errors map to the same user-safe messages as the analysis; no raw provider error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(imageCall, "create").mockReturnValue(async () => {
      throw new ModelCallError("quota", 429);
    });
    const res = await POST(post([png()]));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/quota/i);
  });

  it("500 'Server not configured' without a key, and no model call", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const create = vi.spyOn(imageCall, "create");
    const res = await POST(post([png()]));
    expect([res.status, await res.json()]).toEqual([500, { error: "Server not configured" }]);
    expect(create).not.toHaveBeenCalled();
  });
});
