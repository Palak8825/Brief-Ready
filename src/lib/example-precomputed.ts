import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import fixture from "./example-fixture.json";
import { PROMPT_VERSION } from "./prompt-version";
import type { MatchQuestion, MatchResult } from "./reply";
import type { AnalyzeResponse } from "./types";

/**
 * The example's analysis and its sample reply's match, generated once from
 * the real pipeline (scripts/generate-example-fixture.ts) and committed, so
 * the example never calls Gemini. Client-safe. Served only while the fixture
 * was made with the current PROMPT_VERSION; otherwise the live call runs.
 */

interface ExampleFixture {
  promptVersion: string;
  model: string;
  generatedAt: string;
  request: string;
  analysis: AnalyzeResponse;
  match: { reply: string; firstSentence: number; questions: MatchQuestion[]; result: MatchResult };
}

const FIXTURE = fixture as unknown as ExampleFixture;

/** The model line's wording for a precomputed result. */
export const PRECOMPUTED_LABEL = "precomputed example";

const fresh = (promptVersion: string) => FIXTURE.promptVersion === promptVersion && FIXTURE.request === EXAMPLE_REQUEST;

/** The example's analysis, without a model call; null for any other text or a stale fixture. */
export function precomputedAnalysis(text: string, promptVersion: string = PROMPT_VERSION): AnalyzeResponse | null {
  if (text !== EXAMPLE_REQUEST || !fresh(promptVersion)) return null;
  const analysis = structuredClone(FIXTURE.analysis);
  return { ...analysis, meta: { ...analysis.meta, precomputed: true } };
}

/**
 * The sample reply's match, without a model call: only for the first reply,
 * exactly the sample text, and exactly the questions the fixture was made
 * with (an edited question or an earlier accepted answer means a live call).
 */
export function precomputedMatch(
  reply: string,
  questions: readonly MatchQuestion[],
  firstSentence: number,
  promptVersion: string = PROMPT_VERSION,
): MatchResult | null {
  const m = FIXTURE.match;
  if (reply !== SAMPLE_REPLY || m.reply !== SAMPLE_REPLY || firstSentence !== m.firstSentence || !fresh(promptVersion)) return null;
  if (JSON.stringify(questions) !== JSON.stringify(m.questions)) return null;
  const result = structuredClone(m.result);
  return { ...result, meta: { ...result.meta, precomputed: true } };
}
