/**
 * Generates src/lib/example-fixture.json: the real pipeline's output for the
 * landing page's example request and its sample reply, so "Try an example"
 * and "Try a sample reply" need no model call.
 *
 * Run once per PROMPT_VERSION (it uses GEMINI_API_KEY from .env.local; the
 * key is never printed):
 *   npx jiti scripts/generate-example-fixture.ts
 *
 * It calls exactly what the two API routes call: extraction plus the AI
 * review, then the reply match with the questions the browser sends for the
 * untouched example brief.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeRequest } from "../src/lib/analyze";
import { buildBriefDoc, EMPTY_EDITS } from "../src/lib/brief-doc";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "../src/lib/example";
import { createGeminiCall, DEFAULT_GEMINI_MODEL } from "../src/lib/gemini";
import { PROMPT_VERSION } from "../src/lib/prompt-version";
import { matchContext } from "../src/lib/reply";
import { geminiMatchSchema, MATCH_INSTRUCTION, matchReply } from "../src/lib/reply-match";
import { geminiReviewSchema, REVIEW_INSTRUCTION } from "../src/lib/review";

async function main() {
  process.loadEnvFile(join(process.cwd(), ".env.local"));
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set in .env.local");
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const now = new Date();

  const review = createGeminiCall(apiKey, model, { systemInstruction: REVIEW_INSTRUCTION, responseSchema: geminiReviewSchema });
  const analysis = await analyzeRequest(EXAMPLE_REQUEST, createGeminiCall(apiKey, model), model, now, review);

  // The questions the browser sends for the example brief before any edit (BriefApp.matchClientReply).
  const doc = buildBriefDoc(analysis, EMPTY_EDITS);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  const questions = matchContext(analysis, (id) => shown.get(id));
  const call = createGeminiCall(apiKey, model, { systemInstruction: MATCH_INSTRUCTION, responseSchema: geminiMatchSchema });
  const match = await matchReply(SAMPLE_REPLY, questions, call, model, 1, now);

  const fixture = {
    promptVersion: PROMPT_VERSION,
    model,
    generatedAt: now.toISOString(),
    request: EXAMPLE_REQUEST,
    analysis,
    match: { reply: SAMPLE_REPLY, firstSentence: 1, questions, result: match },
  };
  const out = join(process.cwd(), "src/lib/example-fixture.json");
  writeFileSync(out, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(
    `Wrote ${out}: ${analysis.items.length} items, ${analysis.questions.length} questions, review ${analysis.meta.reviewStatus}, ` +
      `${match.proposals.length} reply proposals (model ${model}, prompt ${PROMPT_VERSION}).`,
  );
}

main().catch((error: unknown) => {
  // The message only: never the key or a raw provider payload.
  console.error("Failed:", error instanceof Error ? error.message : "unknown error");
  process.exit(1);
});
