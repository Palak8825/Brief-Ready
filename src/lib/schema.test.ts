import { describe, expect, it } from "vitest";
import { DECISIONS, geminiResponseSchema, MODALITIES, modelOutputSchema } from "./schema";

describe("model output schema", () => {
  it("accepts a valid response", () => {
    const parsed = modelOutputSchema.safeParse({
      candidates: [
        {
          label: "Online cake ordering",
          decision: "online_ordering",
          modality: "required",
          sentenceId: "S2",
          quote: "order cakes online for pickup",
        },
      ],
      vagueTerms: [{ term: "modern", sentenceId: "S1" }],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unknown decisions, bad sentence ids and missing fields", () => {
    const base = { label: "X", decision: "online_ordering", modality: "required", sentenceId: "S1", quote: "x" };
    const bad = [
      { ...base, decision: "seo" },
      { ...base, sentenceId: "2" },
      { ...base, quote: "" },
      { label: "X", decision: "online_ordering", modality: "required", sentenceId: "S1" },
    ];
    for (const candidate of bad) {
      expect(modelOutputSchema.safeParse({ candidates: [candidate], vagueTerms: [] }).success).toBe(false);
    }
  });

  it("keeps the Gemini enums in sync with the Zod enums", () => {
    const item = geminiResponseSchema.properties?.candidates?.items;
    expect(item?.properties?.decision?.enum).toEqual([...DECISIONS]);
    expect(item?.properties?.modality?.enum).toEqual([...MODALITIES]);
    expect(item?.properties).not.toHaveProperty("status");
  });
});
