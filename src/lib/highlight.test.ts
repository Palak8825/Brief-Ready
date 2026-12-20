import { describe, expect, it } from "vitest";
import { segmentMarked, segmentSentence, sentenceHit, wavySpans } from "./highlight";
import { splitSentences } from "./sentences";

const TEXT = "We need a modern website.  We don\u2019t want  online payments, we\u2019ll take cash.";
const [S1, S2] = splitSentences(TEXT);
const spanOf = (quote: string) => {
  const start = TEXT.indexOf(quote);
  return { start, end: start + quote.length };
};

describe("segmentSentence", () => {
  it("keeps the exact original text, curly quotes and double spaces included", () => {
    const segments = segmentSentence(S2, [spanOf("We don\u2019t want  online payments")]);
    expect(segments).toEqual([
      { text: "We don\u2019t want  online payments", quote: true },
      { text: ", we\u2019ll take cash.", quote: false },
    ]);
    expect(segments.map((s) => s.text).join("")).toBe(S2.text);
  });

  it("merges overlapping spans and ignores spans in other sentences", () => {
    const segments = segmentSentence(S1, [spanOf("a modern"), spanOf("modern website"), spanOf("cash")]);
    expect(segments).toEqual([
      { text: "We need ", quote: false },
      { text: "a modern website", quote: true },
      { text: ".", quote: false },
    ]);
  });

  it("returns the plain sentence when nothing is highlighted", () => {
    expect(segmentSentence(S1, [])).toEqual([{ text: S1.text, quote: false }]);
  });
});

describe("sentenceHit", () => {
  it("marks only sentences that contain a span", () => {
    const spans = [spanOf("cash")];
    expect(sentenceHit(S1, spans)).toBe(false);
    expect(sentenceHit(S2, spans)).toBe(true);
  });
});

describe("segmentMarked and wavySpans", () => {
  const BAKERY = "We need a modern website for our bakery ASAP. Maybe a blog later.";
  const sentences = splitSentences(BAKERY);
  const at = (quote: string) => {
    const start = BAKERY.indexOf(quote);
    return { start, end: start + quote.length };
  };

  it("underlines verified vague terms in their own sentence", () => {
    const spans = wavySpans(sentences, [{ term: "modern", sentenceId: "S1" }, { term: "asap", sentenceId: "S1" }], []);
    expect(spans.map((s) => BAKERY.slice(s.start, s.end))).toEqual(["modern", "ASAP"]);
  });

  it("underlines tentative words only inside items lowered for tentative wording", () => {
    const blog = { reasons: ["tentative wording"], clauseOffsets: at("Maybe a blog later") };
    const other = { reasons: ["stated as required"], clauseOffsets: at("We need a modern website for our bakery ASAP") };
    const spans = wavySpans(sentences, [], [blog, other]);
    expect(spans.map((s) => BAKERY.slice(s.start, s.end))).toEqual(["Maybe", "later"]);
  });

  it("splits at both kinds of mark and keeps the exact text", () => {
    const [S1] = sentences;
    const segments = segmentMarked(S1, [at("a modern website")], [at("modern"), at("ASAP")]);
    expect(segments).toEqual([
      { text: "We need ", quote: false, wavy: false },
      { text: "a ", quote: true, wavy: false },
      { text: "modern", quote: true, wavy: true },
      { text: " website", quote: true, wavy: false },
      { text: " for our bakery ", quote: false, wavy: false },
      { text: "ASAP", quote: false, wavy: true },
      { text: ".", quote: false, wavy: false },
    ]);
    expect(segments.map((s) => s.text).join("")).toBe(S1.text);
  });
});
