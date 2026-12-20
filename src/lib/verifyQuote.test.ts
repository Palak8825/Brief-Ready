import { describe, expect, it } from "vitest";
import type { Candidate } from "./schema";
import { splitSentences } from "./sentences";
import { verifyCandidates, verifyQuote } from "./verifyQuote";

const REQUEST =
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
  "Maybe a blog later. We don\u2019t want online payments, we\u2019ll take cash at the counter.";
const SENTENCES = splitSentences(REQUEST);

function candidate(sentenceId: string, quote: string): Candidate {
  return { label: "Test", decision: "online_ordering", modality: "required", sentenceId, quote };
}

describe("verifyQuote", () => {
  it("verifies an exact match and returns offsets into the request", () => {
    const result = verifyQuote(candidate("S2", "order cakes online for pickup"), SENTENCES, REQUEST);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { start, end, matchedText } = result.candidate;
    expect(REQUEST.slice(start, end)).toBe("order cakes online for pickup");
    expect(matchedText).toBe("order cakes online for pickup");
  });

  it("treats straight and curly apostrophes as equal", () => {
    // Request has a curly apostrophe; the model returned a straight one.
    const result = verifyQuote(candidate("S4", "We don't want online payments"), SENTENCES, REQUEST);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.matchedText).toBe("We don\u2019t want online payments");
  });

  it("treats curly double quotes in the quote as straight in the request", () => {
    const request = 'Use the tagline "Baked fresh daily" on the home page.';
    const sentences = splitSentences(request);
    const result = verifyQuote(candidate("S1", "\u201CBaked fresh daily\u201D"), sentences, request);
    expect(result.ok).toBe(true);
  });

  it("normalises whitespace only, keeping offsets into the original", () => {
    const request = "Please   add\ta  gallery page.";
    const sentences = splitSentences(request);
    const result = verifyQuote(candidate("S1", "add a gallery page"), sentences, request);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.matchedText).toBe("add\ta  gallery page");
  });

  it("maps offsets back to the original when the request has curly quotes and double spaces", () => {
    const request =
      "Intro line.  The banner  should say \u201CFresh  bread\u201D and we\u2019d  like it big.";
    const sentences = splitSentences(request);
    // Model returns straightened quotes and single spaces.
    const result = verifyQuote(
      candidate("S2", 'banner should say "Fresh bread" and we\'d like it'),
      sentences,
      request,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { start, end, matchedText } = result.candidate;
    const originalQuote = "banner  should say \u201CFresh  bread\u201D and we\u2019d  like it";
    expect(request.slice(start, end)).toBe(originalQuote);
    expect(matchedText).toBe(originalQuote);
    expect(request.indexOf(originalQuote)).toBe(start);
  });

  it("rejects a quote taken from a different sentence", () => {
    const result = verifyQuote(candidate("S1", "Maybe a blog later"), SENTENCES, REQUEST);
    expect(result).toMatchObject({ ok: false, candidate: { reason: "quote_not_in_sentence" } });
  });

  it("rejects a paraphrased (non-exact) quote", () => {
    const result = verifyQuote(candidate("S2", "customers can order cakes online"), SENTENCES, REQUEST);
    expect(result).toMatchObject({ ok: false, candidate: { reason: "quote_not_in_sentence" } });
  });

  it("is case-sensitive", () => {
    const result = verifyQuote(candidate("S3", "maybe a blog later"), SENTENCES, REQUEST);
    expect(result.ok).toBe(false);
  });

  it("rejects an unknown sentence id", () => {
    const result = verifyQuote(candidate("S9", "Maybe a blog later"), SENTENCES, REQUEST);
    expect(result).toMatchObject({ ok: false, candidate: { reason: "sentence_not_found" } });
  });

  it("rejects a whitespace-only quote", () => {
    const result = verifyQuote(candidate("S1", "   "), SENTENCES, REQUEST);
    expect(result.ok).toBe(false);
  });

  it("splits a batch into verified and rejected", () => {
    const { verified, rejected } = verifyCandidates(
      [candidate("S3", "Maybe a blog later"), candidate("S3", "A blog would be nice")],
      SENTENCES,
      REQUEST,
    );
    expect(verified).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });
});
