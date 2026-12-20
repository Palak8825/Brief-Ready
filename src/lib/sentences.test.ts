import { describe, expect, it } from "vitest";
import { splitSentences } from "./sentences";

function texts(input: string): string[] {
  return splitSentences(input).map((s) => s.text);
}

describe("splitSentences", () => {
  it("splits on . ! ? and numbers sentences S1..Sn", () => {
    const result = splitSentences("We need a site. Can you help? Great!");
    expect(result.map((s) => s.id)).toEqual(["S1", "S2", "S3"]);
    expect(result.map((s) => s.text)).toEqual([
      "We need a site.",
      "Can you help?",
      "Great!",
    ]);
  });

  it("returns offsets that slice back to the exact text", () => {
    const input = "  Hello there.   Second one!\n\nThird line without stop  ";
    const result = splitSentences(input);
    expect(result).toHaveLength(3);
    for (const s of result) {
      expect(input.slice(s.start, s.end)).toBe(s.text);
    }
    expect(result[0]).toMatchObject({ text: "Hello there.", start: 2, end: 14 });
  });

  it("splits on newlines and skips blank lines", () => {
    expect(texts("Line one\n\n  \r\nLine two\r\nLine three")).toEqual([
      "Line one",
      "Line two",
      "Line three",
    ]);
  });

  it("does not split inside common abbreviations", () => {
    expect(
      texts("Add pages, e.g. About and Menu. Ask Dr. Rao and Mr. Shah, i.e. the owners. Cakes, etc. are fine."),
    ).toEqual([
      "Add pages, e.g. About and Menu.",
      "Ask Dr. Rao and Mr. Shah, i.e. the owners.",
      "Cakes, etc. are fine.",
    ]);
  });

  it("does not split decimals or URLs", () => {
    expect(texts("Budget is 2.5 lakh. See example.com for ideas.")).toEqual([
      "Budget is 2.5 lakh.",
      "See example.com for ideas.",
    ]);
  });

  it("keeps runs of punctuation and closing quotes together", () => {
    expect(texts('Really?! He said "go ahead." Then wait... ok')).toEqual([
      "Really?!",
      'He said "go ahead."',
      "Then wait...",
      "ok",
    ]);
  });

  it("handles Dr., Mr., etc., decimals, multiple newlines, empty lines and trailing whitespace", () => {
    const input =
      "Dr. Rao wants 2.5 pages. Mr. Shah agrees.  \n\n\n   \nCakes, breads, etc. too!   \n\t\nPrice is 3.75 each?  ";
    const result = splitSentences(input);
    expect(result.map((s) => s.text)).toEqual([
      "Dr. Rao wants 2.5 pages.",
      "Mr. Shah agrees.",
      "Cakes, breads, etc. too!",
      "Price is 3.75 each?",
    ]);
    for (const s of result) expect(input.slice(s.start, s.end)).toBe(s.text);
  });

  it("splits consecutive sentences, keeping punctuation and original substrings", () => {
    const input = "One.Two. Three!  Four?\tFive.";
    const result = splitSentences(input);
    // "One.Two." has no space after the first dot, so it stays one sentence.
    expect(result.map((s) => s.text)).toEqual(["One.Two.", "Three!", "Four?", "Five."]);
    for (const s of result) expect(input.slice(s.start, s.end)).toBe(s.text);
  });

  it("returns an empty array for empty or whitespace input", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("  \n\n ")).toEqual([]);
  });

  it("is deterministic", () => {
    const input = "Maybe a blog later. We don't want online payments.";
    expect(splitSentences(input)).toEqual(splitSentences(input));
  });
});
