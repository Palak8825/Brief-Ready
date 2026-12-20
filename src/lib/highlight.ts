import { isTentativeReason, TENTATIVE, type Span } from "./clause";
import type { Sentence } from "./sentences";

/** One piece of a sentence in the Source panel; `quote` pieces get the strong highlight. */
export interface Segment {
  text: string;
  quote: boolean;
}

/** Spans clipped to the sentence, sorted and merged, in sentence-local offsets. */
function localSpans(sentence: Sentence, spans: readonly Span[]): Span[] {
  const clipped = spans
    .map((s) => ({ start: Math.max(s.start, sentence.start), end: Math.min(s.end, sentence.end) }))
    .filter((s) => s.start < s.end)
    .map((s) => ({ start: s.start - sentence.start, end: s.end - sentence.start }))
    .sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const s of clipped) {
    const last = merged.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
}

/** True when any span falls inside the sentence. */
export function sentenceHit(sentence: Sentence, spans: readonly Span[]): boolean {
  return localSpans(sentence, spans).length > 0;
}

/** Splits the sentence's exact original text into plain and quote segments. */
export function segmentSentence(sentence: Sentence, spans: readonly Span[]): Segment[] {
  const segments: Segment[] = [];
  let at = 0;
  for (const s of localSpans(sentence, spans)) {
    if (s.start > at) segments.push({ text: sentence.text.slice(at, s.start), quote: false });
    segments.push({ text: sentence.text.slice(s.start, s.end), quote: true });
    at = s.end;
  }
  if (at < sentence.text.length) segments.push({ text: sentence.text.slice(at), quote: false });
  return segments;
}

/** A piece of a sentence with both marks: the active quote and wavy (vague or tentative) wording. */
export interface MarkedSegment {
  text: string;
  quote: boolean;
  wavy: boolean;
}

/** Splits the sentence at every quote and wavy boundary; the pieces join back to the exact text. */
export function segmentMarked(sentence: Sentence, quotes: readonly Span[], wavy: readonly Span[]): MarkedSegment[] {
  const q = localSpans(sentence, quotes);
  const w = localSpans(sentence, wavy);
  const cuts = new Set([0, sentence.text.length]);
  for (const s of [...q, ...w]) cuts.add(s.start).add(s.end);
  const points = [...cuts].sort((a, b) => a - b);
  const inside = (spans: Span[], at: number) => spans.some((s) => s.start <= at && at < s.end);
  const out: MarkedSegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [from, to] = [points[i], points[i + 1]];
    const piece = { text: sentence.text.slice(from, to), quote: inside(q, from), wavy: inside(w, from) };
    const last = out.at(-1);
    if (last && last.quote === piece.quote && last.wavy === piece.wavy) last.text += piece.text;
    else out.push(piece);
  }
  return out;
}

function wordMatches(text: string, re: RegExp, offset: number): Span[] {
  return [...text.matchAll(re)].map((m) => ({ start: offset + m.index, end: offset + m.index + m[0].length }));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Wording to underline in the Source panel: each verified vague term in its
 * sentence, and the tentative words inside items lowered for tentative wording.
 */
export function wavySpans(
  sentences: readonly Sentence[],
  vagueTerms: readonly { term: string; sentenceId: string }[],
  items: readonly { reasons: readonly string[]; clauseOffsets: Span | null; hedgeOffsets?: readonly Span[] }[],
): Span[] {
  const spans: Span[] = [];
  for (const v of vagueTerms) {
    const s = sentences.find((x) => x.id === v.sentenceId);
    const term = v.term.trim();
    if (!s || !term) continue;
    const pre = /^\w/.test(term) ? "\\b" : "";
    const post = /\w$/.test(term) ? "\\b" : "";
    spans.push(...wordMatches(s.text, new RegExp(`${pre}${escapeRe(term)}${post}`, "gi"), s.start));
  }
  const tentative = new RegExp(TENTATIVE.source, "gi");
  for (const item of items) {
    if (!item.reasons.some(isTentativeReason)) continue;
    // The words found, including a hedge in the neighbouring clause ("…, I guess").
    if (item.hedgeOffsets) {
      spans.push(...item.hedgeOffsets);
      continue;
    }
    if (!item.clauseOffsets) continue;
    const { start, end } = item.clauseOffsets;
    for (const s of sentences) {
      const from = Math.max(start, s.start);
      const to = Math.min(end, s.end);
      if (from < to) spans.push(...wordMatches(s.text.slice(from - s.start, to - s.start), tentative, from));
    }
  }
  return spans;
}
