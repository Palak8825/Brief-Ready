import { describe, expect, it } from "vitest";
import { geminiResponseSchema, MODALITIES, modelOutputSchema, SLOTS } from "./schema";

describe("model output schema", () => {
  it("accepts a valid response", () => {
    const parsed = modelOutputSchema.safeParse({
      candidates: [
        {
          label: "Online cake ordering",
          slot: "feature",
          modality: "required",
          sentenceId: "S2",
          quote: "order cakes online for pickup",
        },
      ],
      vagueTerms: [{ term: "modern", sentenceId: "S1" }],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unknown slots, bad sentence ids and missing fields", () => {
    const base = { label: "X", slot: "feature", modality: "required", sentenceId: "S1", quote: "x" };
    const bad = [
      { ...base, slot: "seo" },
      { ...base, sentenceId: "2" },
      { ...base, quote: "" },
      { label: "X", slot: "feature", modality: "required", sentenceId: "S1" },
    ];
    for (const candidate of bad) {
      expect(modelOutputSchema.safeParse({ candidates: [candidate], vagueTerms: [] }).success).toBe(false);
    }
  });

  it("keeps the Gemini enums in sync with the Zod enums", () => {
    const item = geminiResponseSchema.properties?.candidates?.items;
    expect(item?.properties?.slot?.enum).toEqual([...SLOTS]);
    expect(item?.properties?.modality?.enum).toEqual([...MODALITIES]);
    expect(item?.properties).not.toHaveProperty("status");
  });
});
