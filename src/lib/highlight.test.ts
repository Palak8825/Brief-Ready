import { describe, expect, it } from "vitest";
import { segmentSentence, sentenceHit } from "./highlight";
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
