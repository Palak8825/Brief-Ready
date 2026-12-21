import { describe, expect, it, vi } from "vitest";

// PROMPT_VERSION has moved on since the fixture was generated.
vi.mock("./prompt-version", () => ({ PROMPT_VERSION: "next-version" }));

describe("a stale example fixture", () => {
  it("falls back to the live call", async () => {
    const { analyzeText } = await import("./api-client");
    const { EXAMPLE_REQUEST } = await import("./example");
    const fixture = (await import("./example-fixture.json")).default;
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(fixture.analysis));
    await analyzeText(EXAMPLE_REQUEST, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("/api/analyze");
  });
});
