import { Type, type Schema } from "@google/genai";
import { z } from "zod";

/**
 * Shape of the model's output. The model only proposes candidates with quotes;
 * it never assigns a status ("AI proposes, code decides").
 */

export const SLOTS = [
  "feature",
  "pages",
  "visual_style",
  "timeline",
  "payments",
  "delivery",
  "content",
  "hosting",
  "other",
] as const;

export const MODALITIES = [
  "required",
  "preferred",
  "tentative",
  "excluded",
  "weak_negative",
  "conditional",
] as const;

export const candidateSchema = z.object({
  label: z.string().trim().min(1),
  slot: z.enum(SLOTS),
  modality: z.enum(MODALITIES),
  sentenceId: z.string().regex(/^S\d+$/),
  quote: z.string().min(1),
});

export const vagueTermSchema = z.object({
  term: z.string().trim().min(1),
  sentenceId: z.string().regex(/^S\d+$/),
});

export const modelOutputSchema = z.object({
  candidates: z.array(candidateSchema),
  vagueTerms: z.array(vagueTermSchema),
});

export type Slot = (typeof SLOTS)[number];
export type Modality = (typeof MODALITIES)[number];
export type Candidate = z.infer<typeof candidateSchema>;
export type VagueTerm = z.infer<typeof vagueTermSchema>;
export type ModelOutput = z.infer<typeof modelOutputSchema>;

/** Gemini `responseSchema` mirroring `modelOutputSchema`. Keep the two in sync. */
export const geminiResponseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    candidates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING, description: "Short requirement name" },
          slot: { type: Type.STRING, format: "enum", enum: [...SLOTS] },
          modality: { type: Type.STRING, format: "enum", enum: [...MODALITIES] },
          sentenceId: { type: Type.STRING, description: "Sentence id, e.g. S2" },
          quote: {
            type: Type.STRING,
            description: "Exact substring copied from that sentence",
          },
        },
        required: ["label", "slot", "modality", "sentenceId", "quote"],
        propertyOrdering: ["label", "slot", "modality", "sentenceId", "quote"],
      },
    },
    vagueTerms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING },
          sentenceId: { type: Type.STRING },
        },
        required: ["term", "sentenceId"],
        propertyOrdering: ["term", "sentenceId"],
      },
    },
  },
  required: ["candidates", "vagueTerms"],
  propertyOrdering: ["candidates", "vagueTerms"],
};
