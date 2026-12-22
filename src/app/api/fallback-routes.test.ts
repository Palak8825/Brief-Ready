import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GEMINI_FALLBACK_MODEL wiring in the three routes. The model calls are fakes keyed by model id: no network.

/** Every call made: which model, and whether it carried a spec (review / match) or was the plain extraction. */
const log: { model: string; spec: boolean }[] = [];
/** Per model: what its calls do. A model with no entry answers its kind's empty result. */
const behaviour = new Map<string, () => Promise<string> | string>();

const EXTRACTION = JSON.stringify({
  candidates: [{ label: "Menu page", decision: "pages", modality: "required", sentenceId: "S1", quote: "We need a menu page" }],
  vagueTerms: [],
});

vi.mock("@/lib/gemini", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gemini")>();
  return {
    ...actual,
    createGeminiCall: (_key: string, model: string, spec?: { systemInstruction: string }) => async () => {
      log.push({ model, spec: Boolean(spec) });
      const custom = behaviour.get(`${model}:${spec ? "spec" : "extract"}`);
      if (custom) return custom();
      if (!spec) return EXTRACTION;
      // A review or match call: an empty, valid answer for either.
      return JSON.stringify({ reviews: [], matches: [] });
    },
  };
});

const { ModelCallError, retryTiming } = await import("@/lib/gemini");
const { rateLimiter } = await import("@/lib/rate-limit");
const analyze = await import("./analyze/route");
const match = await import("./match-reply/route");
const screenshot = await import("./read-screenshot/route");

const busy = () => Promise.reject(new ModelCallError("upstream", 503));
const json = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const QUESTION = { id: "Q1", decision: "launch_date", text: "When?", state: "Unclear", evidence: [{ sentenceId: "S1", quote: "ASAP", status: "Unclear" }] };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const imagePost = () => {
  const body = new FormData();
  body.append("image", new File([PNG], "chat.png", { type: "image/png" }));
  return new Request("http://localhost/api/read-screenshot", { method: "POST", body });
};
let n = 0;
/** Each request gets new text, so the routes' result caches never answer. */
const fresh = (text: string) => `${text} (${++n})`;

beforeEach(() => {
  rateLimiter.reset();
  log.length = 0;
  behaviour.clear();
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("GEMINI_MODEL", "primary");
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/analyze with GEMINI_FALLBACK_MODEL", () => {
  it("extraction 503 → retried on the fallback; the footer's meta.model names it", async () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "backup");
    behaviour.set("primary:extract", busy);
    const res = await analyze.POST(json("http://localhost/api/analyze", { text: fresh("We need a menu page for the bakery website.") }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(log.filter((c) => !c.spec).map((c) => c.model)).toEqual(["primary", "backup"]);
    expect(body.meta.model).toBe("backup (fallback) · review: primary");
  });

  it("review 503 → the review's retry goes to the fallback", async () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "backup");
    behaviour.set("primary:spec", busy);
    const body = await (await analyze.POST(json("http://localhost/api/analyze", { text: fresh("We need a menu page for the bakery website.") }))).json();
    expect(log.filter((c) => c.spec).map((c) => c.model)).toEqual(["primary", "backup"]);
    expect(body.meta).toMatchObject({ model: "primary · review: backup (fallback)", reviewStatus: "done" });
  });

  it.each([
    ["unset", undefined],
    ["equal to the primary", "primary"],
  ])("%s → the retry stays on the primary, as before", async (_name, value) => {
    if (value) vi.stubEnv("GEMINI_FALLBACK_MODEL", value);
    let first = true;
    behaviour.set("primary:extract", () => (first ? ((first = false), busy()) : EXTRACTION));
    const body = await (await analyze.POST(json("http://localhost/api/analyze", { text: fresh("We need a menu page for the bakery website.") }))).json();
    expect(log.map((c) => c.model)).toEqual(["primary", "primary", "primary"]);
    expect(body.meta).toMatchObject({ model: "primary", retries: 1 });
  });
});

describe("POST /api/match-reply with GEMINI_FALLBACK_MODEL", () => {
  it("503 → retried on the fallback; meta.model names it", async () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "backup");
    behaviour.set("primary:spec", busy);
    const body = await (await match.POST(json("http://localhost/api/match-reply", { reply: fresh("15 January works."), questions: [QUESTION] }))).json();
    expect(log.map((c) => c.model)).toEqual(["primary", "backup"]);
    expect(body.meta).toMatchObject({ model: "backup (fallback)", retries: 1 });
  });

  it("a 400 → no retry on either model", async () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "backup");
    vi.spyOn(console, "error").mockImplementation(() => {});
    behaviour.set("primary:spec", () => Promise.reject(new ModelCallError("upstream", 400)));
    const res = await match.POST(json("http://localhost/api/match-reply", { reply: fresh("15 January works."), questions: [QUESTION] }));
    expect(res.status).toBe(502);
    expect(log.map((c) => c.model)).toEqual(["primary"]);
  });
});

describe("POST /api/read-screenshot with GEMINI_FALLBACK_MODEL", () => {
  const CHAT = JSON.stringify({ status: "chat", messages: [{ sender: "Priya", text: "Hi" }] });

  it("503 → retried on a fallback image call with the same image", async () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "backup");
    const create = vi.spyOn(screenshot.imageCall, "create").mockImplementation((_key, model) => (model === "primary" ? busy : async () => CHAT));
    const res = await screenshot.POST(imagePost());
    expect(res.status).toBe(200);
    expect((await res.json()).text).toBe("Priya: Hi");
    expect(create.mock.calls.map((c) => c[1])).toEqual(["primary", "backup"]);
    expect(create.mock.calls[1][2]).toEqual(create.mock.calls[0][2]);
  });

  it.each([
    ["unset", undefined],
    ["equal to the primary", "primary"],
  ])("%s → one image call, retried on the primary", async (_name, value) => {
    if (value) vi.stubEnv("GEMINI_FALLBACK_MODEL", value);
    const call = vi.fn<() => Promise<string>>().mockImplementationOnce(busy).mockResolvedValueOnce(CHAT);
    const create = vi.spyOn(screenshot.imageCall, "create").mockReturnValue(call);
    expect((await screenshot.POST(imagePost())).status).toBe(200);
    expect(create.mock.calls.map((c) => c[1])).toEqual(["primary"]);
    expect(call).toHaveBeenCalledTimes(2);
  });
});
