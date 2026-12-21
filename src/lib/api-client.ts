import { precomputedAnalysis, precomputedMatch } from "./example-precomputed";
import { apiErrorMessage } from "./rate-limit-message";
import type { MatchQuestion, MatchResult } from "./reply";
import type { AnalyzeResponse } from "./types";

/**
 * The browser's calls to the API. The example request and its sample reply
 * are answered from the committed precomputed result first: no request at
 * all (see example-precomputed.ts). `fetcher` is swappable in tests.
 */

async function postJson<T>(fetcher: typeof fetch, url: string, body: unknown): Promise<T> {
  const res = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  // The server's message, or "Too many requests from this network…" for the rate limit.
  if (!res.ok) throw new Error(apiErrorMessage(data, res.status));
  return data as T;
}

/** `you`: a chat's "Which one is you?" choice. Sent only when set, so a plain request's body is unchanged. */
export async function analyzeText(text: string, fetcher: typeof fetch = fetch, you?: string): Promise<AnalyzeResponse> {
  if (you) return postJson<AnalyzeResponse>(fetcher, "/api/analyze", { text, you });
  return precomputedAnalysis(text) ?? postJson<AnalyzeResponse>(fetcher, "/api/analyze", { text });
}

export async function matchText(
  reply: string,
  questions: MatchQuestion[],
  firstSentence: number,
  fetcher: typeof fetch = fetch,
): Promise<MatchResult> {
  return precomputedMatch(reply, questions, firstSentence) ?? postJson<MatchResult>(fetcher, "/api/match-reply", { reply, questions, firstSentence });
}
