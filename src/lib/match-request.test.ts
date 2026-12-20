import { describe, expect, it } from "vitest";
import { matchRequestSchema } from "./match-request";

describe("matchRequestSchema", () => {
  it("keeps the settled, dormant and isNew flags (zod would otherwise drop them)", () => {
    const base = { text: "x", state: "Missing", evidence: [] };
    const parsed = matchRequestSchema.parse({
      reply: "Hello there.",
      questions: [
        { id: "D:payment", decision: "payment", ...base, settled: true },
        { id: "D:delivery_area", decision: "delivery_area", ...base, state: "Dormant", dormant: true },
        { id: "NEW", decision: "other", ...base, isNew: true },
      ],
    });
    expect(parsed.questions.map((q) => [q.id, q.settled, q.dormant, q.isNew])).toEqual([
      ["D:payment", true, undefined, undefined],
      ["D:delivery_area", undefined, true, undefined],
      ["NEW", undefined, undefined, true],
    ]);
  });
});
