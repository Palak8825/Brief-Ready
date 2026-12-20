import { z } from "zod";
import { analyzeRequest, toPublicError } from "@/lib/analyze";
import { createGeminiCall, DEFAULT_GEMINI_MODEL } from "@/lib/gemini";
import { geminiReviewSchema, REVIEW_INSTRUCTION } from "@/lib/review";
import { MAX_REQUEST_CHARS, MIN_REQUEST_CHARS } from "@/lib/limits";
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
});

function errorResponse(status: number, error: string): Response {
  return Response.json({ error } satisfies AnalyzeErrorResponse, { status });
}

export async function POST(request: Request): Promise<Response> {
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
  const review = reviewEnabled
    ? createGeminiCall(apiKey, model, { systemInstruction: REVIEW_INSTRUCTION, responseSchema: geminiReviewSchema })
    : null;

  try {
    const result = await analyzeRequest(parsed.data.text, createGeminiCall(apiKey, model), model, new Date(), review);
    return Response.json(result satisfies AnalyzeResponse);
  } catch (error) {
    const publicError = toPublicError(error);
    // Log only the error's name/message: no request text, no key, no stack.
    console.error("analyze failed:", error instanceof Error ? error.message : "unknown error");
    return errorResponse(publicError.status, publicError.message);
  }
}
