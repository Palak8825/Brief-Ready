/**
 * Deterministic sentence splitter.
 *
 * Splits on `.`, `!`, `?` (when followed by whitespace or end of text) and on
 * newlines. Each sentence keeps the original text verbatim, and `start`/`end`
 * are character offsets into the input such that
 * `input.slice(start, end) === text`.
 */

/** Who wrote a chat line. "unknown" is treated as the client (the behaviour before chats were read). */
export type Speaker = "client" | "freelancer" | "unknown";

export interface Sentence {
  id: string;
  text: string;
  start: number;
  end: number;
  /** Chat input only (see speakers.ts): who wrote it. Absent for a plain message. */
  speaker?: Speaker;
  /** Chat input only: the message it belongs to, counted from 0. */
  message?: number;
}

/** The freelancer's own chat line: context only, never evidence. */
export const isFreelancerLine = (s: Pick<Sentence, "speaker"> | undefined): boolean => s?.speaker === "freelancer";

const TERMINATORS = ".!?";
/** Closing marks that belong to the sentence they end, e.g. `He said "yes."` */
const CLOSERS = "\"')]”’»";

/** Lower-cased, without the final dot. Matched against the word before a `.` */
const ABBREVIATIONS = new Set([
  "e.g",
  "i.e",
  "etc",
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "vs",
  "approx",
  "inc",
  "ltd",
]);

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

/** True when the `.` at `dotIndex` ends a known abbreviation. */
function endsAbbreviation(text: string, dotIndex: number): boolean {
  let i = dotIndex - 1;
  while (i >= 0 && /[A-Za-z.]/.test(text[i])) i--;
  const word = text.slice(i + 1, dotIndex).toLowerCase();
  return ABBREVIATIONS.has(word);
}

export function splitSentences(input: string): Sentence[] {
  const sentences: Sentence[] = [];

  const push = (from: number, to: number): void => {
    let start = from;
    let end = to;
    while (start < end && isWhitespace(input[start])) start++;
    while (end > start && isWhitespace(input[end - 1])) end--;
    if (start === end) return;
    sentences.push({
      id: `S${sentences.length + 1}`,
      text: input.slice(start, end),
      start,
      end,
    });
  };

  let segmentStart = 0;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];

    if (ch === "\n") {
      push(segmentStart, i);
      segmentStart = i + 1;
      i++;
      continue;
    }

    if (TERMINATORS.includes(ch)) {
      // Swallow runs like "?!" or "..." and any closing quotes/brackets.
      let last = i;
      while (last + 1 < input.length && TERMINATORS.includes(input[last + 1])) last++;
      while (last + 1 < input.length && CLOSERS.includes(input[last + 1])) last++;

      const next = input[last + 1];
      const atBoundary = next === undefined || isWhitespace(next);
      const isSingleDot = ch === "." && (last === i || !TERMINATORS.includes(input[i + 1]));

      // Not followed by whitespace: decimals (3.5), URLs, "e.g" mid-token.
      if (atBoundary && !(isSingleDot && endsAbbreviation(input, i))) {
        push(segmentStart, last + 1);
        segmentStart = last + 1;
      }
      i = last + 1;
      continue;
    }

    i++;
  }
  push(segmentStart, input.length);

  return sentences;
}
