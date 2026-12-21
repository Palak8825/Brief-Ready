import { precomputedAnalysis, precomputedMatch } from "./example-precomputed";
import type { MatchErrorResponse, MatchQuestion, MatchResult } from "./reply";
import type { AnalyzeErrorResponse, AnalyzeResponse } from "./types";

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
  if (!res.ok) {
    const message = (data as AnalyzeErrorResponse | MatchErrorResponse | null)?.error;
    throw new Error(message ?? `Request failed (${res.status}), try again`);
  }
  return data as T;
}

export async function analyzeText(text: string, fetcher: typeof fetch = fetch): Promise<AnalyzeResponse> {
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
