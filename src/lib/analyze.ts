import { callWithRetry, GEMINI_TIMEOUT_MS, MIN_RETRY_MS, ModelCallError, type ModelCall } from "./gemini";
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
import type { Sentence } from "./sentences";
import { splitRequest } from "./speakers";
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

/** The whole analysis, retries included: the route's maxDuration is 60s. */
export const ANALYZE_BUDGET_MS = 55_000;
/** The review keeps its 25s cap, its retry included. */
export const REVIEW_BUDGET_MS = GEMINI_TIMEOUT_MS;

/** Counts transient retries (503, 429, timeout) for the timing line. */
interface Retries {
  count: number;
}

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

const INVALID_OUTPUT = "AI returned an unexpected response, try again";

async function getValidOutput(
  call: ModelCall,
  prompt: string,
  deadline: number,
  retries: Retries,
): Promise<{ output: ModelOutput; attempts: number }> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const left = deadline - performance.now();
    if (attempt > 1 && left < MIN_RETRY_MS) break;
    const output = parseModelOutput(await callWithRetry(call, prompt, left, () => retries.count++));
    if (output) return { output, attempts: attempt };
  }
  throw new AnalyzeError(502, INVALID_OUTPUT);
}

interface ReviewRun {
  items: BriefItem[];
  status: ReviewStatus;
  ms: number | null;
  retries: number;
}

/**
 * An extraction retry on invalid output uses the review's slot. The review gets
 * one retry on a transient error within its 25s cap, and only runs when at
 * least MIN_RETRY_MS of the analysis budget is left. When it can't run,
 * Confirmed items become "not reviewed".
 */
async function runReview(
  review: ModelCall | null,
  sentences: readonly Sentence[],
  items: BriefItem[],
  extractionAttempts: number,
  deadline: number,
): Promise<ReviewRun> {
  if (!review) return { items, status: "disabled", ms: null, retries: 0 };
  const toReview = reviewableItems(items);
  if (toReview.length === 0) return { items, status: "skipped_no_items", ms: null, retries: 0 };
  const budget = Math.min(REVIEW_BUDGET_MS, deadline - performance.now());
  if (extractionAttempts > 1 || budget < MIN_RETRY_MS) {
    return { items: markNotReviewed(items), status: "skipped_retry", ms: null, retries: 0 };
  }

  const startedAt = performance.now();
  const retries: Retries = { count: 0 };
  const run = (status: ReviewStatus, reviewed: BriefItem[]): ReviewRun => ({
    items: reviewed,
    status,
    ms: Math.round(performance.now() - startedAt),
    retries: retries.count,
  });
  try {
    const raw = await callWithRetry(review, formatReviewInput(sentences, toReview), budget, () => retries.count++);
    const parsed = parseReviewOutput(raw);
    if (!parsed) return run("failed", markNotReviewed(items));
    return run("done", applyReview(items, parsed));
  } catch {
    // Still failing after the retry, or any other API error: fall back.
    return run("failed", markNotReviewed(items));
  }
}

/**
 * `review` is null when the AI review is switched off (REVIEW_ENABLED=false).
 * `you`: in a chat, the speaker name the freelancer picked ("Which one is you?").
 */
export async function analyzeRequest(
  text: string,
  call: ModelCall,
  model: string,
  referenceDate: Date = new Date(),
  review: ModelCall | null = null,
  you: string | null = null,
): Promise<AnalyzeResponse> {
  const startedAt = performance.now();
  const deadline = startedAt + ANALYZE_BUDGET_MS;
  const retries: Retries = { count: 0 };
  // A plain message is split exactly as before; a chat gets speakers (speakers.ts).
  const { sentences, chat } = splitRequest(text, you);
  const { output, attempts } = await getValidOutput(call, formatSentences(sentences), deadline, retries);
  const assessed = assessItems(text, sentences, output, referenceDate);
  const reviewed = await runReview(review, sentences, assessed.items, attempts, deadline);

  return {
    sentences,
    ...(chat && { chat }),
    ...finishBrief({ ...assessed, items: reviewed.items }, sentences),
    meta: {
      model,
      ms: Math.round(performance.now() - startedAt),
      reviewMs: reviewed.ms,
      reviewStatus: reviewed.status,
      retries: retries.count,
      reviewRetries: reviewed.retries,
    },
  };
}

/** Maps any thrown value to a status and a user-safe message. */
export function toPublicError(error: unknown): AnalyzeError {
  if (error instanceof AnalyzeError) return error;
  if (error instanceof ModelCallError) {
    switch (error.kind) {
      case "quota":
        return new AnalyzeError(429, "Free AI quota reached for this minute. Try again in about a minute.");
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
