import { Type, type Schema } from "@google/genai";
import { z } from "zod";

/**
 * Shape of the model's output. The model only proposes candidates with quotes;
 * it never assigns a status ("AI proposes, code decides").
 */

/** Website decisions. "project" is the whole-project statement, never a checklist row. */
export const DECISIONS = [
  "project",
  "online_ordering",
  "order_handling",
  "payment",
  "fulfilment",
  "delivery_area",
  "pages",
  "visual_style",
  "launch_date",
  "content_owner",
  "domain_hosting",
  "done_criteria",
  "blog",
  "analytics",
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

/** When the client wants it: now, later (postponed), or they will provide the answer themselves. A hint only. */
export const TIMINGS = ["now", "later", "client_will_provide"] as const;

export const candidateSchema = z.object({
  label: z.string().trim().min(1),
  decision: z.enum(DECISIONS),
  modality: z.enum(MODALITIES),
  sentenceId: z.string().regex(/^S\d+$/),
  quote: z.string().min(1),
  /** Optional hint; code accepts it only when the quoted clause has a word that supports it. */
  timing: z.enum(TIMINGS).optional(),
});

export const vagueTermSchema = z.object({
  term: z.string().trim().min(1),
  sentenceId: z.string().regex(/^S\d+$/),
});

export const modelOutputSchema = z.object({
  candidates: z.array(candidateSchema),
  vagueTerms: z.array(vagueTermSchema),
});

export type Decision = (typeof DECISIONS)[number];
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
          decision: { type: Type.STRING, format: "enum", enum: [...DECISIONS] },
          modality: { type: Type.STRING, format: "enum", enum: [...MODALITIES] },
          sentenceId: { type: Type.STRING, description: "Sentence id, e.g. S2" },
          quote: {
            type: Type.STRING,
            description: "Exact substring copied from that sentence",
          },
          timing: { type: Type.STRING, format: "enum", enum: [...TIMINGS] },
        },
        required: ["label", "decision", "modality", "sentenceId", "quote"],
        propertyOrdering: ["label", "decision", "modality", "sentenceId", "quote", "timing"],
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
