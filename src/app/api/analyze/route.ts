import { z } from "zod";
import { analyzeRequest, toPublicError, type AnalyzeFallback } from "@/lib/analyze";
import { createGeminiCall, DEFAULT_GEMINI_MODEL, fallbackModelFor } from "@/lib/gemini";
import { geminiReviewSchema, REVIEW_INSTRUCTION } from "@/lib/review";
import { MAX_REQUEST_CHARS, MIN_REQUEST_CHARS } from "@/lib/limits";
import { PROMPT_VERSION } from "@/lib/prompt-version";
import { rateLimit } from "@/lib/rate-limit";
import { cacheKey, ResultCache } from "@/lib/result-cache";
import type { AnalyzeErrorResponse, AnalyzeResponse } from "@/lib/types";

// Extraction (with one retry on invalid output) and the review, each with one retry on
// 503/429/timeout, all inside ANALYZE_BUDGET_MS (55s).
export const maxDuration = 60;

const bodySchema = z.object({
  text: z
    .string({ error: "Field \"text\" must be a string" })
    .max(MAX_REQUEST_CHARS, { error: `Text must be at most ${MAX_REQUEST_CHARS} characters` })
    .refine((t) => t.trim().length >= MIN_REQUEST_CHARS, {
      error: `Text must be at least ${MIN_REQUEST_CHARS} characters`,
    }),
  /** A chat's "Which one is you?" choice: that speaker's lines are context only. */
  you: z.string({ error: "Field \"you\" must be a string" }).trim().min(1).max(60).optional(),
});

/** Identical requests within 24h get the same result without a model call (per server instance). */
const cache = new ResultCache<AnalyzeResponse>();

/** Only results the AI review fully ran on are kept: a failed review is never served again. */
const worthKeeping = (r: AnalyzeResponse) => r.meta.reviewStatus !== "failed" && r.meta.reviewStatus !== "skipped_retry";

function errorResponse(status: number, error: string): Response {
  return Response.json({ error } satisfies AnalyzeErrorResponse, { status });
}

export async function POST(request: Request): Promise<Response> {
  // Per-IP limit first: a limited request reaches neither the cache nor Gemini.
  const limited = rateLimit(request, "analyze");
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Request body must be JSON like {\"text\": \"...\"}");
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, parsed.error.issues[0]?.message ?? "Invalid request");
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return errorResponse(500, "Server not configured");
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const reviewEnabled = process.env.REVIEW_ENABLED?.trim().toLowerCase() !== "false";
  const reviewSpec = { systemInstruction: REVIEW_INSTRUCTION, responseSchema: geminiReviewSchema };
  const review = reviewEnabled ? createGeminiCall(apiKey, model, reviewSpec) : null;
  // The one transient retry of extraction and of the review goes to this model instead.
  const fallbackModel = fallbackModelFor(model);
  const fallback: AnalyzeFallback | null = fallbackModel
    ? {
        model: fallbackModel,
        call: createGeminiCall(apiKey, fallbackModel),
        review: reviewEnabled ? createGeminiCall(apiKey, fallbackModel, reviewSpec) : null,
      }
    : null;

  try {
    const now = new Date();
    const key = cacheKey({
      kind: "analyze",
      text: parsed.data.text,
      model,
      promptVersion: PROMPT_VERSION,
      review: reviewEnabled,
      // Relative dates ("next month") are read against the day of the analysis.
      day: now.toISOString().slice(0, 10),
      // Absent (and so left out of the key) for anything but a chat with a picked speaker.
      you: parsed.data.you,
    });
    const { value, cached } = await cache.getOrCompute(
      key,
      () => analyzeRequest(parsed.data.text, createGeminiCall(apiKey, model), model, now, review, parsed.data.you ?? null, fallback),
      worthKeeping,
    );
    const result: AnalyzeResponse = cached ? { ...value, meta: { ...value.meta, cached: true } } : value;
    return Response.json(result);
  } catch (error) {
    const publicError = toPublicError(error);
    // Log only the error's name/message: no request text, no key, no stack.
    console.error("analyze failed:", error instanceof Error ? error.message : "unknown error");
    return errorResponse(publicError.status, publicError.message);
  }
}
