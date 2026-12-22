import { toPublicError } from "@/lib/analyze";
import { createGeminiCall, DEFAULT_GEMINI_MODEL, fallbackModelFor } from "@/lib/gemini";
import type { MatchErrorResponse, MatchResult } from "@/lib/reply";
import { matchRequestSchema } from "@/lib/match-request";
import { geminiMatchSchema, MATCH_INSTRUCTION, matchReply } from "@/lib/reply-match";
import { PROMPT_VERSION } from "@/lib/prompt-version";
import { rateLimit } from "@/lib/rate-limit";
import { cacheKey, ResultCache } from "@/lib/result-cache";

// One model call, plus one retry on 503/429/timeout, inside MATCH_BUDGET_MS (27s).
export const maxDuration = 30;

/** Identical reply + brief state within 24h: the same result without a model call (per server instance). */
const cache = new ResultCache<MatchResult>();

function errorResponse(status: number, error: string): Response {
  return Response.json({ error } satisfies MatchErrorResponse, { status });
}

export async function POST(request: Request): Promise<Response> {
  // Per-IP limit first: a limited request reaches neither the cache nor Gemini.
  const limited = rateLimit(request, "match-reply");
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Request body must be JSON");
  }

  const parsed = matchRequestSchema.safeParse(body);
  if (!parsed.success) return errorResponse(400, parsed.error.issues[0]?.message ?? "Invalid request");

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return errorResponse(500, "Server not configured");
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const spec = { systemInstruction: MATCH_INSTRUCTION, responseSchema: geminiMatchSchema };
  const call = createGeminiCall(apiKey, model, spec);
  // The one transient retry goes to this model instead.
  const fallbackModel = fallbackModelFor(model);
  const fallback = fallbackModel ? { model: fallbackModel, call: createGeminiCall(apiKey, fallbackModel, spec) } : null;

  try {
    const { reply, questions, firstSentence } = parsed.data;
    const now = new Date();
    const key = cacheKey({
      kind: "match",
      reply,
      model,
      promptVersion: PROMPT_VERSION,
      // The brief's state: the open questions and settled decisions with their evidence.
      brief: cacheKey({ questions, firstSentence }),
      day: now.toISOString().slice(0, 10),
    });
    const { value, cached } = await cache.getOrCompute(key, () => matchReply(reply, questions, call, model, firstSentence, now, fallback));
    const result: MatchResult = cached ? { ...value, meta: { ...value.meta, cached: true } } : value;
    return Response.json(result);
  } catch (error) {
    const publicError = toPublicError(error);
    // Log only the error's message: no reply text, no key, no stack.
    console.error("match-reply failed:", error instanceof Error ? error.message : "unknown error");
    return errorResponse(publicError.status, publicError.message);
  }
}
