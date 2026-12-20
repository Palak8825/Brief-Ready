import { z } from "zod";
import { toPublicError } from "@/lib/analyze";
import { CHECKLIST_DECISIONS } from "@/lib/checklist";
import { createGeminiCall, DEFAULT_GEMINI_MODEL } from "@/lib/gemini";
import { MAX_REPLY_CHARS, MIN_REPLY_CHARS, type MatchErrorResponse, type MatchResult } from "@/lib/reply";
import { geminiMatchSchema, MATCH_INSTRUCTION, matchReply } from "@/lib/reply-match";
import { PROMPT_VERSION } from "@/lib/prompt-version";
import { cacheKey, ResultCache } from "@/lib/result-cache";

// One model call, plus one retry on 503/429/timeout, inside MATCH_BUDGET_MS (27s).
export const maxDuration = 30;

const MAX_QUESTIONS = 60;

const bodySchema = z.object({
  reply: z
    .string({ error: "Field \"reply\" must be a string" })
    .max(MAX_REPLY_CHARS, { error: `Reply must be at most ${MAX_REPLY_CHARS} characters` })
    .refine((t) => t.trim().length >= MIN_REPLY_CHARS, { error: "Paste the client's reply first" }),
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(20),
        decision: z.enum(CHECKLIST_DECISIONS),
        text: z.string().min(1).max(500),
        state: z.enum(["Settled", "Unclear", "Missing", "Dormant"]),
        evidence: z
          .array(
            z.object({
              sentenceId: z.string().max(20),
              quote: z.string().max(1000),
              status: z.enum(["Confirmed", "Unclear", "OutOfScope", "Rejected", "Superseded"]),
            }),
          )
          .max(20),
        settled: z.boolean().optional(),
      }),
    )
    .min(1, { error: "There are no open questions to match" })
    .max(MAX_QUESTIONS),
  firstSentence: z.number().int().min(1).max(10_000).default(1),
});

/** Identical reply + brief state within 24h: the same result without a model call (per server instance). */
const cache = new ResultCache<MatchResult>();

function errorResponse(status: number, error: string): Response {
  return Response.json({ error } satisfies MatchErrorResponse, { status });
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Request body must be JSON");
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return errorResponse(400, parsed.error.issues[0]?.message ?? "Invalid request");

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return errorResponse(500, "Server not configured");
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const call = createGeminiCall(apiKey, model, { systemInstruction: MATCH_INSTRUCTION, responseSchema: geminiMatchSchema });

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
    const { value, cached } = await cache.getOrCompute(key, () => matchReply(reply, questions, call, model, firstSentence, now));
    const result: MatchResult = cached ? { ...value, meta: { ...value.meta, cached: true } } : value;
    return Response.json(result);
  } catch (error) {
    const publicError = toPublicError(error);
    // Log only the error's message: no reply text, no key, no stack.
    console.error("match-reply failed:", error instanceof Error ? error.message : "unknown error");
    return errorResponse(publicError.status, publicError.message);
  }
}
