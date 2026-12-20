import { ModelCallError, type ModelCall } from "./gemini";
import { formatSentences } from "./prompt";
import { buildBrief } from "./brief";
import { modelOutputSchema, type ModelOutput } from "./schema";
import { splitSentences } from "./sentences";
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

async function getValidOutput(call: ModelCall, prompt: string): Promise<ModelOutput> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const output = parseModelOutput(await call(prompt));
    if (output) return output;
  }
  throw new AnalyzeError(502, "AI returned an unexpected response, try again");
}

export async function analyzeRequest(
  text: string,
  call: ModelCall,
  model: string,
  referenceDate: Date = new Date(),
): Promise<AnalyzeResponse> {
  const startedAt = performance.now();
  const sentences = splitSentences(text);
  const output = await getValidOutput(call, formatSentences(sentences));

  return {
    sentences,
    ...buildBrief(text, sentences, output, referenceDate),
    meta: { model, ms: Math.round(performance.now() - startedAt) },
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
