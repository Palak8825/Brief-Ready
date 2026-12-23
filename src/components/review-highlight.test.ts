import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClientMessage } from "@/components/ClientMessage";
import { InputScreen } from "@/components/InputScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { buildBriefDoc, EMPTY_EDITS } from "@/lib/brief-doc";
import { EXAMPLE_REQUEST } from "@/lib/example";
import { precomputedAnalysis } from "@/lib/example-precomputed";
import { guidedSteps } from "@/lib/guided-tour";
import { segmentToned, toneSpans } from "@/lib/highlight";
import type { Sentence } from "@/lib/sentences";
import { tourSelector, tourSteps } from "@/lib/tour";

const example = precomputedAnalysis(EXAMPLE_REQUEST)!;
const review = () => renderToStaticMarkup(createElement(ReviewScreen, { result: example, doc: buildBriefDoc(example, EMPTY_EDITS), dispatch: () => {} }));

const sentence = (id: string, text: string, start: number, extra: Partial<Sentence> = {}): Sentence => ({ id, text, start, end: start + text.length, ...extra });
const item = (id: string, status: string, quote: string, offsets: { start: number; end: number } | null) => ({ id, status, quote, offsets });

describe("verified quote spans in the client's message", () => {
  it("locates each Confirmed / Unclear / Out of scope quote at its exact offsets, with its status's tone", () => {
    const spans = toneSpans(example.sentences, example.items);
    const text = (s: { start: number; end: number }) => {
      const at = example.sentences.find((x) => x.start <= s.start && s.end <= x.end)!;
      return at.text.slice(s.start - at.start, s.end - at.start);
    };
    expect(spans.map((s) => [s.itemId, s.tone, text(s)])).toEqual([
      ["I2", "confirmed", "Customers should be able to order cakes online for pickup"],
      ["I3", "unclear", "Maybe a blog later"],
      ["I4", "out", "We don't want online payments"],
      ["I5", "confirmed", "we'll take cash at the counter"],
      ["I6", "unclear", "modern"],
      ["I7", "unclear", "ASAP"],
    ]);
    // On screen: each one a button, coloured by tone, that leads to its item's row.
    const html = review();
    for (const s of spans) expect(html).toMatch(new RegExp(`data-span-item="${s.itemId}" data-tone="${s.tone}"[^>]*>${text(s).replace(/'/g, "&#x27;")}<`));
    for (const s of spans) expect(html).toContain(`id="review-item-${s.itemId}"`);
  });

  it("no exact match, no highlight: never a guess", () => {
    const s = [sentence("S1", "We need a shop and a blog.", 0), sentence("S2", "Payments later.", 27)];
    const spans = toneSpans(s, [
      item("A", "Confirmed", "a shop", { start: 8, end: 14 }), // exact: kept
      item("B", "Confirmed", "a store", { start: 8, end: 14 }), // text there differs
      item("C", "Unclear", "a blog", null), // no offsets
      item("D", "OutOfScope", "blog. Payments", { start: 21, end: 35 }), // spans two sentences
      item("E", "Confirmed", "We need", { start: 0, end: 6 }), // off by one
      item("F", "Missing", "We need", { start: 0, end: 7 }), // no tone for this status
      item("G", "Superseded", "a shop", { start: 8, end: 14 }),
    ]);
    expect(spans).toEqual([{ start: 8, end: 14, tone: "confirmed", itemId: "A" }]);
  });

  it("a freelancer's line is never highlighted, even with an exact quote; it stays grey, labelled You", () => {
    const s = [sentence("S1", "Neha: I want a store.", 0, { speaker: "client", message: 0 }), sentence("S2", "You: Payments online?", 22, { speaker: "freelancer", message: 1 })];
    expect(toneSpans(s, [item("A", "Confirmed", "Payments online", { start: 27, end: 42 })])).toEqual([]);
    const html = renderToStaticMarkup(
      createElement(ClientMessage, { sentences: s, items: [{ ...example.items[0], id: "A", status: "Confirmed", quote: "Payments online", offsets: { start: 27, end: 42 } }] }),
    );
    expect(html).not.toContain("data-span-item");
    expect(html).toMatch(/<p data-own="true" class="text-muted">/);
  });

  it("segments join back to the exact sentence; the shorter of two overlapping quotes wins; the active highlight is marked", () => {
    const s = example.sentences[0];
    const spans = toneSpans(example.sentences, example.items);
    const segs = segmentToned(s, spans, [{ start: 40, end: 44 }]);
    expect(segs.map((x) => x.text).join("")).toBe(s.text);
    expect(segs.filter((x) => x.tone).map((x) => [x.text, x.itemId, x.active])).toEqual([
      ["modern", "I6", false],
      ["ASAP", "I7", true],
    ]);
    const overlap = segmentToned(sentence("S1", "online payments now", 0), [
      { start: 0, end: 19, tone: "out", itemId: "long" },
      { start: 7, end: 15, tone: "confirmed", itemId: "short" },
    ]);
    expect(overlap.map((x) => [x.text, x.itemId])).toEqual([
      ["online ", "long"],
      ["payments", "short"],
      [" now", "long"],
    ]);
  });
});

describe("Review layout", () => {
  it("message first (full width, capped at 35vh, scrollable), 'Never mentioned' under it, then items and questions", () => {
    const html = review();
    expect(html).toMatch(/data-message-box="true" class="[^"]*max-h-\[35vh\] overflow-y-auto/);
    const never = example.checklist.filter((r) => r.state === "Missing").length;
    expect(never).toBeGreaterThan(0);
    expect(html).toMatch(/<p data-never-mentioned="true"[^>]*><span[^>]*>Never mentioned:<\/span> [^<]+<\/p>/);
    const at = (needle: string) => html.indexOf(needle);
    expect(at('data-tour="source"')).toBeLessThan(at('id="client-said"'));
    expect(at('id="client-said"')).toBeLessThan(at('id="client-questions"'));
    expect(html).toContain("lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]");
  });

  it("question Edit / Remove sit in a hover-actions row (shown on hover/focus with a mouse, always on touch: globals.css)", () => {
    const html = review();
    const rows = html.match(/<li data-hover-actions="true"/g) ?? [];
    expect(rows.length).toBe(buildBriefDoc(example, EMPTY_EDITS).questions.filter((q) => !q.answeredIn).length);
  });
});

describe("guided tour anchors on the Review tab", () => {
  it("every Review step of both tours finds its element", () => {
    const html = review();
    const has = (anchor: string) => html.includes(`data-tour="${anchor}"`);
    const confirmed = example.items.find((i) => i.status === "Confirmed" && i.offsets)!;
    const auto = tourSteps({ isExample: true, confirmedSentenceId: confirmed.sentenceId }).filter((s) => !s.anchor.startsWith("tab-"));
    for (const s of auto) expect(has(s.anchor), tourSelector(s.anchor)).toBe(true);
    const guided = guidedSteps({ sampleAvailable: true, hasReply: false, isExample: true, confirmedSentenceId: confirmed.sentenceId }).filter(
      (s) => s.tab === "review" && !s.anchor.startsWith("tab-"),
    );
    expect(guided.length).toBeGreaterThan(0);
    for (const s of guided) expect(has(s.anchor), tourSelector(s.anchor)).toBe(true);
    // The "Exact words" step points at the first Confirmed row, which names that sentence.
    expect(html).toMatch(new RegExp(`data-tour="confirmed-card"[\\s\\S]*?>${confirmed.sentenceId}</button>`));
  });
});

describe("landing preview reuses the highlighted message", () => {
  it("static: the same tones, marks not buttons, no tour anchor", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, { text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null }));
    const preview = html.match(/<figure[^>]*data-brief-preview[\s\S]*?<\/figure>/)![0];
    for (const s of toneSpans(example.sentences, example.items)) expect(preview).toContain(`<mark data-span-item="${s.itemId}" data-tone="${s.tone}"`);
    expect(preview).not.toContain('data-tour="source"');
  });
});
