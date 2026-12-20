import type { Sentence } from "./sentences";

export const SYSTEM_INSTRUCTION = `You extract software/website project requirements from a client's informal message.
The message is given as numbered sentences (S1, S2, ...).
Rules:
- Extract atomic requirements: one idea per candidate.
- "quote" must be copied verbatim from the cited sentence: an exact substring, same spelling and case. Do not paraphrase.
- "sentenceId" is the id of the sentence the quote comes from.
- modality: "maybe", "later", "might" -> tentative; "don't want", "no X" -> excluded; "not a priority" -> weak_negative; "if", "once", "after" -> conditional; "would like", "nice to have" -> preferred; otherwise required.
- List vague, unmeasurable words (e.g. "modern", "ASAP", "nice", "simple") in vagueTerms with their sentence id.
- Never invent requirements that are not in the text. If there are none, return empty arrays.`;

export function formatSentences(sentences: readonly Sentence[]): string {
  return sentences.map((s) => `${s.id}: ${s.text}`).join("\n");
}
