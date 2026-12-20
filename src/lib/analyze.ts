import { ModelCallError, type ModelCall } from "./gemini";
import { formatSentences } from "./prompt";
import { assessItems, finishBrief } from "./brief";
import { modelOutputSchema, type ModelOutput } from "./schema";
import {
  applyReview,
  formatReviewInput,
  markNotReviewed,
  parseReviewOutput,
  reviewableItems,
  type ReviewStatus,
} from "./review";
import { splitSentences, type Sentence } from "./sentences";
import type { BriefItem } from "./status";
import type { AnalyzeResponse } from "./types";

/** An error whose message is safe to show to the user. */
export class AnalyzeError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "AnalyzeError";
  }
}

const MAX_ATTEMPTS = 2; // first try + one retry on invalid output

function parseModelOutput(raw: string): ModelOutput | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = modelOutputSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

async function getValidOutput(call: ModelCall, prompt: string): Promise<{ output: ModelOutput; attempts: number }> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const output = parseModelOutput(await call(prompt));
    if (output) return { output, attempts: attempt };
  }
  throw new AnalyzeError(502, "AI returned an unexpected response, try again");
}

interface ReviewRun {
  items: BriefItem[];
  status: ReviewStatus;
  ms: number | null;
}

/**
 * At most 2 model calls per analysis: an extraction retry uses the review's
 * slot. When the review can't run, Confirmed items become "not reviewed".
 */
async function runReview(
  review: ModelCall | null,
  sentences: readonly Sentence[],
  items: BriefItem[],
  extractionAttempts: number,
): Promise<ReviewRun> {
  if (!review) return { items, status: "disabled", ms: null };
  const toReview = reviewableItems(items);
  if (toReview.length === 0) return { items, status: "skipped_no_items", ms: null };
  if (extractionAttempts > 1) return { items: markNotReviewed(items), status: "skipped_retry", ms: null };

  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);
  try {
    const parsed = parseReviewOutput(await review(formatReviewInput(sentences, toReview)));
    if (!parsed) return { items: markNotReviewed(items), status: "failed", ms: elapsed() };
    return { items: applyReview(items, parsed), status: "done", ms: elapsed() };
  } catch {
    // Timeout, quota or any API error: no retry, fall back.
    return { items: markNotReviewed(items), status: "failed", ms: elapsed() };
  }
}

/** `review` is null when the AI review is switched off (REVIEW_ENABLED=false). */
export async function analyzeRequest(
  text: string,
  call: ModelCall,
  model: string,
  referenceDate: Date = new Date(),
  review: ModelCall | null = null,
): Promise<AnalyzeResponse> {
  const startedAt = performance.now();
  const sentences = splitSentences(text);
  const { output, attempts } = await getValidOutput(call, formatSentences(sentences));
  const assessed = assessItems(text, sentences, output, referenceDate);
  const reviewed = await runReview(review, sentences, assessed.items, attempts);

  return {
    sentences,
    ...finishBrief({ ...assessed, items: reviewed.items }, sentences),
    meta: {
      model,
      ms: Math.round(performance.now() - startedAt),
      reviewMs: reviewed.ms,
      reviewStatus: reviewed.status,
    },
  };
}

/** Maps any thrown value to a status and a user-safe message. */
export function toPublicError(error: unknown): AnalyzeError {
  if (error instanceof AnalyzeError) return error;
  if (error instanceof ModelCallError) {
    switch (error.kind) {
      case "quota":
        return new AnalyzeError(429, "AI quota reached, try again shortly");
      case "timeout":
        return new AnalyzeError(504, "AI took too long, try again");
      case "upstream":
        if (error.upstreamStatus === 401 || error.upstreamStatus === 403) {
          return new AnalyzeError(500, "Server not configured");
        }
        if (error.upstreamStatus === 503) {
          return new AnalyzeError(503, "AI service is busy, try again shortly");
        }
        return new AnalyzeError(502, "AI service error, try again");
    }
  }
  return new AnalyzeError(500, "Something went wrong, try again");
}
