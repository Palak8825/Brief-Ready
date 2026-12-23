import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InputScreen } from "@/components/InputScreen";
import { FAQ, GEMINI_TERMS, PRIVACY, STORY } from "@/components/LandingStory";
import { analyzeText, matchText } from "@/lib/api-client";
import { buildBriefDoc, EMPTY_EDITS } from "@/lib/brief-doc";
import { buildBriefDocument } from "@/lib/brief-document";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "@/lib/example";
import { precomputedAnalysis } from "@/lib/example-precomputed";
import { countsOf } from "@/lib/example-story";
import { toneSpans } from "@/lib/highlight";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, tourConflictAction, withReplies } from "@/lib/reply";
import { CACHE_TTL_MS } from "@/lib/result-cache";
import { MAX_BRIEFS } from "@/lib/briefs";

const html = () =>
  renderToStaticMarkup(createElement(InputScreen, { text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null }));
const textOf = (h: string) =>
  h
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The example played the way the app plays it (tour choices), through the network path's fixture fallback. */
async function played() {
  const fetcher = vi.fn<typeof fetch>(async () => {
    throw new Error("the example must not call the network");
  });
  const analysis = await analyzeText(EXAMPLE_REQUEST, fetcher);
  const doc = buildBriefDoc(analysis, EMPTY_EDITS);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  const matched = await matchText(SAMPLE_REPLY, matchContext(analysis, (id) => shown.get(id)), 1, fetcher);
  const replies = addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, matched);
  const clear = applyReplyAction(replies, analysis, { type: "acceptClear" });
  const used = applyReplyAction(clear, analysis, tourConflictAction(clear, withReplies(analysis, clear))!);
  const effective = withReplies(analysis, used);
  const final = buildBriefDocument({ analysis: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), edits: EMPTY_EDITS, title: "", date: new Date(0), replies: used });
  return { analysis, doc, replies, clear, used, final };
}

describe("landing page", () => {
  it("renders the hero, the highlighted preview, How it works, proof, Privacy and FAQ, with nav anchors to each", () => {
    const h = html();
    for (const id of ["how-it-works", "privacy", "faq"]) {
      expect(h).toContain(`id="${id}"`);
      expect(h).toMatch(new RegExp(`<nav aria-label="On this page"[\\s\\S]*href="#${id}"`));
    }
    const t = textOf(h);
    const order = ["Paste the client’s message. Get a brief you can defend.", "How it works in 30 seconds", "890+ automated tests", "Your client’s words stay yours", "Questions people ask first"];
    const at = order.map((s) => t.indexOf(s));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // The hero preview: the message with every verified quote highlighted by status.
    const preview = h.match(/<figure[^>]*data-brief-preview[\s\S]*?<\/figure>/)![0];
    const a = precomputedAnalysis(EXAMPLE_REQUEST)!;
    const tones = toneSpans(a.sentences, a.items).map((s) => s.tone);
    expect(new Set(tones)).toEqual(new Set(["confirmed", "unclear", "out"]));
    for (const tone of tones) expect(preview).toContain(`data-tone="${tone}"`);
  });

  it("FAQ: heading left, a <details> accordion with a +/× icon, every question once", () => {
    const h = html();
    const faq = h.slice(h.indexOf('id="faq"'));
    expect(faq.match(/<details/g)).toHaveLength(FAQ.length);
    expect(faq).toContain("group-open:rotate-45");
    for (const [q] of FAQ) expect(textOf(faq)).toContain(q.replace(/'/g, "’"));
  });
});

describe("How it works: the example's real numbers", () => {
  it("every count and quote in the timeline matches the example run in the app", async () => {
    const { analysis, doc, replies, clear, used, final } = await played();
    expect(STORY).not.toBeNull();
    const s = STORY!;
    expect(s.counts).toEqual(countsOf(analysis));
    // The same counts the Review tab shows.
    expect(s.counts).toEqual({
      confirmed: analysis.items.filter((i) => i.status === "Confirmed").length,
      unclear: analysis.items.filter((i) => i.status === "Unclear").length,
      missing: analysis.checklist.filter((r) => r.state === "Missing").length,
      out: analysis.items.filter((i) => i.status === "OutOfScope").length,
    });
    expect(s.questions).toEqual({ drafted: doc.questions.length, ticked: doc.questions.filter((q) => q.included).length });
    expect(s.proposals).toEqual({ total: replies.proposals.length, clear: clear.proposals.filter((p) => p.state === "accepted").length });
    const changed = used.proposals.find((p) => p.supersedes?.length)!;
    expect(s.change.after).toEqual({ quote: changed.quote, sentenceId: changed.sentenceId });
    const before = analysis.items.find((i) => changed.supersedes!.includes(i.id))!;
    expect(s.change.before).toEqual({ quote: before.quote, sentenceId: before.sentenceId });
    // Real words: both quotes are in the request and the reply as written.
    expect(EXAMPLE_REQUEST).toContain(s.change.before.quote);
    expect(SAMPLE_REPLY).toContain(s.change.after.quote);
    expect(s.brief).toEqual({ settled: final.settled.num, decisions: final.settled.den, deliverables: final.deliverables.length });

    // And the page shows exactly those numbers.
    const t = textOf(html());
    const story = t.slice(t.indexOf("How it works in 30 seconds"), t.indexOf("Example run on the built-in bakery request."));
    expect(story).toContain(`${s.counts.confirmed} Confirmed ${s.counts.unclear} Unclear ${s.counts.missing} Missing ${s.counts.out} Out of scope`);
    expect(story).toContain(`send ${s.questions.ticked} questions as one message (${s.questions.drafted} drafted, you pick)`);
    expect(story).toContain(`proposes ${s.proposals.total} updates; ${s.proposals.clear} clear ones`);
    expect(story).toContain(`${s.brief.settled} of ${s.brief.decisions} decisions settled, ${s.brief.deliverables} deliverables`);
    expect(story).toContain(`“${s.change.before.quote.replace(/'/g, "'")}” ${s.change.before.sentenceId}`);
    // No other number sneaks in: every number in the timeline is one of the example's.
    const allowed = new Set([...Object.values(s.counts), s.questions.ticked, s.questions.drafted, s.proposals.total, s.proposals.clear, s.brief.settled, s.brief.decisions, s.brief.deliverables].map(String));
    const quoted = story.replace(/“[^”]*”/g, "").replace(/\b[SR]\d+\b/g, "").replace(/\b30 seconds\b/, "");
    for (const n of quoted.match(/\d+/g) ?? []) expect(allowed, n).toContain(n);
  });
});

describe("FAQ and Privacy: no numbers that could drift from the data", () => {
  it("FAQ answers hold no hard-coded numbers", () => {
    for (const [q, a] of FAQ) {
      expect(q, q).not.toMatch(/\d/);
      expect(a, q).not.toMatch(/\d/);
    }
  });

  it("the privacy facts match the code: the cache lifetime, local-only briefs, the free-tier terms link", () => {
    const text = PRIVACY.map((p) => textOf(renderToStaticMarkup(createElement("p", null, p.body)))).join(" ");
    expect(text).toContain(`up to ${CACHE_TTL_MS / 3_600_000} hours`);
    for (const n of text.match(/\d+/g) ?? []) expect([String(CACHE_TTL_MS / 3_600_000)]).toContain(n);
    expect(text).toContain("local storage");
    expect(text).toContain("avoid pasting confidential or personal details");
    expect(renderToStaticMarkup(createElement("p", null, PRIVACY[2].body))).toContain(`href="${GEMINI_TERMS}"`);
    expect(MAX_BRIEFS).toBeGreaterThan(0); // briefs.ts is the store the "this browser" claim rests on
  });
});
