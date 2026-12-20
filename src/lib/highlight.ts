import type { Span } from "./clause";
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
