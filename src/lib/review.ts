import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import { formatSentences } from "./prompt";
import type { Sentence } from "./sentences";
import type { BriefItem } from "./status";

/**
 * Downgrade-only AI review: a second model call checks each Confirmed item
 * against the client's words. Code applies the verdicts and can only lower a
 * status: "doubtful" → Unclear. It never raises one, adds items or touches
 * anything that isn't Confirmed.
 */

export type ReviewStatus = "done" | "skipped_no_items" | "skipped_retry" | "failed" | "disabled";

export const NOT_REVIEWED_REASON = "not reviewed";
const MAX_REASON_WORDS = 12;

export const REVIEW_INSTRUCTION = `You check requirements that were extracted from a client's message to a web developer.
The message is given as numbered sentences (S1, S2, ...), followed by the extracted items.
For each item, decide whether it is genuinely something the client asked for, judged ONLY from the client's own words.
- "supported": the client's words ask for it, for this project.
- "doubtful": the client only mentions it (e.g. what a competitor has, an example, background, a hypothetical), does not ask for it, or the quote does not say it.
Return one entry per item id, with a reason of at most 12 words. Do not add items.`;

export const reviewOutputSchema = z.object({
  reviews: z.array(
    z.object({
      id: z.string(),
      verdict: z.enum(["supported", "doubtful"]),
      reason: z.string(),
    }),
  ),
});

export type ReviewOutput = z.infer<typeof reviewOutputSchema>;

/** Gemini `responseSchema` mirroring `reviewOutputSchema`. */
export const geminiReviewSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    reviews: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          verdict: { type: Type.STRING, format: "enum", enum: ["supported", "doubtful"] },
          reason: { type: Type.STRING, description: "At most 12 words" },
        },
        required: ["id", "verdict", "reason"],
        propertyOrdering: ["id", "verdict", "reason"],
      },
    },
  },
  required: ["reviews"],
};

/** The items the review sees: Confirmed only. */
export function reviewableItems(items: readonly BriefItem[]): BriefItem[] {
  return items.filter((i) => i.status === "Confirmed");
}

export function formatReviewInput(sentences: readonly Sentence[], items: readonly BriefItem[]): string {
  const list = items.map((i) => ({ id: i.id, label: i.label, quote: i.quote, clause: i.clause }));
  return `${formatSentences(sentences)}\n\nItems:\n${JSON.stringify(list, null, 2)}`;
}

/** Null when the raw text is not valid review output. */
export function parseReviewOutput(raw: string): ReviewOutput | null {
  try {
    const parsed = reviewOutputSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function shortReason(reason: string): string {
  const words = reason.trim().split(/\s+/).filter(Boolean);
  return words.length > MAX_REASON_WORDS ? `${words.slice(0, MAX_REASON_WORDS).join(" ")}…` : words.join(" ");
}

/** "doubtful" lowers a Confirmed item to Unclear. Everything else is ignored. */
export function applyReview(items: readonly BriefItem[], review: ReviewOutput): BriefItem[] {
  const doubtful = new Map(
    review.reviews.filter((r) => r.verdict === "doubtful").map((r) => [r.id, shortReason(r.reason)]),
  );
  return items.map((item) => {
    const reason = doubtful.get(item.id);
    if (item.status !== "Confirmed" || reason === undefined) return item;
    return { ...item, status: "Unclear", reasons: [...item.reasons, `AI review: ${reason || "doubtful"}`] };
  });
}

/** Fallback when the review could not run: nothing stays Confirmed unchecked. */
export function markNotReviewed(items: readonly BriefItem[]): BriefItem[] {
  return items.map((item) =>
    item.status === "Confirmed"
      ? { ...item, status: "Unclear", reasons: [...item.reasons, NOT_REVIEWED_REASON] }
      : item,
  );
}
