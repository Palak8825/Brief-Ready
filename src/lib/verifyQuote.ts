import type { Candidate } from "./schema";
import { isFreelancerLine, type Sentence } from "./sentences";

/**
 * Code decides: a candidate is kept only if its quote is an exact substring of
 * the sentence it cites. The only normalisation is collapsing whitespace and
 * treating curly and straight quotes/apostrophes as equal. No fuzzy matching,
 * no case folding.
 */

export type RejectionReason = "sentence_not_found" | "quote_not_in_sentence";

export interface VerifiedCandidate extends Candidate {
  /** Offsets into the original request text. */
  start: number;
  end: number;
  /** The request text at [start, end): what the client actually wrote. */
  matchedText: string;
}

/** A quote that failed the check (verifyQuote: request or reply). */
export interface QuoteRejection extends Candidate {
  reason: RejectionReason;
}

/**
 * A request candidate that is not kept. "freelancer_line": it cites the
 * freelancer's own chat line, which is context only, never evidence.
 */
export interface RejectedCandidate extends Candidate {
  reason: RejectionReason | "freelancer_line";
}

export type VerifyResult =
  | { ok: true; candidate: VerifiedCandidate }
  | { ok: false; candidate: QuoteRejection };

const QUOTE_EQUIVALENTS: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201B": "'",
  "\u2032": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
  "\u201F": '"',
  "\u2033": '"',
};

interface Normalised {
  text: string;
  /** map[k] is the index in the source string of normalised char k. */
  map: number[];
}

/** Collapse whitespace runs to one space and straighten quotes, tracking offsets. */
export function normalise(source: string): Normalised {
  let text = "";
  const map: number[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      const runStart = i;
      while (i < source.length && /\s/.test(source[i])) i++;
      text += " ";
      map.push(runStart);
      continue;
    }
    text += QUOTE_EQUIVALENTS[ch] ?? ch;
    map.push(i);
    i++;
  }
  return { text, map };
}

export function verifyQuote(
  candidate: Candidate,
  sentences: readonly Sentence[],
  request: string,
): VerifyResult {
  const sentence = sentences.find((s) => s.id === candidate.sentenceId);
  if (!sentence) {
    return { ok: false, candidate: { ...candidate, reason: "sentence_not_found" } };
  }

  const haystack = normalise(sentence.text);
  const needle = normalise(candidate.quote).text.trim();
  const at = needle.length > 0 ? haystack.text.indexOf(needle) : -1;
  if (at === -1) {
    return { ok: false, candidate: { ...candidate, reason: "quote_not_in_sentence" } };
  }

  // The trimmed needle starts and ends on non-space chars, so both ends map exactly.
  const start = sentence.start + haystack.map[at];
  const end = sentence.start + haystack.map[at + needle.length - 1] + 1;
  return {
    ok: true,
    candidate: { ...candidate, start, end, matchedText: request.slice(start, end) },
  };
}

export function verifyCandidates(
  candidates: readonly Candidate[],
  sentences: readonly Sentence[],
  request: string,
): { verified: VerifiedCandidate[]; rejected: RejectedCandidate[] } {
  const verified: VerifiedCandidate[] = [];
  const rejected: RejectedCandidate[] = [];
  for (const candidate of candidates) {
    // Code guarantee: the freelancer's own chat line is never evidence, whatever the quote.
    if (isFreelancerLine(sentences.find((s) => s.id === candidate.sentenceId))) {
      rejected.push({ ...candidate, reason: "freelancer_line" });
      continue;
    }
    const result = verifyQuote(candidate, sentences, request);
    if (result.ok) verified.push(result.candidate);
    else rejected.push(result.candidate);
  }
  return { verified, rejected };
}
