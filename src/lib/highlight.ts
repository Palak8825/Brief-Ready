import { isTentativeReason, TENTATIVE, type Span } from "./clause";
import { isFreelancerLine, type Sentence } from "./sentences";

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

/** The colour a verified quote gets in the client's message: Confirmed green, Unclear amber, Out of scope rose. */
export type SpanTone = "confirmed" | "unclear" | "out";

const TONE_OF: Partial<Record<string, SpanTone>> = { Confirmed: "confirmed", Unclear: "unclear", OutOfScope: "out" };

/** A verified quote span (absolute offsets), the item it belongs to and its tone. */
export interface ToneSpan extends Span {
  tone: SpanTone;
  itemId: string;
}

/**
 * The quotes to colour in the client's message. Only verified ones: the item's
 * offsets lie inside one client sentence and the text there is exactly its
 * quote. Anything else (no offsets, a span across sentences, text that differs)
 * gets no highlight: never a guess. A freelancer's own chat line is never
 * highlighted. Other statuses (Missing, Superseded, Rejected) have no tone.
 */
export function toneSpans(
  sentences: readonly Sentence[],
  items: readonly { id: string; status: string; quote: string; offsets: Span | null }[],
): ToneSpan[] {
  const out: ToneSpan[] = [];
  for (const item of items) {
    const tone = TONE_OF[item.status];
    const at = item.offsets;
    if (!tone || !at || at.start >= at.end) continue;
    const s = sentences.find((x) => x.start <= at.start && at.end <= x.end);
    if (!s || isFreelancerLine(s)) continue;
    if (s.text.slice(at.start - s.start, at.end - s.start) !== item.quote) continue;
    out.push({ start: at.start, end: at.end, tone, itemId: item.id });
  }
  return out;
}

/** A piece of a sentence in the client's message: plain (tone null) or one item's verified quote. */
export interface ToneSegment {
  text: string;
  tone: SpanTone | null;
  itemId: string | null;
  /** Inside the highlight the visitor asked for (an item, a question's words). */
  active: boolean;
}

/**
 * Splits a sentence at every verified span and active-highlight boundary; the
 * pieces join back to the exact text. Where quotes overlap, the shortest (most
 * specific) one wins.
 */
export function segmentToned(sentence: Sentence, spans: readonly ToneSpan[], active: readonly Span[] = []): ToneSegment[] {
  const mine = spans.filter((s) => s.start < sentence.end && s.end > sentence.start);
  const lit = active.filter((s) => s.start < sentence.end && s.end > sentence.start);
  const cuts = new Set([sentence.start, sentence.end]);
  for (const s of [...mine, ...lit]) cuts.add(Math.max(s.start, sentence.start)).add(Math.min(s.end, sentence.end));
  const points = [...cuts].sort((a, b) => a - b);
  const out: ToneSegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [from, to] = [points[i], points[i + 1]];
    const cover = mine.filter((s) => s.start <= from && to <= s.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
    const piece: ToneSegment = {
      text: sentence.text.slice(from - sentence.start, to - sentence.start),
      tone: cover?.tone ?? null,
      itemId: cover?.itemId ?? null,
      active: lit.some((s) => s.start <= from && to <= s.end),
    };
    const last = out.at(-1);
    if (last && last.itemId === piece.itemId && last.active === piece.active) last.text += piece.text;
    else out.push(piece);
  }
  return out;
}
