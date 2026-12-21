import { describe, expect, it, vi } from "vitest";
import { analyzeText, matchText } from "./api-client";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import fixture from "./example-fixture.json";
import { precomputedAnalysis, precomputedMatch } from "./example-precomputed";
import { looksLikeAnalysis } from "./draft";
import { PROMPT_VERSION } from "./prompt-version";
import { addMatchResult, EMPTY_REPLIES, matchContext } from "./reply";
import type { AnalyzeResponse } from "./types";

/** The questions BriefApp sends for this analysis and edits. */
function questionsFor(analysis: AnalyzeResponse, edits = EMPTY_EDITS) {
  const doc = buildBriefDoc(analysis, edits);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  return matchContext(analysis, (id) => shown.get(id));
}

describe("the committed example fixture", () => {
  it("is the real pipeline's output for the exact example text, for the current PROMPT_VERSION, with every quote verbatim", () => {
    expect(fixture.request).toBe(EXAMPLE_REQUEST);
    expect(fixture.promptVersion).toBe(PROMPT_VERSION);
    expect(looksLikeAnalysis(fixture.analysis)).toBe(true);
    for (const item of fixture.analysis.items) expect(EXAMPLE_REQUEST, item.quote).toContain(item.quote);
    for (const p of fixture.match.result.proposals) expect(SAMPLE_REPLY, p.quote).toContain(p.quote);
  });
});

describe("'Try an example' makes zero network calls", () => {
  it("the example's analysis comes from the fixture: no fetch, marked precomputed", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const analysis = await analyzeText(EXAMPLE_REQUEST, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(analysis.meta.precomputed).toBe(true);
    expect(analysis.items.map((i) => [i.sentenceId, i.status])).toEqual(fixture.analysis.items.map((i) => [i.sentenceId, i.status]));
  });

  it("'Try a sample reply' + Match on the untouched example: no fetch either, and the proposals apply as usual", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const analysis = await analyzeText(EXAMPLE_REQUEST, fetcher);
    const result = await matchText(SAMPLE_REPLY, questionsFor(analysis), 1, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.meta.precomputed).toBe(true);
    const state = addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, result);
    expect(state.proposals.length).toBeGreaterThan(0);
    expect(state.proposals.some((p) => p.kind === "changes" && p.decision === "payment")).toBe(true);
  });

  it("anything else goes to the API: other text, an edited question, a second reply, another reply text", async () => {
    const ok = (body: unknown) => vi.fn<typeof fetch>(async () => Response.json(body));
    const other = ok(fixture.analysis);
    await analyzeText(`${EXAMPLE_REQUEST} `, other);
    expect(other).toHaveBeenCalledTimes(1);
    expect(other.mock.calls[0][0]).toBe("/api/analyze");

    const analysis = precomputedAnalysis(EXAMPLE_REQUEST)!;
    const questions = questionsFor(analysis);
    const edited = questions.map((q, i) => (i === 0 ? { ...q, text: `${q.text} (edited)` } : q));
    for (const [reply, qs, first] of [
      [SAMPLE_REPLY, edited, 1],
      [SAMPLE_REPLY, questions, 9],
      ["15 January works.", questions, 1],
    ] as const) {
      const fetcher = ok(fixture.match.result);
      await matchText(reply, [...qs], first, fetcher);
      expect(fetcher, `${reply} / ${first}`).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0][0]).toBe("/api/match-reply");
    }
  });

  it("a fixture made with another PROMPT_VERSION is not served", () => {
    expect(precomputedAnalysis(EXAMPLE_REQUEST, "older")).toBeNull();
    const analysis = precomputedAnalysis(EXAMPLE_REQUEST)!;
    expect(precomputedMatch(SAMPLE_REPLY, questionsFor(analysis), 1, "older")).toBeNull();
  });
});
