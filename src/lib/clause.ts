/**
 * Clause expansion and wording detectors. Pure and deterministic.
 *
 * All spans are offsets into the sentence text passed in. Detection runs on a
 * masked copy of the same length, so offsets never shift.
 */

export interface Span {
  start: number;
  end: number;
}

/** Phrases that look like negation, tentativeness or a condition but are not. */
const IDIOMS = [
  /\bno\s+later\s+than\b/gi,
  /\bafter\s+all\b/gi,
  /\bnot\s+only\b/gi,
  /\bno\s+more\s+than\b/gi,
  /\bnot\s+less\s+than\b/gi,
];

/** Replaces idioms with underscores (same length) and straightens apostrophes. */
export function maskIdioms(text: string): string {
  let out = text.replace(/[\u2018\u2019]/g, "'");
  for (const idiom of IDIOMS) out = out.replace(idiom, (m) => "_".repeat(m.length));
  return out;
}

/** `;`, `,` (except inside numbers like 1,000) and ` but `. */
const BOUNDARY = /;|,(?!\d)|\s+but\s+/gi;

/** The clauses of a sentence, whitespace-trimmed, in order. */
export function clauseSpans(sentence: string): Span[] {
  const masked = maskIdioms(sentence);
  const spans: Span[] = [];
  const pushTrimmed = (from: number, to: number) => {
    while (from < to && /\s/.test(sentence[from])) from++;
    while (to > from && /\s/.test(sentence[to - 1])) to--;
    if (from < to) spans.push({ start: from, end: to });
  };
  let from = 0;
  for (const m of masked.matchAll(BOUNDARY)) {
    pushTrimmed(from, m.index);
    from = m.index + m[0].length;
  }
  pushTrimmed(from, sentence.length);
  return spans;
}

export interface ClauseMatch extends Span {
  /** Index range (inclusive) into clauseSpans(sentence) covered by the quote. */
  first: number;
  last: number;
}

/**
 * Expands the quote at [quoteStart, quoteEnd) to the full clause(s) it touches.
 * A quote that crosses a boundary covers every clause it touches.
 */
export function expandToClause(sentence: string, quoteStart: number, quoteEnd: number): ClauseMatch {
  const spans = clauseSpans(sentence);
  let first = -1;
  let last = -1;
  spans.forEach((s, i) => {
    if (s.start < quoteEnd && quoteStart < s.end) {
      if (first === -1) first = i;
      last = i;
    }
  });
  if (first === -1) return { start: quoteStart, end: quoteEnd, first: -1, last: -1 };
  return { start: spans[first].start, end: spans[last].end, first, last };
}

const STRONG_NEGATIVE = [
  /\bdon'?t\b/i,
  /\bdo\s+not\b/i,
  /\bdoesn'?t\b/i,
  /\bdoes\s+not\b/i,
  /\bno\s+[a-z]/i, // "no <noun>"
  /\bnot\s+needed\b/i,
  /\bwithout\b/i,
  /\bnever\b/i,
  /\bwon'?t\b/i,
  /\bwill\s+not\b/i,
];
const WEAK_NEGATIVE = /\bnot\s+(a\s+priority|important|essential|necessarily)\b/i;
/** Includes hedges: "I guess", "I think", "I suppose", "probably", "not sure". */
export const TENTATIVE =
  /\b(maybe|might|possibly|perhaps|could|later|eventually|if\s+possible|probably|not\s+sure|i\s+(?:guess|think|suppose))\b/i;
/** A clause that is nothing but a hedge ("…, I guess.") hedges the clause next to it. */
const BARE_HEDGE = /^(?:i\s+(?:guess|think|suppose)|probably|maybe|perhaps|not\s+sure)\W*$/i;
const CONDITIONAL = /\b(if|once|after|when|unless)\b/i;
const CONDITIONAL_START = /^(if|once|after|when|unless)\b/i;
const MILESTONE = /\b(once|after|when)\b.*\b(launch|launches|goes\s+live|site\s+is\s+live)\b/i;

export interface ClauseSignals {
  strongNegative: boolean;
  weakNegative: boolean;
  tentative: boolean;
  /** "if/once/after/when/unless" in the clause, or an adjacent clause opening with one. */
  conditional: boolean;
  /** The condition is a milestone such as "once the site launches". */
  milestoneTrigger: boolean;
}

/** Runs the detectors on the item's clause (and an attached condition clause). */
export function detectSignals(sentence: string, clause: ClauseMatch): ClauseSignals {
  const masked = maskIdioms(sentence);
  const own = masked.slice(clause.start, clause.end);

  // "If budget allows, add a blog": the condition sits in the neighbouring clause.
  const spans = clauseSpans(sentence);
  const neighbours = clause.first === -1 ? [] : [spans[clause.first - 1], spans[clause.last + 1]];
  const neighbourTexts = neighbours.filter((s): s is Span => s !== undefined).map((s) => masked.slice(s.start, s.end));
  const attached = neighbourTexts.filter((text) => CONDITIONAL_START.test(text));
  const hedged = neighbourTexts.some((text) => BARE_HEDGE.test(text));

  const conditionText = [own, ...attached].join(" ");
  return {
    strongNegative: STRONG_NEGATIVE.some((re) => re.test(own)),
    weakNegative: WEAK_NEGATIVE.test(own),
    tentative: TENTATIVE.test(own) || hedged,
    conditional: CONDITIONAL.test(own) || attached.length > 0,
    milestoneTrigger: MILESTONE.test(conditionText),
  };
}
